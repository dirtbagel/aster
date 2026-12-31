//! The phone link's messages. Two conversations meet in Aster Link:
//!
//! ## Phone ⇄ Aster Link
//!
//! The phone opens `ws://<PC address>:<port>/link` from the page Aster Link
//! served (same address, so the Origin matches). Every message is a JSON text
//! frame, except the visualizer, which comes as small binary frames.
//!
//! Signing in (nothing else is answered before it):
//! - `{"type":"pair","code":"123456","name":"Pixel 8"}`: the code Aster shows
//!   (the QR code's link carries it as `#pair=123456`). Answer:
//!   `{"type":"paired","key":"<64 hex>","device":"<id>","name":"Pixel 8"}`. The
//!   phone keeps the key (localStorage) and is signed in at once.
//! - `{"type":"hello","key":"<64 hex>","auto":true}`: a paired phone coming back.
//!   `auto` is true when it reconnected by itself (not a person pressing a
//!   button); the PC shows a small "auto" mark for that. Answer:
//!   `{"type":"ready","device":"<id>","name":"…","version":"<Aster version>"}`.
//! - Failures: `{"type":"error","code":"…","reason":"…"}` with code
//!   `wrong-code`, `no-code` (none showing: ask for one in Aster's Settings ›
//!   Shortcuts and devices › Phone link), `blocked` (too many wrong tries, wait a minute),
//!   `unknown-key` (forgotten on the PC: pair again; the link then closes),
//!   `not-signed-in`, `bad-message`, `too-fast`.
//!
//! Once signed in:
//! - `{"type":"subscribe","topics":["status","viz","look","notice"]}` replaces
//!   what the phone wants pushed. The latest `status`, `cover` and `look` are
//!   sent straight away, so a page never starts blank.
//! - `{"type":"command","id":7,"name":"next","args":{}}` runs one of
//!   [`COMMANDS`] on the PC. Answer `{"type":"result","id":7,"ok":true}` or
//!   with `"ok":false,"reason":"…"` (plain words to show), plus `"data"` for
//!   commands that return something.
//! - `{"type":"get","id":8,"what":"weather"}` asks for what the PC already has
//!   for one of [`GETS`]; the phone itself never fetches anything online.
//!   Answer `{"type":"data","id":8,"what":"weather","ok":true,"data":{…}}`.
//! - `{"type":"ping"}` → `{"type":"pong"}`. Send one every 20 s or so; a phone
//!   silent for [`IDLE_SECS`] is let go.
//!
//! Pushed by the PC:
//! - `status` topic: `{"type":"status","nowPlaying":{…}}` (the same shape as
//!   the Stream Deck's: title, artist, album, playing, positionMs, durationMs,
//!   liked, volume…) and `{"type":"cover","dataUrl":"data:image/…"}`.
//! - `viz` topic: binary frames, byte 0 = [`VIZ_FRAME`], then one byte (0–255)
//!   per visualizer band, about 30 a second while music plays.
//! - `look` topic: `{"type":"look",…}` theme, accent, palette, Dull mode,
//!   glass, corners, effects, and `phone: {effects, fps}` from Settings › Shortcuts and devices › Phone link.
//! - `notice` topic: `{"type":"notice","kind":"…","title":"…","lines":[…]}`.
//! - Always: `{"type":"gaming","on":true}` while a game runs (the PC then sends
//!   only the song and controls), and `{"type":"bye","reason":"off"|"pause"|"forgotten"|"reset"}`
//!   just before the link closes ("pause": it will be back, so keep trying).
//!
//! ## Aster ⇄ Aster Link (stdin and stdout, one JSON object per line)
//!
//! Aster → link: first `{"secret":"…"}` (see ticket.rs), then
//! `{"t":"start","phoneDir":"…","version":"1.7.0","devices":[{"id","name","hash"}]}`.
//! Later: `{"t":"devices","list":[…]}`, `{"t":"code"}` (make a new pairing
//! code), `{"t":"forget","id":"…"}`, `{"t":"reset"}` (drop every phone, forget
//! every key, close pairing), `{"t":"reply","req":"…","ok":…,"reason"?,"data"?}`,
//! `{"t":"push","topic":"status"|"look"|"notice","msg":{…phone message…}}`,
//! `{"t":"gaming","on":…}`, `{"t":"viz","l":[…bands…]}` and `{"t":"stop"}`.
//! Closing stdin (Aster quitting or crashing) stops the link too.
//!
//! Link → Aster: `{"t":"ready","port":39230,"addrs":["192.168.1.4"]}` or
//! `{"t":"fail","reason":"…"}`, `{"t":"code","code":"123456","secs":600}`,
//! `{"t":"code-gone","why":"used"|"withdrawn"}`, `{"t":"paired","id","name","hash"}`
//! (Aster stores it), `{"t":"online","id","name","conn","auto","addr"}`,
//! `{"t":"offline","id","conn"}`, `{"t":"want","topics":{"status":1,"viz":0,…}}`
//! (so Aster only prepares what a phone shows) and
//! `{"t":"call","req":"…","device":"…","kind":"command"|"get","name":"…","args":{…}}`.

/// The WebSocket's path.
pub const WS_PATH: &str = "/link";
/// First byte of a visualizer frame.
pub const VIZ_FRAME: u8 = 1;
/// A phone that sends nothing for this long is let go.
pub const IDLE_SECS: u64 = 60;
/// Topics a phone can subscribe to.
pub const TOPICS: &[&str] = &["status", "viz", "look", "notice"];

/// What a phone may ask the PC to do. Anything that changes Aster itself
/// (Dull mode, keep on top, the dashboard, pages, and above all turning the
/// link on) isn't here. The phone may turn the link off or start afresh.
pub const COMMANDS: &[&str] = &[
    "play-pause",
    "play",
    "pause",
    "next",
    "previous",
    "volume-up",
    "volume-down",
    "volume-set",
    "mute",
    "like",
    "seek",
    "sleep-15",
    "sleep-30",
    "sleep-60",
    "sleep-end-of-song",
    "sleep-cancel",
    "launch-game",
    "note-save",
    "phone-link-off",
    "phone-link-reset",
];

/// What a phone may ask for: what the PC's pages already show.
pub const GETS: &[&str] = &[
    "status", "queue", "look", "weather", "news", "world", "pcstats", "launcher", "notes",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_phone_can_never_turn_the_link_on() {
        let link: Vec<_> = COMMANDS.iter().filter(|c| c.contains("link")).collect();
        assert_eq!(link, [&"phone-link-off", &"phone-link-reset"]);
        for c in COMMANDS {
            assert!(![
                "dull",
                "keep-on-top",
                "dashboard",
                "show-hide",
                "open-page",
                "desk-clock"
            ]
            .contains(c));
        }
    }
}
