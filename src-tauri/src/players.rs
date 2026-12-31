//! What the apps that play music and video are like: their names, which of them are
//! browsers, how each one writes a song, and which programs make their sound.
//! Plain text work only, so it can be tested anywhere; media.rs and volume.rs do the asking.

/// Part of the app id Windows gives → the name people know.
const KNOWN: &[(&str, &str)] = &[
    ("spotify", "Spotify"),
    ("applemusic", "Apple Music"),
    ("itunes", "iTunes"),
    ("msedge", "Edge"),
    ("chrome", "Chrome"),
    ("firefox", "Firefox"),
    ("brave", "Brave"),
    ("opera", "Opera"),
    ("vivaldi", "Vivaldi"),
    ("zunemusic", "Media Player"),
    ("vlc", "VLC"),
    ("tidal", "TIDAL"),
    ("deezer", "Deezer"),
    ("primevideo", "Prime Video"), // its id also has "amazon" in it
    ("amazon", "Amazon Music"),
];
const BROWSERS: &[&str] = &[
    "Edge", "Chrome", "Firefox", "Brave", "Opera", "Vivaldi", "Browser",
];
/// Added to the browser's name for a website installed as an app of its own.
const WEB_APP: &str = " app";

/// Firefox, and browsers made from it, give a code such as 308046B0AF4A39CB as their id.
pub fn is_code(id: &str) -> bool {
    let id = id.split(';').next().unwrap_or(id); // a private window adds ";PrivateBrowsingAUMID"
    id.len() >= 8 && id.chars().all(|c| c.is_ascii_hexdigit())
}

/// The browser behind a code: its name and the folder it is in, as it noted them for Windows
/// when it was installed (`Mozilla\Firefox\TaskBarIDs`: folder = code).
#[cfg(windows)]
pub fn coded(id: &str) -> Option<(String, String)> {
    use std::sync::Mutex;
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;
    static FOUND: Mutex<Vec<(String, String, String)>> = Mutex::new(Vec::new());

    if !is_code(id) {
        return None;
    }
    let code = id.split(';').next().unwrap_or(id).to_uppercase();
    let mut found = FOUND.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(f) = found.iter().find(|f| f.0 == code) {
        return Some((f.1.clone(), f.2.clone()));
    }
    for hive in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        let Ok(mozilla) = RegKey::predef(hive).open_subkey("Software\\Mozilla") else {
            continue;
        };
        for name in mozilla.enum_keys().flatten() {
            let Ok(ids) = mozilla.open_subkey(format!("{name}\\TaskBarIDs")) else {
                continue;
            };
            for (folder, _) in ids.enum_values().flatten() {
                let is_it = ids
                    .get_value::<String, _>(&folder)
                    .is_ok_and(|v| v.eq_ignore_ascii_case(&code));
                if is_it {
                    found.push((code, name.clone(), folder.clone()));
                    return Some((name, folder));
                }
            }
        }
    }
    None
}

/// The name to show for an app id. `coded` is the name of the browser behind a code.
pub fn friendly(id: &str, coded: Option<&str>) -> String {
    let lower = coded.unwrap_or(id).to_lowercase();
    if let Some((_, name)) = KNOWN.iter().find(|(k, _)| lower.contains(k)) {
        if lower.contains("_crx_") {
            return format!("{name}{WEB_APP}");
        }
        return (*name).into();
    }
    if is_code(id) {
        return coded.unwrap_or("Browser").into();
    }
    let base = id.rsplit(['\\', '/']).next().unwrap_or(id);
    let base = base.split('!').next().unwrap_or(base);
    let base = base
        .strip_suffix(".exe")
        .or_else(|| base.strip_suffix(".EXE"))
        .unwrap_or(base);
    base.rsplit('.').next().unwrap_or(base).to_string()
}

/// Whether what an app plays is a web page's.
pub fn is_browser(id: &str, name: &str) -> bool {
    is_code(id) || BROWSERS.contains(&name.strip_suffix(WEB_APP).unwrap_or(name))
}

/// A song or video as an app describes it, put right.
#[derive(Debug, PartialEq, Default)]
pub struct Named {
    pub artist: String,
    pub album: String,
    /// A web page's video rather than a song: its title is whatever its maker typed.
    pub video: bool,
    /// A song YouTube made a video of itself: the album cover, in the middle of a wide picture.
    pub cover_inside: bool,
}

pub fn put_right(id: &str, name: &str, artist: &str, album: &str) -> Named {
    let mut n = Named {
        artist: artist.trim().into(),
        album: album.trim().into(),
        ..Default::default()
    };
    if name == "Apple Music" && n.album.is_empty() {
        // Apple Music leaves the album empty and writes "Artist — Album" as the artist.
        if let Some((a, b)) = artist.split_once(" — ") {
            if !a.trim().is_empty() && !b.trim().is_empty() {
                n.artist = a.trim().into();
                n.album = b.trim().into();
            }
        }
    } else if is_browser(id, name) && n.album.is_empty() {
        // YouTube's own channels for an artist's songs are called "Artist - Topic".
        match n.artist.strip_suffix(" - Topic") {
            Some(a) if !a.trim().is_empty() => {
                n.artist = a.trim().into();
                n.cover_inside = true;
            }
            _ => n.video = true,
        }
    }
    n
}

/// Which session to show when Windows' own choice may be an app that is ignored.
/// `list` is every session that may be shown, as (app id, is playing).
pub fn choose(list: &[(String, bool)], current: Option<&str>, last: Option<&str>) -> Option<usize> {
    let find = |id: Option<&str>| id.and_then(|id| list.iter().position(|x| x.0 == id));
    find(current)
        .or_else(|| find(last).filter(|&i| list[i].1))
        .or_else(|| list.iter().position(|x| x.1))
        .or_else(|| find(last))
        .or(if list.is_empty() { None } else { Some(0) })
}

/// What kind of picture this is, by its first bytes. Apps can say it wrongly: Apple Music
/// says "image/jpeg,image/jpe,image/jpg", which no page can read.
pub fn picture_type(bytes: &[u8], said: &str) -> String {
    let known = match bytes {
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [b'B', b'M', ..] => "image/bmp",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        _ => "",
    };
    if !known.is_empty() {
        return known.into();
    }
    let first = said.split([',', ';']).next().unwrap_or("").trim();
    let plain = |c: char| c.is_ascii_alphanumeric() || "/+-.".contains(c);
    if first.starts_with("image/") && first.chars().all(plain) {
        first.into()
    } else {
        "image/png".into()
    }
}

/// The package a Store app's program was installed with, from where it is:
/// `…\WindowsApps\Name_1.2.3.0_x64__hash\Some.exe` belongs to `name_hash`.
fn package_of(path: &str) -> Option<String> {
    let mut parts = path.split('\\');
    parts.find(|p| p.eq_ignore_ascii_case("WindowsApps"))?;
    let folder = parts.next()?;
    let (name, rest) = folder.split_once('_')?;
    let hash = rest.rsplit('_').next()?;
    Some(format!("{name}_{hash}").to_lowercase())
}

/// Does this program belong to the media source with app id `target` (lowercased)?
/// Windows gives desktop apps an id like "Spotify.exe" and Store apps one like
/// "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"; browsers use names like "MSEdge", or a
/// code, and then `folder` is where that browser is. A Store app's sound can come from
/// another program of its package: Apple Music's comes from AMPLibraryAgent.exe.
pub fn matches(target: &str, folder: Option<&str>, path: &str, aumid: Option<&str>) -> bool {
    if let Some(folder) = folder {
        return path
            .rsplit_once('\\')
            .is_some_and(|(at, _)| at.eq_ignore_ascii_case(folder));
    }
    if aumid == Some(target) {
        return true;
    }
    if let Some((package, _)) = target.split_once('!') {
        if package_of(path).is_some_and(|p| p == package) {
            return true;
        }
    }
    let exe = path.rsplit('\\').next().unwrap_or("").to_lowercase();
    if target == exe || target.ends_with(&format!("\\{exe}")) {
        return true;
    }
    let stem = exe.strip_suffix(".exe").unwrap_or(&exe);
    stem.len() >= 4 && target.contains(stem)
}

#[cfg(test)]
mod tests {
    use super::*;

    const APPLE: &str = "AppleInc.AppleMusicWin_nzyj5cx40ttqa!App";

    #[test]
    fn apple_music_song() {
        let n = put_right(APPLE, "Apple Music", "Wilmette — Hyperfocused", "");
        assert_eq!((&*n.artist, &*n.album), ("Wilmette", "Hyperfocused"));
        assert!(!n.video);
        // The album can have a dash of its own.
        let n = put_right(
            APPLE,
            "Apple Music",
            "Tom Holkenborg — Rebel Moon — Part One",
            "",
        );
        assert_eq!(n.album, "Rebel Moon — Part One");
        // Should Apple put it right one day, nothing is taken apart.
        let n = put_right(APPLE, "Apple Music", "A — B", "C");
        assert_eq!((&*n.artist, &*n.album), ("A — B", "C"));
        assert_eq!(put_right(APPLE, "Apple Music", "Solo", "").artist, "Solo");
        // Another app's dash is left alone.
        assert_eq!(
            put_right("Spotify.exe", "Spotify", "A — B", "").artist,
            "A — B"
        );
    }

    #[test]
    fn youtube() {
        let n = put_right("Chrome", "Chrome", "Some Channel", "");
        assert!(n.video && !n.cover_inside);
        let n = put_right("Chrome", "Chrome", "Daft Punk - Topic", "");
        assert_eq!(n.artist, "Daft Punk");
        assert!(n.cover_inside && !n.video);
        // YouTube Music names the album.
        assert!(!put_right("Chrome", "Chrome", "Daft Punk", "Discovery").video);
        assert!(!put_right("Spotify.exe", "Spotify", "Daft Punk", "").video);
    }

    #[test]
    fn names() {
        assert_eq!(friendly(APPLE, None), "Apple Music");
        assert_eq!(friendly("MSEdge", None), "Edge");
        assert_eq!(friendly("Chrome._crx_cinhimbnkk", None), "Chrome app");
        assert!(is_browser("Chrome._crx_cinhimbnkk", "Chrome app"));
        assert_eq!(friendly("308046B0AF4A39CB", None), "Browser");
        assert_eq!(friendly("308046B0AF4A39CB", Some("Firefox")), "Firefox");
        assert_eq!(friendly("1234ABCD1234ABCD", Some("Zen")), "Zen");
        assert_eq!(friendly(r"C:\Apps\Winamp.exe", None), "Winamp");
        assert!(!is_browser("Spotify.exe", "Spotify"));
        let prime = "AmazonVideo.PrimeVideo_pwbj9vvecjh7j!App";
        assert_eq!(friendly(prime, None), "Prime Video");
        assert_eq!(friendly("Amazon Music.exe", None), "Amazon Music");
    }

    #[test]
    fn whose_sound() {
        let apple = APPLE.to_lowercase();
        let agent = r"C:\Program Files\WindowsApps\AppleInc.AppleMusicWin_1.1540.1.0_x64__nzyj5cx40ttqa\AMPLibraryAgent.exe";
        assert!(matches(&apple, None, agent, None));
        let other = r"C:\Program Files\WindowsApps\AppleInc.AppleTVWin_1.2.0.0_x64__nzyj5cx40ttqa\AMPLibraryAgent.exe";
        assert!(!matches(&apple, None, other, None));
        assert!(matches(
            "spotify.exe",
            None,
            r"C:\Users\a\Spotify.exe",
            None
        ));
        assert!(matches("chrome", None, r"C:\Chrome\chrome.exe", None));
        assert!(!matches("chrome", None, r"C:\Chrome\msedge.exe", None));
        let at = r"C:\Program Files\Mozilla Firefox";
        let fox = r"C:\Program Files\Mozilla Firefox\firefox.exe";
        assert!(matches("308046b0af4a39cb", Some(at), fox, None));
        assert!(!matches(
            "308046b0af4a39cb",
            Some(at),
            r"D:\firefox.exe",
            None
        ));
    }

    #[test]
    fn which_to_show() {
        let l = |x: &[(&str, bool)]| {
            x.iter()
                .map(|(a, b)| (a.to_string(), *b))
                .collect::<Vec<_>>()
        };
        let both = l(&[("spotify", false), ("apple", true)]);
        // Windows' own choice wins while it isn't ignored.
        assert_eq!(choose(&both, Some("spotify"), None), Some(0));
        // Chrome is Windows' choice and ignored: the one that plays, or else the last one shown.
        assert_eq!(choose(&both, Some("chrome"), Some("spotify")), Some(1));
        let still = l(&[("spotify", false), ("apple", false)]);
        assert_eq!(choose(&still, Some("chrome"), Some("apple")), Some(1));
        assert_eq!(choose(&still, None, None), Some(0));
        assert_eq!(choose(&[], Some("chrome"), None), None);
    }

    #[test]
    fn pictures() {
        let said = "image/jpeg,image/jpe,image/jpg";
        assert_eq!(picture_type(&[0xFF, 0xD8, 0xFF, 0xE0], said), "image/jpeg");
        assert_eq!(picture_type(&[1, 2, 3], said), "image/jpeg");
        assert_eq!(picture_type(&[1, 2, 3], "nonsense"), "image/png");
    }
}
