//! Bridge to Windows' Global System Media Transport Controls (the same feed the
//! volume flyout uses). Works with Spotify, browsers, Apple Music and any app
//! that reports its playback to Windows.

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use windows::core::Result;
use windows::Foundation::TypedEventHandler;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Media::MediaPlaybackAutoRepeatMode as RepeatMode;
use windows::Storage::Streams::DataReader;

/// Windows says when something changes (`Watch`). These are the back-up checks, for an
/// app that changes without saying: slow, and slower while nobody can see the player.
const CHECK: Duration = Duration::from_secs(3);
const CHECK_UNSEEN: Duration = Duration::from_secs(10);
/// While something is expected (a cover, the answer to a button, a failed call's retry).
const SOON: Duration = Duration::from_millis(400);
/// After a button, long enough for a slow app to have done it (within the two seconds of
/// quicker checks that follow one).
const CONFIRM: Duration = Duration::from_millis(1200);
/// An app can announce many changes at once; they are read together this long after the first.
const GATHER: Duration = Duration::from_millis(60);
/// Wait this long after a track change before reading the cover, so apps that
/// update the title before the thumbnail don't hand us the previous cover.
const ART_SETTLE: Duration = Duration::from_millis(500);
const ART_GIVE_UP: Duration = Duration::from_secs(5);

/// Limits for waiting on the music app. A hung app must never freeze the card.
const PROPS_LIMIT: Duration = Duration::from_secs(2);
const CMD_LIMIT: Duration = Duration::from_secs(3);
const ART_LIMIT: Duration = Duration::from_secs(4);
const ASYNC_TICK: Duration = Duration::from_millis(5);

/// Like `.get()` on a WinRT `IAsyncOperation`, but gives up after `$limit`:
/// the operation is cancelled and an `ERROR_TIMEOUT` error is returned, so
/// callers take their usual failure path. A macro because windows 0.61 does
/// not re-export `IAsyncOperation`/`AsyncStatus` (they live in windows-future).
macro_rules! wait {
    ($op:expr, $limit:expr) => {{
        let op = $op;
        let deadline = Instant::now() + $limit;
        loop {
            match op.Status() {
                // AsyncStatus::Started == 0; anything else means finished.
                Ok(st) if st.0 == 0 => {
                    if Instant::now() >= deadline {
                        let _ = op.Cancel();
                        // HRESULT_FROM_WIN32(ERROR_TIMEOUT)
                        break Err(windows::core::Error::from_hresult(windows::core::HRESULT(
                            0x8007_05B4_u32 as i32,
                        )));
                    }
                    std::thread::sleep(ASYNC_TICK);
                }
                _ => break op.GetResults(),
            }
        }
    }};
}

#[derive(Deserialize, Debug)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Command {
    PlayPause,
    Next,
    Previous,
    Seek {
        ms: i64,
    },
    Shuffle,
    Repeat,
    /// `None` follows whatever Windows considers the current session.
    Select {
        id: Option<String>,
    },
    /// Re-send the current state (the window just loaded).
    Refresh,
    /// Windows says the session, song, playback or position changed.
    #[serde(skip)]
    Changed,
}

#[derive(Serialize, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
struct Source {
    id: String,
    name: String,
}

#[derive(Serialize, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    sources: Vec<Source>,
    active: Option<String>,
    active_name: String,
    following: bool,
    title: String,
    artist: String,
    album: String,
    playing: bool,
    position_ms: i64,
    duration_ms: i64,
    updated_at_ms: i64,
    can_play_pause: bool,
    can_next: bool,
    can_prev: bool,
    can_seek: bool,
    can_shuffle: bool,
    can_repeat: bool,
    shuffle: bool,
    repeat: String,
    track_key: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Art {
    track_key: String,
    data_url: Option<String>,
}

pub fn spawn(app: AppHandle) -> Sender<Command> {
    let (tx, rx) = mpsc::channel();
    let bell = tx.clone();
    std::thread::spawn(move || {
        unsafe {
            let _ = windows::Win32::System::WinRT::RoInitialize(
                windows::Win32::System::WinRT::RO_INIT_MULTITHREADED,
            );
        }
        run(app, rx, bell);
    });
    tx
}

/// One `Changed` waits in the queue at a time, however many changes Windows announces.
static TOLD: AtomicBool = AtomicBool::new(false);

fn tell(tx: &Sender<Command>) {
    if !TOLD.swap(true, Ordering::AcqRel) {
        let _ = tx.send(Command::Changed);
    }
}

/// Windows' announcements for the session being shown. Dropping it stops them.
struct Watch {
    session: Session,
    media: Option<i64>,
    playback: Option<i64>,
    timeline: Option<i64>,
}

impl Watch {
    fn new(session: &Session, tx: &Sender<Command>) -> Watch {
        let (a, b, c) = (tx.clone(), tx.clone(), tx.clone());
        Watch {
            media: session
                .MediaPropertiesChanged(&TypedEventHandler::new(move |_, _| {
                    tell(&a);
                    Ok(())
                }))
                .ok(),
            playback: session
                .PlaybackInfoChanged(&TypedEventHandler::new(move |_, _| {
                    tell(&b);
                    Ok(())
                }))
                .ok(),
            timeline: session
                .TimelinePropertiesChanged(&TypedEventHandler::new(move |_, _| {
                    tell(&c);
                    Ok(())
                }))
                .ok(),
            session: session.clone(),
        }
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        if let Some(t) = self.media {
            let _ = self.session.RemoveMediaPropertiesChanged(t);
        }
        if let Some(t) = self.playback {
            let _ = self.session.RemovePlaybackInfoChanged(t);
        }
        if let Some(t) = self.timeline {
            let _ = self.session.RemoveTimelinePropertiesChanged(t);
        }
    }
}

fn run(app: AppHandle, rx: Receiver<Command>, tx: Sender<Command>) {
    let manager = loop {
        match Manager::RequestAsync().and_then(|op| wait!(op, CMD_LIMIT)) {
            Ok(m) => break m,
            Err(_) => std::thread::sleep(Duration::from_secs(2)),
        }
    };

    // For as long as Aster runs, so these are never taken back.
    let (a, b) = (tx.clone(), tx.clone());
    // Set when the list of apps changed: an app that closed and came back has the same
    // name but a new session, which has to be watched afresh.
    let stale = std::sync::Arc::new(AtomicBool::new(false));
    let stale2 = stale.clone();
    let _ = manager.CurrentSessionChanged(&TypedEventHandler::new(move |_, _| {
        tell(&a);
        Ok(())
    }));
    let _ = manager.SessionsChanged(&TypedEventHandler::new(move |_, _| {
        stale2.store(true, Ordering::Release);
        tell(&b);
        Ok(())
    }));
    let mut watch: Option<(String, Watch)> = None;
    // Look again soon until then: a button was pressed and its result is on the way.
    let mut soon_until = Instant::now() + Duration::from_secs(2); // and just after start-up

    let mut selected: Option<String> = None;
    let mut last: Option<Snapshot> = None;
    let mut fails = 0u32;
    // The page shows a button's effect at once. If the app ignored it, Windows announces nothing,
    // so the state is sent again a little later even when it hasn't changed.
    let mut confirm_at: Option<Instant> = None;
    // Art bookkeeping: the track we last sent a cover for, and when the current one started.
    let mut art_sent_for = String::from("\u{0}");
    let mut track_seen: (String, Instant) = (String::new(), Instant::now());

    loop {
        let cover_due = last.as_ref().is_some_and(|s| s.track_key != art_sent_for);
        let wait = if (1..10).contains(&fails) || cover_due || Instant::now() < soon_until {
            SOON
        } else if crate::seen::SEEN.load(Ordering::Relaxed) {
            CHECK
        } else {
            CHECK_UNSEEN
        };
        match rx.recv_timeout(wait) {
            Ok(Command::Select { id }) => selected = id,
            Ok(Command::Refresh) => {
                last = None;
                art_sent_for = String::from("\u{0}");
            }
            Ok(Command::Changed) => {
                std::thread::sleep(GATHER);
                TOLD.store(false, Ordering::Release);
            }
            Ok(cmd) => {
                soon_until = Instant::now() + Duration::from_secs(2);
                confirm_at = Some(Instant::now() + CONFIRM);
                if let Some(s) = pick(&manager, &selected) {
                    let _ = apply(&s, cmd);
                    // Give the app a moment to publish its new state.
                    std::thread::sleep(Duration::from_millis(120));
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }

        // A source the user picked has gone away: fall back to following.
        let session = pick(&manager, &selected);
        if selected.is_some() && session.is_none() {
            selected = None;
        }
        let session = session.or_else(|| manager.GetCurrentSession().ok());

        let id = session.as_ref().map(id_of);
        if stale.swap(false, Ordering::AcqRel) || watch.as_ref().map(|w| &w.0) != id.as_ref() {
            watch = None; // the old one stops before the new one starts
            if let (Some(s), Some(id)) = (&session, id) {
                watch = Some((id, Watch::new(s, &tx)));
            }
        }

        // One failed Windows call (it happens while an app is busy) shouldn't blank the
        // player: keep showing the last state, and only clear it after three failures in
        // a row, or at once when there is no session at all.
        // The song's details alone can fail to read too, and a blank title would look like
        // another song: that counts as a failed call while there is a title to keep.
        let titled = last
            .as_ref()
            .filter(|l| fails < 2 && !l.title.is_empty())
            .and_then(|l| l.active.clone());
        let snap = match snapshot(&manager, session.as_ref(), &selected, titled) {
            Ok(s) => {
                fails = 0;
                s
            }
            Err(_) => {
                fails += 1;
                if session.is_some() && fails < 3 && last.is_some() {
                    continue;
                }
                Snapshot {
                    following: selected.is_none(),
                    repeat: "none".into(),
                    ..Default::default()
                }
            }
        };

        if snap.track_key != track_seen.0 {
            track_seen = (snap.track_key.clone(), Instant::now());
        }
        if snap.track_key != art_sent_for && track_seen.1.elapsed() >= ART_SETTLE {
            let data_url = session.as_ref().and_then(|s| art(s).ok().flatten());
            if data_url.is_some() || track_seen.1.elapsed() >= ART_GIVE_UP || session.is_none() {
                let _ = app.emit(
                    "art",
                    Art {
                        track_key: snap.track_key.clone(),
                        data_url,
                    },
                );
                art_sent_for = snap.track_key.clone();
            }
        }

        crate::volume::set_target(snap.active.as_deref().unwrap_or(""), &snap.active_name);
        let confirm = confirm_at.is_some_and(|t| Instant::now() >= t);
        if confirm {
            confirm_at = None;
        }
        if confirm || last.as_ref() != Some(&snap) {
            let _ = app.emit("media", &snap);
            last = Some(snap);
        }
    }
}

fn id_of(s: &Session) -> String {
    s.SourceAppUserModelId()
        .map(|h| h.to_string())
        .unwrap_or_default()
}

/// The session the user picked, if it still exists; otherwise Windows' current one.
fn pick(m: &Manager, selected: &Option<String>) -> Option<Session> {
    if let Some(want) = selected {
        let list = m.GetSessions().ok()?;
        for i in 0..list.Size().unwrap_or(0) {
            if let Ok(s) = list.GetAt(i) {
                if &id_of(&s) == want {
                    return Some(s);
                }
            }
        }
        return None;
    }
    m.GetCurrentSession().ok()
}

/// `titled` is the app whose song has a title on screen: failing to read that app's
/// details is an error rather than a song without a name.
fn snapshot(
    m: &Manager,
    s: Option<&Session>,
    selected: &Option<String>,
    titled: Option<String>,
) -> Result<Snapshot> {
    let mut snap = Snapshot {
        following: selected.is_none(),
        repeat: "none".into(),
        ..Default::default()
    };
    let list = m.GetSessions()?;
    for i in 0..list.Size()? {
        let id = id_of(&list.GetAt(i)?);
        if !id.is_empty() && !snap.sources.iter().any(|x| x.id == id) {
            snap.sources.push(Source {
                name: friendly(&id),
                id,
            });
        }
    }
    let Some(s) = s else { return Ok(snap) };

    let id = id_of(s);
    snap.active_name = friendly(&id);
    snap.active = Some(id);

    let details = s
        .TryGetMediaPropertiesAsync()
        .and_then(|op| wait!(op, PROPS_LIMIT));
    if titled.is_some() && titled == snap.active {
        if let Err(e) = &details {
            return Err(e.clone());
        }
    }
    if let Ok(p) = details {
        snap.title = p.Title().map(|h| h.to_string()).unwrap_or_default();
        snap.artist = p.Artist().map(|h| h.to_string()).unwrap_or_default();
        snap.album = p.AlbumTitle().map(|h| h.to_string()).unwrap_or_default();
        if snap.artist.is_empty() {
            snap.artist = p.AlbumArtist().map(|h| h.to_string()).unwrap_or_default();
        }
    }

    let info = s.GetPlaybackInfo()?;
    snap.playing = info.PlaybackStatus()? == Status::Playing;
    let c = info.Controls()?;
    snap.can_play_pause =
        c.IsPlayPauseToggleEnabled()? || c.IsPlayEnabled()? || c.IsPauseEnabled()?;
    snap.can_next = c.IsNextEnabled()?;
    snap.can_prev = c.IsPreviousEnabled()?;
    snap.can_seek = c.IsPlaybackPositionEnabled()?;
    snap.can_shuffle = c.IsShuffleEnabled()?;
    snap.can_repeat = c.IsRepeatEnabled()?;
    snap.shuffle = info
        .IsShuffleActive()
        .and_then(|r| r.Value())
        .unwrap_or(false);
    snap.repeat = match info.AutoRepeatMode().and_then(|r| r.Value()) {
        Ok(RepeatMode::Track) => "track",
        Ok(RepeatMode::List) => "list",
        _ => "none",
    }
    .into();

    let t = s.GetTimelineProperties()?;
    snap.position_ms = t.Position()?.Duration / 10_000;
    snap.duration_ms = (t.EndTime()?.Duration - t.StartTime()?.Duration).max(0) / 10_000;
    // Windows DateTime: 100 ns ticks since 1601-01-01 UTC.
    snap.updated_at_ms = (t.LastUpdatedTime()?.UniversalTime - 116_444_736_000_000_000) / 10_000;

    snap.track_key = format!(
        "{}\u{1}{}\u{1}{}\u{1}{}",
        snap.active.as_deref().unwrap_or(""),
        snap.title,
        snap.artist,
        snap.album
    );
    Ok(snap)
}

fn apply(s: &Session, cmd: Command) -> Result<()> {
    match cmd {
        Command::PlayPause => {
            wait!(s.TryTogglePlayPauseAsync()?, CMD_LIMIT)?;
        }
        Command::Next => {
            wait!(s.TrySkipNextAsync()?, CMD_LIMIT)?;
        }
        Command::Previous => {
            wait!(s.TrySkipPreviousAsync()?, CMD_LIMIT)?;
        }
        Command::Seek { ms } => {
            wait!(
                s.TryChangePlaybackPositionAsync(ms.clamp(0, i64::MAX / 10_000) * 10_000)?,
                CMD_LIMIT
            )?;
        }
        Command::Shuffle => {
            let on = s
                .GetPlaybackInfo()?
                .IsShuffleActive()
                .and_then(|r| r.Value())
                .unwrap_or(false);
            wait!(s.TryChangeShuffleActiveAsync(!on)?, CMD_LIMIT)?;
        }
        Command::Repeat => {
            let now = s
                .GetPlaybackInfo()?
                .AutoRepeatMode()
                .and_then(|r| r.Value())
                .unwrap_or(RepeatMode::None);
            let next = if now == RepeatMode::None {
                RepeatMode::List
            } else if now == RepeatMode::List {
                RepeatMode::Track
            } else {
                RepeatMode::None
            };
            wait!(s.TryChangeAutoRepeatModeAsync(next)?, CMD_LIMIT)?;
        }
        Command::Select { .. } | Command::Refresh | Command::Changed => {}
    }
    Ok(())
}

/// The current cover as a data: URL, if the app provides one.
fn art(s: &Session) -> Result<Option<String>> {
    let p = wait!(s.TryGetMediaPropertiesAsync()?, ART_LIMIT)?;
    let Ok(thumb) = p.Thumbnail() else {
        return Ok(None);
    };
    let stream = wait!(thumb.OpenReadAsync()?, ART_LIMIT)?;
    let size = stream.Size()? as u32;
    if size == 0 {
        return Ok(None);
    }
    let mime = stream
        .ContentType()
        .map(|h| h.to_string())
        .ok()
        .filter(|m| m.starts_with("image/"))
        .unwrap_or_else(|| "image/png".into());
    let reader = DataReader::CreateDataReader(&stream)?;
    wait!(reader.LoadAsync(size)?, ART_LIMIT)?;
    let mut buf = vec![0u8; size as usize];
    reader.ReadBytes(&mut buf)?;
    Ok(Some(format!(
        "data:{};base64,{}",
        mime,
        base64::engine::general_purpose::STANDARD.encode(&buf)
    )))
}

fn friendly(id: &str) -> String {
    let lower = id.to_lowercase();
    const KNOWN: &[(&str, &str)] = &[
        ("spotify", "Spotify"),
        ("applemusic", "Apple Music"),
        ("itunes", "iTunes"),
        ("msedge", "Edge"),
        ("chrome", "Chrome"),
        ("firefox", "Firefox"),
        ("brave", "Brave"),
        ("opera", "Opera"),
        ("zunemusic", "Media Player"),
        ("vlc", "VLC"),
        ("tidal", "TIDAL"),
        ("deezer", "Deezer"),
        ("amazon", "Amazon Music"),
    ];
    if let Some((_, name)) = KNOWN.iter().find(|(k, _)| lower.contains(k)) {
        return (*name).into();
    }
    let base = id.rsplit(['\\', '/']).next().unwrap_or(id);
    let base = base.split('!').next().unwrap_or(base);
    let base = base
        .strip_suffix(".exe")
        .or_else(|| base.strip_suffix(".EXE"))
        .unwrap_or(base);
    let name = base.rsplit('.').next().unwrap_or(base);
    // Chrome installed for one user, and some other browsers, report only a
    // hash (such as 308046B0AF4A39CB) instead of a name, which means nothing
    // to anyone. Call it what it almost always is.
    if name.len() >= 8 && name.chars().all(|c| c.is_ascii_hexdigit()) {
        return "Browser".into();
    }
    name.to_string()
}
