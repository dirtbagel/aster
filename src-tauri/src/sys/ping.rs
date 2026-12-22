//! Ping and jitter: an ICMP echo every two seconds while readings are showing.

use super::{showing, PING_BELL};
use std::collections::VecDeque;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use windows::Win32::NetworkManagement::IpHelper::{
    IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY,
};

/// Where the ping goes (Settings › PC stats › Network): an IPv4 address, 1.1.1.1 by default.
static PING_TO: std::sync::atomic::AtomicU32 =
    std::sync::atomic::AtomicU32::new(u32::from_ne_bytes([1, 1, 1, 1]));

#[tauri::command]
pub fn ping_target(addr: String) -> Result<(), String> {
    let ip: std::net::Ipv4Addr = addr
        .trim()
        .parse()
        .map_err(|_| "That isn't an address like 1.1.1.1".to_string())?;
    PING_TO.store(u32::from_ne_bytes(ip.octets()), Ordering::Relaxed);
    Ok(())
}

pub(super) fn ping_loop(pings: Arc<Mutex<VecDeque<f64>>>) {
    let mut last_target = 0u32;
    loop {
        let target = PING_TO.load(Ordering::Relaxed);
        if target != last_target {
            // A new address: its times don't mix with the old one's.
            last_target = target;
            if let Ok(mut p) = pings.lock() {
                p.clear();
            }
        }
        if !showing() {
            if let Ok(mut p) = pings.lock() {
                p.clear();
            }
            PING_BELL.wait(Duration::from_secs(600));
            continue;
        }
        let rtt = unsafe {
            match IcmpCreateFile() {
                Ok(h) => {
                    let data = [0u8; 32];
                    let mut reply =
                        vec![0u8; std::mem::size_of::<ICMP_ECHO_REPLY>() + data.len() + 8];
                    let n = IcmpSendEcho(
                        h,
                        target,
                        data.as_ptr() as *const _,
                        data.len() as u16,
                        None,
                        reply.as_mut_ptr() as *mut _,
                        reply.len() as u32,
                        1000,
                    );
                    let _ = IcmpCloseHandle(h);
                    if n > 0 {
                        let r = &*(reply.as_ptr() as *const ICMP_ECHO_REPLY);
                        (r.Status == 0).then_some(r.RoundTripTime as f64)
                    } else {
                        None
                    }
                }
                Err(_) => None,
            }
        };
        if let (Some(ms), Ok(mut p)) = (rtt, pings.lock()) {
            p.push_back(ms);
            while p.len() > 10 {
                p.pop_front();
            }
        }
        std::thread::sleep(Duration::from_secs(2));
    }
}
