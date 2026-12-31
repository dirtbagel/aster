//! Seals a secret with Windows' own encryption for the signed-in person (DPAPI), so a copy of
//! the file, in a backup or on another PC or account, says nothing. Tested with the
//! sensor helper (helper/src/main.rs includes this file), which build.yml tests on Windows.

use windows::core::PCWSTR;
use windows::Win32::Foundation::{LocalFree, HLOCAL};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

pub fn seal(plain: &[u8]) -> Option<Vec<u8>> {
    turn(plain, true)
}

/// None when it was sealed by someone else or has been changed.
pub fn open(sealed: &[u8]) -> Option<Vec<u8>> {
    turn(sealed, false)
}

fn turn(bytes: &[u8], sealing: bool) -> Option<Vec<u8>> {
    let from = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into().ok()?,
        pbData: bytes.as_ptr() as *mut u8, // only read
    };
    let mut to = CRYPT_INTEGER_BLOB::default();
    let quiet = CRYPTPROTECT_UI_FORBIDDEN;
    // Windows makes `to`, and it's ours to free.
    unsafe {
        if sealing {
            CryptProtectData(&from, PCWSTR::null(), None, None, None, quiet, &mut to)
        } else {
            CryptUnprotectData(&from, None, None, None, None, quiet, &mut to)
        }
        .ok()?;
        let out = std::slice::from_raw_parts(to.pbData, to.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(to.pbData as *mut core::ffi::c_void)));
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_and_opens() {
        let secret = b"a refresh token";
        let sealed = seal(secret).unwrap();
        assert!(!sealed.windows(secret.len()).any(|w| w == secret));
        assert_eq!(open(&sealed).unwrap(), secret);
        let mut changed = sealed.clone();
        *changed.last_mut().unwrap() ^= 1;
        assert!(open(&changed).is_none());
        assert!(open(secret).is_none());
    }
}
