//! Windows' announcements about sound, for volume.rs: a volume or mute changed,
//! an app started or stopped making sound, a device was plugged in or chosen.
//!
//! Windows calls these on its own threads and must not be kept waiting, so each
//! one only leaves a note for the volume thread, which does the reading.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;

use windows::core::{implement, Ref, Result, BOOL, GUID, PCWSTR};
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::Media::Audio::Endpoints::{
    IAudioEndpointVolume, IAudioEndpointVolumeCallback, IAudioEndpointVolumeCallback_Impl,
};
use windows::Win32::Media::Audio::{
    AudioSessionDisconnectReason, AudioSessionState, EDataFlow, ERole, IAudioSessionControl,
    IAudioSessionEvents, IAudioSessionEvents_Impl, IAudioSessionManager2,
    IAudioSessionNotification, IAudioSessionNotification_Impl, IMMDeviceEnumerator,
    IMMNotificationClient, IMMNotificationClient_Impl, AUDIO_VOLUME_NOTIFICATION_DATA,
    DEVICE_STATE,
};

use crate::volume::Cmd;

/// Leaves notes for the volume thread: one at a time, however many announcements come.
#[derive(Clone)]
pub struct Teller {
    tx: Sender<Cmd>,
    told: Arc<AtomicBool>,
    rescan: Arc<AtomicBool>,
}

impl Teller {
    pub fn new(tx: Sender<Cmd>) -> Teller {
        Teller {
            tx,
            told: Arc::default(),
            rescan: Arc::default(),
        }
    }

    fn changed(&self) {
        if !self.told.swap(true, Ordering::AcqRel) {
            let _ = self.tx.send(Cmd::Changed);
        }
    }

    pub fn rescan(&self) {
        self.rescan.store(true, Ordering::Release);
        if !self.told.swap(true, Ordering::AcqRel) {
            let _ = self.tx.send(Cmd::Rescan);
        }
    }

    /// The volume thread is about to read. Whether devices and sessions need looking up too.
    pub fn heard(&self) -> bool {
        self.told.store(false, Ordering::Release);
        self.rescan.swap(false, Ordering::AcqRel)
    }
}

#[implement(
    IAudioSessionEvents,
    IAudioSessionNotification,
    IAudioEndpointVolumeCallback,
    IMMNotificationClient
)]
struct Listener(Teller);

impl IAudioSessionEvents_Impl for Listener_Impl {
    fn OnSimpleVolumeChanged(&self, _: f32, _: BOOL, _: *const GUID) -> Result<()> {
        self.0.changed();
        Ok(())
    }
    // Which of an app's sessions is playing decides what the visualizer listens to.
    fn OnStateChanged(&self, _: AudioSessionState) -> Result<()> {
        self.0.rescan();
        Ok(())
    }
    fn OnSessionDisconnected(&self, _: AudioSessionDisconnectReason) -> Result<()> {
        self.0.rescan();
        Ok(())
    }
    fn OnDisplayNameChanged(&self, _: &PCWSTR, _: *const GUID) -> Result<()> {
        Ok(())
    }
    fn OnIconPathChanged(&self, _: &PCWSTR, _: *const GUID) -> Result<()> {
        Ok(())
    }
    fn OnChannelVolumeChanged(&self, _: u32, _: *const f32, _: u32, _: *const GUID) -> Result<()> {
        Ok(())
    }
    fn OnGroupingParamChanged(&self, _: *const GUID, _: *const GUID) -> Result<()> {
        Ok(())
    }
}

impl IAudioSessionNotification_Impl for Listener_Impl {
    fn OnSessionCreated(&self, _: Ref<IAudioSessionControl>) -> Result<()> {
        self.0.rescan();
        Ok(())
    }
}

impl IAudioEndpointVolumeCallback_Impl for Listener_Impl {
    fn OnNotify(&self, _: *mut AUDIO_VOLUME_NOTIFICATION_DATA) -> Result<()> {
        self.0.changed();
        Ok(())
    }
}

impl IMMNotificationClient_Impl for Listener_Impl {
    fn OnDeviceStateChanged(&self, _: &PCWSTR, _: DEVICE_STATE) -> Result<()> {
        self.0.rescan();
        Ok(())
    }
    fn OnDeviceAdded(&self, _: &PCWSTR) -> Result<()> {
        self.0.rescan();
        Ok(())
    }
    fn OnDeviceRemoved(&self, _: &PCWSTR) -> Result<()> {
        self.0.rescan();
        Ok(())
    }
    fn OnDefaultDeviceChanged(&self, _: EDataFlow, _: ERole, _: &PCWSTR) -> Result<()> {
        self.0.rescan();
        Ok(())
    }
    fn OnPropertyValueChanged(&self, _: &PCWSTR, _: &PROPERTYKEY) -> Result<()> {
        Ok(())
    }
}

/// What the volume thread is listening to now. It is cleared
/// on the volume thread: Windows doesn't allow that from inside one of them.
pub struct Watch {
    teller: Teller,
    sessions: Vec<(IAudioSessionControl, IAudioSessionEvents)>,
    managers: Vec<(IAudioSessionManager2, IAudioSessionNotification)>,
    endpoint: Option<(IAudioEndpointVolume, IAudioEndpointVolumeCallback)>,
}

impl Watch {
    pub fn new(teller: &Teller) -> Watch {
        Watch {
            teller: teller.clone(),
            sessions: Vec::new(),
            managers: Vec::new(),
            endpoint: None,
        }
    }

    /// Volume, mute and state of one app's session.
    pub fn session(&mut self, s: &IAudioSessionControl) {
        let l: IAudioSessionEvents = Listener(self.teller.clone()).into();
        if unsafe { s.RegisterAudioSessionNotification(&l) }.is_ok() {
            self.sessions.push((s.clone(), l));
        }
    }

    /// New sessions on one device.
    pub fn sessions_of(&mut self, m: &IAudioSessionManager2) {
        let l: IAudioSessionNotification = Listener(self.teller.clone()).into();
        if unsafe { m.RegisterSessionNotification(&l) }.is_ok() {
            self.managers.push((m.clone(), l));
        }
    }

    /// The Windows master volume.
    pub fn endpoint(&mut self, e: &IAudioEndpointVolume) {
        let l: IAudioEndpointVolumeCallback = Listener(self.teller.clone()).into();
        if unsafe { e.RegisterControlChangeNotify(&l) }.is_ok() {
            self.endpoint = Some((e.clone(), l));
        }
    }
}

impl Watch {
    /// Stops every announcement.
    pub fn clear(&mut self) {
        unsafe {
            for (s, l) in self.sessions.drain(..) {
                let _ = s.UnregisterAudioSessionNotification(&l);
            }
            for (m, l) in self.managers.drain(..) {
                let _ = m.UnregisterSessionNotification(&l);
            }
            if let Some((e, l)) = self.endpoint.take() {
                let _ = e.UnregisterControlChangeNotify(&l);
            }
        }
    }
}

/// Devices plugged in, removed or made the default.
pub struct Devices(Option<(IMMDeviceEnumerator, IMMNotificationClient)>);

impl Devices {
    pub fn new(en: Option<IMMDeviceEnumerator>, teller: &Teller) -> Devices {
        Devices(en.and_then(|en| {
            let l: IMMNotificationClient = Listener(teller.clone()).into();
            unsafe { en.RegisterEndpointNotificationCallback(&l) }.ok()?;
            Some((en, l))
        }))
    }
}

impl Drop for Devices {
    fn drop(&mut self) {
        if let Some((en, l)) = self.0.take() {
            unsafe {
                let _ = en.UnregisterEndpointNotificationCallback(&l);
            }
        }
    }
}
