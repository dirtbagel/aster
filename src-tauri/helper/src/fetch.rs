//! Fetches PawnIO's own setup from its release page, for `--setup`.
//!
//! Aster doesn't carry it: only people who choose the PC sensors add-on need it. The file
//! is held in memory until its SHA-256 matches the release Aster was tested with, and is
//! only then written to a folder that nobody but administrators can change, so nothing
//! else can be run in its place.

use std::ffi::c_void;
use std::path::{Path, PathBuf};

use crate::pawn::wide;
use windows::core::PCWSTR;
use windows::Win32::Networking::WinHttp::{
    WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
    WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetTimeouts,
    WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE, WINHTTP_QUERY_FLAG_NUMBER,
    WINHTTP_QUERY_STATUS_CODE,
};
use windows::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};

const HOST: &str = "github.com";
const PATH: &str = "/namazso/PawnIO.Setup/releases/download/2.2.0/PawnIO_setup.exe";
const SHA256: &str = "1f519a22e47187f70a1379a48ca604981c4fcf694f4e65b734aaa74a9fba3032";
/// The real one is about 3 MB.
const MOST: usize = 16 * 1024 * 1024;

/// It couldn't be downloaded (no internet, usually).
pub const OFFLINE: u8 = 7;
/// What came isn't the file Aster was tested with, so it wasn't run.
pub const NOT_GENUINE: u8 = 8;

/// PawnIO's setup, checked and saved in `dir`. Delete it once it has run.
pub fn pawnio_setup(dir: &Path) -> Result<PathBuf, u8> {
    let file = get(HOST, PATH).ok_or(OFFLINE)?;
    if sha256(&file).as_deref() != Some(SHA256) {
        return Err(NOT_GENUINE);
    }
    std::fs::create_dir_all(dir).map_err(|_| 4u8)?;
    let to = dir.join("PawnIO_setup.exe");
    std::fs::write(&to, file).map_err(|_| 4u8)?;
    Ok(to)
}

/// One of Windows' web handles, closed when it's done with.
struct Web(*mut c_void);
impl Web {
    fn new(h: *mut c_void) -> Option<Web> {
        (!h.is_null()).then_some(Web(h))
    }
}
impl Drop for Web {
    fn drop(&mut self) {
        unsafe {
            let _ = WinHttpCloseHandle(self.0);
        }
    }
}

/// The file at https://host/path, following GitHub's redirect (https only).
fn get(host: &str, path: &str) -> Option<Vec<u8>> {
    let (agent, host, path, verb) = (wide("Aster"), wide(host), wide(path), wide("GET"));
    let none = PCWSTR::null();
    unsafe {
        let session = Web::new(WinHttpOpen(
            PCWSTR(agent.as_ptr()),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            none,
            none,
            0,
        ))?;
        // Finding the address, connecting, sending, and each wait for more of the file.
        WinHttpSetTimeouts(session.0, 10_000, 10_000, 15_000, 20_000).ok()?;
        let server = Web::new(WinHttpConnect(session.0, PCWSTR(host.as_ptr()), 443, 0))?;
        let ask = Web::new(WinHttpOpenRequest(
            server.0,
            PCWSTR(verb.as_ptr()),
            PCWSTR(path.as_ptr()),
            none,
            none,
            std::ptr::null(),
            WINHTTP_FLAG_SECURE,
        ))?;
        WinHttpSendRequest(ask.0, None, None, 0, 0, 0).ok()?;
        WinHttpReceiveResponse(ask.0, std::ptr::null_mut()).ok()?;
        let mut status = 0u32;
        let mut size = std::mem::size_of::<u32>() as u32;
        WinHttpQueryHeaders(
            ask.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            none,
            Some(&mut status as *mut u32 as *mut c_void),
            &mut size,
            std::ptr::null_mut(),
        )
        .ok()?;
        if status != 200 {
            return None;
        }
        let mut file = Vec::new();
        let mut part = vec![0u8; 64 * 1024];
        loop {
            let mut n = 0u32;
            WinHttpReadData(
                ask.0,
                part.as_mut_ptr() as *mut c_void,
                part.len() as u32,
                &mut n,
            )
            .ok()?;
            if n == 0 {
                return Some(file);
            }
            file.extend_from_slice(&part[..n as usize]);
            if file.len() > MOST {
                return None;
            }
        }
    }
}

fn sha256(data: &[u8]) -> Option<String> {
    let mut out = [0u8; 32];
    unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, data, &mut out) }
        .ok()
        .ok()?;
    Some(out.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_is_right() {
        assert_eq!(
            sha256(b"abc").unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    /// Needs the internet: PawnIO's release is still there, and is the file Aster knows.
    #[test]
    fn the_real_setup_downloads_and_is_genuine() {
        let dir = std::env::temp_dir().join("aster-sensors-test");
        let f = pawnio_setup(&dir).expect("PawnIO's setup, checked");
        assert!(std::fs::metadata(&f).unwrap().len() > 1_000_000);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_missing_file_is_not_a_download() {
        assert!(get(HOST, "/namazso/PawnIO.Setup/releases/download/0.0.0/no.exe").is_none());
        assert!(get("no-such-host.invalid", "/").is_none());
    }
}
