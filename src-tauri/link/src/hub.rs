//! The link's memory while it runs: the phones connected, which of them are
//! signed in, what each wants pushed, the pairing code, the paired phones'
//! key hashes (from Aster), the latest status and look to hand a new phone,
//! and commands waiting for Aster's answer. Messages from both sides are
//! handled here; the network code (server.rs) only moves bytes.

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::pairing::{self, Attempt, Device, Gate};
use crate::proto::{COMMANDS, GETS, TOPICS, VIZ_FRAME};
use crate::ticket::sha_hex;

/// Messages waiting to go to one phone. A phone that stops reading misses
/// visualizer frames rather than making the link hold on to them.
pub const OUT_QUEUE: usize = 64;
/// How long a phone's call may wait for Aster.
const CALL_WAIT: std::time::Duration = std::time::Duration::from_secs(8);

pub enum Out {
    Text(String),
    Bin(Vec<u8>),
    Close,
}

pub struct Phone {
    pub tx: mpsc::Sender<Out>,
    pub ip: IpAddr,
    /// Device id once paired or signed in.
    pub device: Option<String>,
    topics: HashSet<String>,
}

#[derive(Default)]
pub struct Inner {
    pub gate: Gate,
    pub devices: Vec<Device>,
    pub phones: HashMap<u64, Phone>,
    /// Connections still being set up, by address; they count towards the limits.
    opening: HashMap<IpAddr, usize>,
    next_conn: u64,
    /// Latest status, cover and look, by message type, ready to send.
    cache: HashMap<String, String>,
    gaming: bool,
    /// Calls waiting for Aster: request id → (connection, the phone's own id, reply type, what).
    pending: HashMap<String, (u64, Value, &'static str, String)>,
    next_req: u64,
    wanted: HashMap<String, usize>,
    pub version: String,
}

/// Connections that haven't signed in (pages loading, phones opening the link), from one
/// address and in all. A browser opens up to six at once for a page.
const WAITING_EACH: usize = 12;
const WAITING_ALL: usize = 48;

/// A connection being set up: its place is free again when this goes.
pub struct Opening {
    hub: Hub,
    ip: IpAddr,
}

impl Drop for Opening {
    fn drop(&mut self) {
        let mut i = self.hub.lock();
        if let Some(n) = i.opening.get_mut(&self.ip) {
            *n -= 1;
            if *n == 0 {
                i.opening.remove(&self.ip);
            }
        }
    }
}

#[derive(Clone)]
pub struct Hub {
    inner: Arc<Mutex<Inner>>,
    aster: mpsc::UnboundedSender<String>,
}

pub fn err(code: &str, reason: &str) -> String {
    json!({ "type": "error", "code": code, "reason": reason }).to_string()
}

impl Hub {
    pub fn new(aster: mpsc::UnboundedSender<String>) -> Self {
        Hub {
            inner: Arc::default(),
            aster,
        }
    }

    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Sends one message to Aster.
    pub fn tell(&self, v: Value) {
        let _ = self.aster.send(v.to_string());
    }

    /// Lets a new connection in, unless too many are already waiting to sign in: from this
    /// address, or from all of them. Phones that have signed in don't count, so nothing
    /// else on the network can use up their places.
    pub fn open(&self, ip: IpAddr) -> Option<Opening> {
        let mut i = self.lock();
        let waiting = |only: Option<IpAddr>| {
            let is = |a: &IpAddr| only.is_none_or(|o| o == *a);
            let opening: usize = i
                .opening
                .iter()
                .filter(|(a, _)| is(a))
                .map(|(_, n)| n)
                .sum();
            let quiet = i
                .phones
                .values()
                .filter(|p| p.device.is_none() && is(&p.ip));
            opening + quiet.count()
        };
        if waiting(Some(ip)) >= WAITING_EACH || waiting(None) >= WAITING_ALL {
            return None;
        }
        *i.opening.entry(ip).or_default() += 1;
        Some(Opening {
            hub: self.clone(),
            ip,
        })
    }

    pub fn add_phone(&self, ip: IpAddr, tx: mpsc::Sender<Out>) -> u64 {
        let mut i = self.lock();
        i.next_conn += 1;
        let id = i.next_conn;
        i.phones.insert(
            id,
            Phone {
                tx,
                ip,
                device: None,
                topics: HashSet::new(),
            },
        );
        id
    }

    /// Whether a connection has signed in (paired, or said hello with a known key).
    pub fn signed_in(&self, conn: u64) -> bool {
        self.lock()
            .phones
            .get(&conn)
            .is_some_and(|p| p.device.is_some())
    }

    pub fn drop_phone(&self, conn: u64) {
        let gone = self.lock().phones.remove(&conn);
        if let Some(Phone {
            device: Some(id), ..
        }) = gone
        {
            self.tell(json!({ "t": "offline", "id": id, "conn": conn }));
        }
        self.recount();
    }

    /// Tells Aster what phones want pushed, when that changes.
    fn recount(&self) {
        let counts = {
            let mut i = self.lock();
            let mut c: HashMap<String, usize> = TOPICS.iter().map(|t| (t.to_string(), 0)).collect();
            for p in i.phones.values().filter(|p| p.device.is_some()) {
                for t in &p.topics {
                    *c.entry(t.clone()).or_default() += 1;
                }
            }
            if c == i.wanted {
                return;
            }
            i.wanted = c.clone();
            c
        };
        self.tell(json!({ "t": "want", "topics": counts }));
    }

    /// Handles one text message from a phone. Returns the answer, if any, and
    /// whether to close the connection.
    pub fn on_phone(&self, conn: u64, text: &str, now: Instant) -> (Option<String>, bool) {
        let Ok(v) = serde_json::from_str::<Value>(text) else {
            return (
                Some(err("bad-message", "Aster couldn't read that message.")),
                false,
            );
        };
        let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
        let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        let (ip, signed_in) = {
            let i = self.lock();
            let Some(p) = i.phones.get(&conn) else {
                return (None, true);
            };
            (p.ip, p.device.is_some())
        };
        if !signed_in {
            return match kind {
                "pair" => self.pair(conn, ip, &s("code"), &s("name"), now),
                "hello" => self.hello(
                    conn,
                    ip,
                    &s("key"),
                    v.get("auto") == Some(&Value::Bool(true)),
                    now,
                ),
                "ping" => (Some(json!({ "type": "pong" }).to_string()), false),
                _ => (Some(err("not-signed-in", "Pair this phone first.")), false),
            };
        }
        match kind {
            "ping" => (Some(json!({ "type": "pong" }).to_string()), false),
            "subscribe" => {
                let want: HashSet<String> = v
                    .get("topics")
                    .and_then(Value::as_array)
                    .map(|a| {
                        a.iter()
                            .filter_map(Value::as_str)
                            .filter(|t| TOPICS.contains(t))
                            .map(String::from)
                            .collect()
                    })
                    .unwrap_or_default();
                {
                    let mut i = self.lock();
                    let mut out = Vec::new();
                    if want.contains("status") {
                        out.extend(
                            ["status", "cover"]
                                .iter()
                                .filter_map(|k| i.cache.get(*k).cloned()),
                        );
                    }
                    if want.contains("look") {
                        out.extend(i.cache.get("look").cloned());
                    }
                    if let Some(p) = i.phones.get_mut(&conn) {
                        p.topics = want;
                        for m in &out {
                            let _ = p.tx.try_send(Out::Text(m.clone()));
                        }
                    }
                }
                self.recount();
                (None, false)
            }
            "command" | "get" => {
                let id = v.get("id").cloned().unwrap_or(Value::Null);
                let (name, list, reply) = if kind == "command" {
                    (s("name"), COMMANDS, "result")
                } else {
                    (s("what"), GETS, "data")
                };
                if !list.contains(&name.as_str()) {
                    let r = json!({ "type": reply, "id": id, "what": name, "ok": false, "reason": "The phone can't do that." });
                    return (Some(r.to_string()), false);
                }
                let args = v
                    .get("args")
                    .cloned()
                    .filter(Value::is_object)
                    .unwrap_or_else(|| json!({}));
                let (req, device) = {
                    let mut i = self.lock();
                    i.next_req += 1;
                    let req = format!("p{}", i.next_req);
                    i.pending
                        .insert(req.clone(), (conn, id, reply, name.clone()));
                    let device = i.phones.get(&conn).and_then(|p| p.device.clone());
                    (req, device)
                };
                self.tell(json!({ "t": "call", "req": req, "device": device, "kind": kind, "name": name, "args": args }));
                // An answer that never comes is turned into a plain "didn't answer".
                if let Ok(rt) = tokio::runtime::Handle::try_current() {
                    let hub = self.clone();
                    rt.spawn(async move {
                        tokio::time::sleep(CALL_WAIT).await;
                        hub.expire(&req);
                    });
                }
                (None, false)
            }
            _ => (
                Some(err("bad-message", "Aster doesn't know that message.")),
                false,
            ),
        }
    }

    fn pair(
        &self,
        conn: u64,
        ip: IpAddr,
        code: &str,
        name: &str,
        now: Instant,
    ) -> (Option<String>, bool) {
        let attempt = self.lock().gate.try_code(ip, code, now);
        match attempt {
            Attempt::Paired => {}
            Attempt::Wrong => return (Some(err("wrong-code", "That code isn't right.")), false),
            Attempt::Withdrawn => {
                self.tell(json!({ "t": "code-gone", "why": "withdrawn" }));
                return (Some(err("no-code", "Too many wrong codes. Show a new code in Aster's Settings › Shortcuts and devices › Phone link.")), false);
            }
            Attempt::Closed => {
                return (
                    Some(err(
                        "no-code",
                        "No code is showing. Show one in Aster's Settings › Shortcuts and devices › Phone link.",
                    )),
                    false,
                )
            }
            Attempt::Blocked => {
                return (
                    Some(err(
                        "blocked",
                        "Too many wrong tries. Wait a minute, then try again.",
                    )),
                    false,
                )
            }
        }
        let (key, id) = pairing::new_key();
        let name = pairing::clean_name(name);
        let hash = sha_hex(&key);
        {
            let mut i = self.lock();
            i.devices.push(Device {
                id: id.clone(),
                name: name.clone(),
                hash: hash.clone(),
            });
            if let Some(p) = i.phones.get_mut(&conn) {
                p.device = Some(id.clone());
            }
        }
        self.tell(json!({ "t": "code-gone", "why": "used" }));
        self.tell(json!({ "t": "paired", "id": id, "name": name, "hash": hash }));
        self.tell(json!({ "t": "online", "id": id, "name": name, "conn": conn, "auto": false, "addr": ip.to_string() }));
        self.send_gaming(conn);
        let r = json!({ "type": "paired", "key": key, "device": id, "name": name, "version": self.lock().version });
        (Some(r.to_string()), false)
    }

    fn hello(
        &self,
        conn: u64,
        ip: IpAddr,
        key: &str,
        auto: bool,
        now: Instant,
    ) -> (Option<String>, bool) {
        let found = {
            let mut i = self.lock();
            if i.gate.blocked(ip, now) {
                return (
                    Some(err(
                        "blocked",
                        "Too many wrong tries. Wait a minute, then try again.",
                    )),
                    true,
                );
            }
            let d = pairing::find(&i.devices, key).cloned();
            if d.is_none() {
                i.gate.strike(ip, now);
            }
            if let Some(d) = &d {
                // A phone that keeps losing its Wi-Fi leaves dead connections behind. Its newest
                // two stay (two windows on a tablet), so it can't fill every place by itself.
                let mut old: Vec<u64> = i
                    .phones
                    .iter()
                    .filter(|(c, p)| **c != conn && p.device.as_ref() == Some(&d.id))
                    .map(|(c, _)| *c)
                    .collect();
                old.sort_unstable();
                old.pop();
                for p in old.iter().filter_map(|c| i.phones.get(c)) {
                    let _ = p.tx.try_send(Out::Close);
                }
                if let Some(p) = i.phones.get_mut(&conn) {
                    p.device = Some(d.id.clone());
                }
            }
            d
        };
        let Some(d) = found else {
            return (
                Some(err(
                    "unknown-key",
                    "Aster doesn't know this phone any more. Pair it again.",
                )),
                true,
            );
        };
        self.tell(json!({ "t": "online", "id": d.id, "name": d.name, "conn": conn, "auto": auto, "addr": ip.to_string() }));
        self.send_gaming(conn);
        let r = json!({ "type": "ready", "device": d.id, "name": d.name, "version": self.lock().version });
        (Some(r.to_string()), false)
    }

    fn send_gaming(&self, conn: u64) {
        let i = self.lock();
        if let Some(p) = i.phones.get(&conn) {
            let _ = p.tx.try_send(Out::Text(
                json!({ "type": "gaming", "on": i.gaming }).to_string(),
            ));
        }
    }

    /// Says goodbye to phones (all, or those `pick` chooses) and closes them.
    fn bye(&self, reason: &str, pick: impl Fn(&Phone) -> bool) {
        let msg = json!({ "type": "bye", "reason": reason }).to_string();
        let mut i = self.lock();
        for p in i.phones.values_mut().filter(|p| pick(p)) {
            let _ = p.tx.try_send(Out::Text(msg.clone()));
            let _ = p.tx.try_send(Out::Close);
            // Signed out at once, even if the close can't be queued.
            p.device = None;
            p.topics.clear();
        }
    }

    /// Handles one line from Aster. Returns false when the link should stop.
    pub fn on_aster(&self, line: &str, now: Instant) -> bool {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            return true;
        };
        let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        match s("t").as_str() {
            "stop" => {
                // "pause": Aster is closing or a game is running, so the phones keep trying.
                self.bye(if s("why") == "pause" { "pause" } else { "off" }, |_| true);
                return false;
            }
            "devices" => {
                let list: Vec<Device> = v
                    .get("list")
                    .cloned()
                    .and_then(|l| serde_json::from_value(l).ok())
                    .unwrap_or_default();
                let keep: HashSet<String> = list.iter().map(|d| d.id.clone()).collect();
                self.lock().devices = list;
                self.bye("forgotten", |p| {
                    p.device.as_ref().is_some_and(|d| !keep.contains(d))
                });
                self.recount();
            }
            "forget" => {
                let id = s("id");
                self.lock().devices.retain(|d| d.id != id);
                self.bye("forgotten", |p| p.device.as_deref() == Some(id.as_str()));
                self.recount();
            }
            "reset" => {
                {
                    let mut i = self.lock();
                    i.devices.clear();
                    i.gate.close();
                }
                self.bye("reset", |_| true);
                self.recount();
            }
            "code" => {
                let (code, secs) = self.lock().gate.new_code(now);
                self.tell(json!({ "t": "code", "code": code, "secs": secs }));
            }
            "reply" => {
                let Some((conn, id, reply, what)) = self.lock().pending.remove(&s("req")) else {
                    return true;
                };
                let mut out = json!({ "type": reply, "id": id, "ok": v.get("ok") == Some(&Value::Bool(true)) });
                if reply == "data" {
                    out["what"] = Value::String(what);
                }
                for k in ["reason", "data"] {
                    if let Some(x) = v.get(k) {
                        out[k] = x.clone();
                    }
                }
                self.to_conn(conn, out.to_string());
            }
            "push" => {
                let topic = s("topic");
                let Some(msg) = v.get("msg").filter(|m| m.is_object()) else {
                    return true;
                };
                let text = msg.to_string();
                let kind = msg
                    .get("type")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let mut i = self.lock();
                if ["status", "cover", "look"].contains(&kind.as_str()) {
                    i.cache.insert(kind, text.clone());
                }
                for p in i
                    .phones
                    .values()
                    .filter(|p| p.device.is_some() && p.topics.contains(&topic))
                {
                    let _ = p.tx.try_send(Out::Text(text.clone()));
                }
            }
            "gaming" => {
                let on = v.get("on") == Some(&Value::Bool(true));
                let text = json!({ "type": "gaming", "on": on }).to_string();
                let mut i = self.lock();
                i.gaming = on;
                for p in i.phones.values().filter(|p| p.device.is_some()) {
                    let _ = p.tx.try_send(Out::Text(text.clone()));
                }
            }
            "viz" => {
                let mut frame = vec![VIZ_FRAME];
                if let Some(l) = v.get("l").and_then(Value::as_array) {
                    frame.extend(
                        l.iter()
                            .take(128)
                            .map(|x| x.as_u64().unwrap_or(0).min(255) as u8),
                    );
                }
                let i = self.lock();
                for p in i
                    .phones
                    .values()
                    .filter(|p| p.device.is_some() && p.topics.contains("viz"))
                {
                    let _ = p.tx.try_send(Out::Bin(frame.clone()));
                }
            }
            _ => {}
        }
        true
    }

    /// Gives up on a call Aster never answered.
    fn expire(&self, req: &str) {
        let Some((conn, id, reply, what)) = self.lock().pending.remove(req) else {
            return;
        };
        let out = json!({ "type": reply, "id": id, "what": what, "ok": false, "reason": "Aster didn't answer in time." });
        self.to_conn(conn, out.to_string());
    }

    fn to_conn(&self, conn: u64, text: String) {
        if let Some(p) = self.lock().phones.get(&conn) {
            let _ = p.tx.try_send(Out::Text(text));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (Hub, mpsc::UnboundedReceiver<String>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (Hub::new(tx), rx)
    }

    fn drain(rx: &mut mpsc::UnboundedReceiver<String>) -> Vec<Value> {
        let mut out = Vec::new();
        while let Ok(s) = rx.try_recv() {
            out.push(serde_json::from_str(&s).unwrap());
        }
        out
    }

    fn texts(rx: &mut mpsc::Receiver<Out>) -> Vec<Value> {
        let mut out = Vec::new();
        while let Ok(o) = rx.try_recv() {
            if let Out::Text(t) = o {
                out.push(serde_json::from_str(&t).unwrap());
            }
        }
        out
    }

    #[test]
    fn one_phone_keeps_two_places_and_a_pause_says_so() {
        let now = Instant::now();
        let (hub, mut aster) = setup();
        let ip: IpAddr = "192.168.1.30".parse().unwrap();
        let (ptx, mut first) = mpsc::channel(64);
        let c = hub.add_phone(ip, ptx);
        hub.on_aster(r#"{"t":"code"}"#, now);
        let code = drain(&mut aster)
            .into_iter()
            .find(|m| m["t"] == "code")
            .unwrap()["code"]
            .as_str()
            .unwrap()
            .to_string();
        let m = json!({ "type": "pair", "code": code, "name": "Pixel" }).to_string();
        let (r, _) = hub.on_phone(c, &m, now);
        let paired: Value = serde_json::from_str(&r.unwrap()).unwrap();
        let hello = json!({ "type": "hello", "key": paired["key"] }).to_string();
        // Its Wi-Fi drops twice; the old connections never said goodbye.
        let again = || {
            let (tx, rx) = mpsc::channel(64);
            let c = hub.add_phone(ip, tx);
            assert!(hub.on_phone(c, &hello, now).0.unwrap().contains("ready"));
            rx
        };
        let mut second = again();
        assert!(!closed(&mut first), "two windows can stay");
        let mut third = again();
        assert!(closed(&mut first), "the oldest makes room");
        assert!(!closed(&mut second));
        hub.on_aster(r#"{"t":"stop","why":"pause"}"#, now);
        assert_eq!(texts(&mut third).last().unwrap()["reason"], "pause");
    }

    #[test]
    fn a_silent_device_cannot_keep_phones_out() {
        let (tx, _aster) = mpsc::unbounded_channel();
        let hub = Hub::new(tx);
        let quiet: IpAddr = "192.168.1.66".parse().unwrap();
        let mine: IpAddr = "192.168.1.20".parse().unwrap();
        // It opens as many as it is let, and never signs in.
        let mut held = Vec::new();
        while let Some(o) = hub.open(quiet) {
            let (tx, rx) = mpsc::channel(4);
            held.push((hub.add_phone(quiet, tx), rx));
            drop(o);
        }
        assert_eq!(held.len(), WAITING_EACH);
        assert!(hub.open(mine).is_some(), "another address still gets in");
        // Phones that have signed in take none of these places.
        for (c, _) in &held {
            hub.lock().phones.get_mut(c).unwrap().device = Some("d".into());
        }
        assert!(hub.open(quiet).is_some());
        assert!(
            hub.lock().opening.is_empty(),
            "a place let go is free again"
        );
        // Many addresses together have a limit too.
        let all: Vec<_> = (0..=255u8)
            .filter_map(|n| hub.open(IpAddr::from([192, 168, 2, n])))
            .collect();
        assert_eq!(all.len(), WAITING_ALL);
    }

    fn closed(rx: &mut mpsc::Receiver<Out>) -> bool {
        std::iter::from_fn(|| rx.try_recv().ok()).any(|o| matches!(o, Out::Close))
    }

    #[test]
    fn pairing_then_signing_in_with_the_key() {
        let now = Instant::now();
        let (hub, mut aster) = setup();
        let ip: IpAddr = "192.168.1.30".parse().unwrap();
        let (ptx, mut prx) = mpsc::channel(64);
        let c = hub.add_phone(ip, ptx);
        // Nothing works before pairing.
        let (r, close) = hub.on_phone(c, r#"{"type":"command","id":1,"name":"next"}"#, now);
        assert!(r.unwrap().contains("not-signed-in") && !close);
        // No code showing yet.
        let (r, _) = hub.on_phone(c, r#"{"type":"pair","code":"000000","name":"Pixel"}"#, now);
        assert!(r.unwrap().contains("no-code"));
        hub.on_aster(r#"{"t":"code"}"#, now);
        let code = drain(&mut aster)
            .into_iter()
            .find(|m| m["t"] == "code")
            .unwrap()["code"]
            .as_str()
            .unwrap()
            .to_string();
        let (r, _) = hub.on_phone(
            c,
            &format!(r#"{{"type":"pair","code":"{code}","name":"Pixel"}}"#),
            now,
        );
        let paired: Value = serde_json::from_str(&r.unwrap()).unwrap();
        assert_eq!(paired["type"], "paired");
        let key = paired["key"].as_str().unwrap().to_string();
        let told = drain(&mut aster);
        let stored = told.iter().find(|m| m["t"] == "paired").unwrap();
        // Aster is told the hash, never the key.
        assert_eq!(stored["hash"], sha_hex(&key));
        assert!(!told.iter().any(|m| m.to_string().contains(&key)));
        assert!(texts(&mut prx).iter().any(|m| m["type"] == "gaming"));

        // A second connection signs in with the key.
        let (ptx2, _prx2) = mpsc::channel(64);
        let c2 = hub.add_phone(ip, ptx2);
        let (r, close) = hub.on_phone(
            c2,
            &format!(r#"{{"type":"hello","key":"{key}","auto":true}}"#),
            now,
        );
        assert!(r.unwrap().contains("\"ready\"") && !close);
        let online = drain(&mut aster)
            .into_iter()
            .find(|m| m["t"] == "online")
            .unwrap();
        assert_eq!(online["auto"], true);

        // A wrong key is refused and closed.
        let (ptx3, _prx3) = mpsc::channel(64);
        let c3 = hub.add_phone(ip, ptx3);
        let (r, close) = hub.on_phone(
            c3,
            &format!(r#"{{"type":"hello","key":"{}"}}"#, "a".repeat(64)),
            now,
        );
        assert!(r.unwrap().contains("unknown-key") && close);
    }

    #[test]
    fn commands_outside_the_list_never_reach_aster() {
        let now = Instant::now();
        let (hub, mut aster) = setup();
        let ip: IpAddr = "10.0.0.5".parse().unwrap();
        let (ptx, _prx) = mpsc::channel(64);
        let c = hub.add_phone(ip, ptx);
        let (key, id) = pairing::new_key();
        hub.on_aster(
            &json!({ "t": "devices", "list": [{ "id": id, "name": "P", "hash": sha_hex(&key) }] })
                .to_string(),
            now,
        );
        hub.on_phone(c, &json!({ "type": "hello", "key": key }).to_string(), now);
        drain(&mut aster);
        for bad in [
            "dull",
            "keep-on-top",
            "phone-link-on",
            "open-page",
            "show-hide",
        ] {
            let (r, _) = hub.on_phone(
                c,
                &json!({ "type": "command", "id": 1, "name": bad }).to_string(),
                now,
            );
            assert!(r.unwrap().contains("can't do that"), "{bad}");
        }
        assert!(drain(&mut aster).iter().all(|m| m["t"] != "call"));
        let (r, _) = hub.on_phone(c, r#"{"type":"command","id":2,"name":"next"}"#, now);
        assert!(r.is_none());
        let call = drain(&mut aster)
            .into_iter()
            .find(|m| m["t"] == "call")
            .unwrap();
        assert_eq!(call["name"], "next");
        assert_eq!(call["device"], id.as_str());
    }

    #[test]
    fn forgetting_and_reset_sign_phones_out() {
        let now = Instant::now();
        let (hub, _aster) = setup();
        let ip: IpAddr = "10.0.0.6".parse().unwrap();
        let (ptx, mut prx) = mpsc::channel(64);
        let c = hub.add_phone(ip, ptx);
        let (key, id) = pairing::new_key();
        hub.on_aster(
            &json!({ "t": "devices", "list": [{ "id": id, "name": "P", "hash": sha_hex(&key) }] })
                .to_string(),
            now,
        );
        hub.on_phone(c, &json!({ "type": "hello", "key": key }).to_string(), now);
        hub.on_aster(&json!({ "t": "forget", "id": id }).to_string(), now);
        assert!(texts(&mut prx)
            .iter()
            .any(|m| m["type"] == "bye" && m["reason"] == "forgotten"));
        let (ptx2, _p2) = mpsc::channel(64);
        let c2 = hub.add_phone(ip, ptx2);
        let (r, close) = hub.on_phone(c2, &json!({ "type": "hello", "key": key }).to_string(), now);
        assert!(r.unwrap().contains("unknown-key") && close);
    }
}
