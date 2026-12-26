// Audio on Windows: Win32 winmm MCI playback and recording. Spec: Audio.native.ts next to this
// file. Copied into the app by `bake add audio` (registry/modules/audio); the app owns it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::audio_spec::*;
use bake_runtime::app_directories::AppDirectories;
use bake_runtime::modules::{ModuleError, Subscription};

trait MciBackend: Send + Sync {
    fn send(&self, cmd: &str) -> Result<String, u32>;
    fn query_u64(&self, cmd: &str) -> Option<u64> {
        self.send(cmd).ok()?.trim().parse::<u64>().ok()
    }
}

struct WinmmBackend;

impl MciBackend for WinmmBackend {
    fn send(&self, cmd: &str) -> Result<String, u32> {
        winmm::send(cmd)
    }
}

struct State {
    is_loaded: bool,
    is_playing: bool,
    is_looping: bool,
    volume: f64,
    recording_path: Option<String>,
    recording_started: Option<Instant>,
}

pub struct AudioModule {
    state: Arc<Mutex<State>>,
    mci: Arc<dyn MciBackend>,
}

impl Default for AudioModule {
    fn default() -> Self {
        Self::with_backend(Arc::new(WinmmBackend))
    }
}

impl AudioModule {
    fn with_backend(mci: Arc<dyn MciBackend>) -> Self {
        Self {
            state: Arc::new(Mutex::new(State {
                is_loaded: false,
                is_playing: false,
                is_looping: false,
                volume: 1.0,
                recording_path: None,
                recording_started: None,
            })),
            mci,
        }
    }

    fn status_snapshot(state: &Arc<Mutex<State>>, mci: &Arc<dyn MciBackend>) -> AudioStatus {
        let s = state.lock().unwrap();
        let pos_ms = if s.is_loaded { mci.query_u64("status bn_audio position").unwrap_or(0) } else { 0 };
        let len_ms = if s.is_loaded { mci.query_u64("status bn_audio length").unwrap_or(0) } else { 0 };
        AudioStatus {
            isLoaded: s.is_loaded,
            isPlaying: s.is_playing,
            positionSeconds: pos_ms as f64 / 1000.0,
            durationSeconds: len_ms as f64 / 1000.0,
            volume: s.volume,
            isLooping: s.is_looping,
        }
    }
}

impl AudioSpec for AudioModule {
    fn load(&self, uri: String, options: Option<AudioPlayOptions>) -> Result<AudioStatus, ModuleError> {
        let trimmed = uri.trim();
        if trimmed.is_empty() || trimmed.chars().any(|c| matches!(c, '\r' | '\n' | '\0' | '"')) {
            return Err(ModuleError::new("E_ARGUMENT", "Audio.load: invalid uri"));
        }
        if let Some(requested_vol) = options.as_ref().and_then(|o| o.volume) {
            if !requested_vol.is_finite() || !(0.0..=1.0).contains(&requested_vol) {
                return Err(ModuleError::new(
                    "E_ARGUMENT",
                    "Audio.load: volume must be finite and in [0, 1]",
                ));
            }
        }
        let existing_vol = self.state.lock().unwrap().volume;
        let vol = options.as_ref().and_then(|o| o.volume).unwrap_or(existing_vol);
        let looping = options.as_ref().and_then(|o| o.isLooping).unwrap_or(false);

        let _ = self.mci.send("close bn_audio");
        let path = resolve_mci_path(trimmed);
        self.mci
            .send(&format!("open \"{path}\" alias bn_audio"))
            .map_err(|e| ModuleError::new("E_FAILED", format!("Audio.load failed: {e}")))?;
        let _ = self.mci.send("set bn_audio time format milliseconds");
        let _ = self
            .mci
            .send(&format!("setaudio bn_audio volume to {}", (vol * 1000.0) as u32));
        {
            let mut s = self.state.lock().unwrap();
            s.is_loaded = true;
            s.is_playing = false;
            s.is_looping = looping;
            s.volume = vol;
        }
        Ok(Self::status_snapshot(&self.state, &self.mci))
    }

    fn unload(&self) -> Result<(), ModuleError> {
        let was_loaded = {
            let mut s = self.state.lock().unwrap();
            let prev = s.is_loaded;
            s.is_loaded = false;
            s.is_playing = false;
            s.is_looping = false;
            prev
        };
        if was_loaded {
            let _ = self.mci.send("close bn_audio");
        }
        Ok(())
    }

    fn play(&self) -> Result<(), ModuleError> {
        let looping = {
            let s = self.state.lock().unwrap();
            if !s.is_loaded {
                return Err(ModuleError::new("E_FAILED", "Audio.play: no audio source is loaded"));
            }
            s.is_looping
        };
        let cmd = if looping { "play bn_audio repeat" } else { "play bn_audio" };
        self.mci
            .send(cmd)
            .map_err(|e| ModuleError::new("E_FAILED", format!("Audio.play failed: {e}")))?;
        self.state.lock().unwrap().is_playing = true;
        Ok(())
    }

    fn pause(&self) -> Result<(), ModuleError> {
        let is_loaded = {
            let mut s = self.state.lock().unwrap();
            s.is_playing = false;
            s.is_loaded
        };
        if is_loaded {
            let _ = self.mci.send("pause bn_audio");
        }
        Ok(())
    }

    fn stop(&self) -> Result<(), ModuleError> {
        let is_loaded = {
            let mut s = self.state.lock().unwrap();
            s.is_playing = false;
            s.is_loaded
        };
        if is_loaded {
            let _ = self.mci.send("stop bn_audio");
            let _ = self.mci.send("seek bn_audio to start");
        }
        Ok(())
    }

    fn seek(&self, seconds: f64) -> Result<(), ModuleError> {
        if !seconds.is_finite() || seconds < 0.0 {
            return Err(ModuleError::new("E_ARGUMENT", "Audio.seek: seconds must be finite and >= 0"));
        }
        let (is_loaded, was_playing, is_looping) = {
            let s = self.state.lock().unwrap();
            (s.is_loaded, s.is_playing, s.is_looping)
        };
        if !is_loaded {
            return Err(ModuleError::new("E_FAILED", "Audio.seek: no audio source is loaded"));
        }
        let ms = (seconds * 1000.0) as u64;
        self.mci
            .send(&format!("seek bn_audio to {ms}"))
            .map_err(|e| ModuleError::new("E_FAILED", format!("Audio.seek failed: {e}")))?;
        if was_playing {
            let cmd = if is_looping { "play bn_audio repeat" } else { "play bn_audio" };
            let _ = self.mci.send(cmd);
        }
        Ok(())
    }

    fn set_volume(&self, volume: f64) -> Result<(), ModuleError> {
        if !volume.is_finite() || !(0.0..=1.0).contains(&volume) {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Audio.setVolume: volume must be finite and in [0, 1]",
            ));
        }
        let is_loaded = {
            let mut s = self.state.lock().unwrap();
            s.volume = volume;
            s.is_loaded
        };
        if is_loaded {
            let _ = self
                .mci
                .send(&format!("setaudio bn_audio volume to {}", (volume * 1000.0) as u32));
        }
        Ok(())
    }

    fn get_status(&self) -> Result<AudioStatus, ModuleError> {
        Ok(Self::status_snapshot(&self.state, &self.mci))
    }

    fn start_recording(&self) -> Result<(), ModuleError> {
        let _ = self.mci.send("close bn_rec");
        self.mci
            .send("open new type waveaudio alias bn_rec")
            .map_err(|e| ModuleError::new("E_FAILED", format!("Audio.startRecording failed: {e}")))?;
        if let Err(e) = self.mci.send("record bn_rec") {
            let _ = self.mci.send("close bn_rec");
            return Err(ModuleError::new("E_FAILED", format!("Audio.startRecording failed: {e}")));
        }
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let folder = &AppDirectories::current().temporary;
        // When this fails, saving the recording says why.
        let _ = std::fs::create_dir_all(folder);
        let path = folder
            .join(format!("bakenative-recording-{ts}.wav"))
            .to_string_lossy()
            .into_owned();
        let mut s = self.state.lock().unwrap();
        s.recording_path = Some(path);
        s.recording_started = Some(Instant::now());
        Ok(())
    }

    fn stop_recording(&self) -> Result<AudioRecordingResult, ModuleError> {
        let (path, started) = {
            let mut s = self.state.lock().unwrap();
            (s.recording_path.take(), s.recording_started.take())
        };
        let path = path.ok_or_else(|| ModuleError::new("E_FAILED", "Audio.stopRecording: no active recording"))?;
        let duration = started.map(|i| i.elapsed().as_secs_f64()).unwrap_or(0.0);
        let _ = self.mci.send("stop bn_rec");
        let save_res = self.mci.send(&format!("save bn_rec \"{path}\""));
        let _ = self.mci.send("close bn_rec");
        save_res.map_err(|e| ModuleError::new("E_FAILED", format!("Audio.stopRecording save failed: {e}")))?;
        Ok(AudioRecordingResult {
            uri: path_to_file_uri(&path),
            durationSeconds: duration,
        })
    }

    fn on_status_update(
        &self,
        emit: Box<dyn Fn(AudioStatus) + Send + Sync>,
    ) -> Result<Subscription, ModuleError> {
        let running = Arc::new(AtomicBool::new(true));
        let flag = running.clone();
        let state = self.state.clone();
        let mci = self.mci.clone();
        std::thread::spawn(move || {
            while flag.load(Ordering::Relaxed) {
                emit(Self::status_snapshot(&state, &mci));
                std::thread::sleep(Duration::from_millis(250));
            }
        });
        Ok(Box::new(move || {
            running.store(false, Ordering::Relaxed);
        }))
    }
}

fn resolve_mci_path(uri: &str) -> String {
    match uri.strip_prefix("file:///") {
        Some(rest) => percent_decode(rest),
        None => uri.to_string(),
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn path_to_file_uri(path: &str) -> String {
    let normalized = path.replace('\\', "/");
    let mut encoded = String::with_capacity(normalized.len() + 8);
    encoded.push_str("file:///");
    for ch in normalized.trim_start_matches('/').chars() {
        match ch {
            '%' => encoded.push_str("%25"),
            ' ' => encoded.push_str("%20"),
            '#' => encoded.push_str("%23"),
            '?' => encoded.push_str("%3F"),
            _ => encoded.push(ch),
        }
    }
    encoded
}

mod winmm {
    use std::ffi::c_void;

    #[link(name = "winmm")]
    unsafe extern "system" {
        fn mciSendStringW(cmd: *const u16, ret: *mut u16, ret_len: u32, hwnd: *mut c_void) -> u32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn send(cmd: &str) -> Result<String, u32> {
        let wcmd = wide(cmd);
        let mut buf = vec![0u16; 256];
        let rc = unsafe { mciSendStringW(wcmd.as_ptr(), buf.as_mut_ptr(), buf.len() as u32, std::ptr::null_mut()) };
        if rc != 0 {
            return Err(rc);
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Ok(String::from_utf16_lossy(&buf[..len]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;

    struct FakeMci {
        commands: Mutex<Vec<String>>,
        position_ms: Mutex<u64>,
        length_ms: Mutex<u64>,
        fail_prefix: Mutex<Option<String>>,
    }

    impl FakeMci {
        fn new() -> Self {
            Self {
                commands: Mutex::new(Vec::new()),
                position_ms: Mutex::new(1500),
                length_ms: Mutex::new(12000),
                fail_prefix: Mutex::new(None),
            }
        }

        fn fail_on(&self, prefix: &str) {
            *self.fail_prefix.lock().unwrap() = Some(prefix.to_string());
        }

        fn cmds(&self) -> Vec<String> {
            self.commands.lock().unwrap().clone()
        }
    }

    impl MciBackend for FakeMci {
        fn send(&self, cmd: &str) -> Result<String, u32> {
            self.commands.lock().unwrap().push(cmd.to_string());
            if let Some(ref prefix) = *self.fail_prefix.lock().unwrap() {
                if cmd.starts_with(prefix) {
                    return Err(277);
                }
            }
            if cmd == "status bn_audio position" {
                return Ok(self.position_ms.lock().unwrap().to_string());
            }
            if cmd == "status bn_audio length" {
                return Ok(self.length_ms.lock().unwrap().to_string());
            }
            Ok(String::new())
        }
    }

    // Red side only: what main's `load` does with its source, as one function for the tests.
    fn mci_source(uri: &str) -> Result<String, ModuleError> {
        let trimmed = uri.trim();
        if trimmed.is_empty() || trimmed.chars().any(|c| matches!(c, '\r' | '\n' | '\0' | '"')) {
            return Err(ModuleError::new("E_ARGUMENT", "Audio.load: invalid uri"));
        }
        Ok(resolve_mci_path(trimmed))
    }

    #[test]
    fn idle_validation_and_noop_guards() {
        let mci = Arc::new(FakeMci::new());
        let module = AudioModule::with_backend(mci.clone());
        let m = audio_module(module);

        // Idle status
        let status = m.invoke_async("getStatus", &[]).unwrap();
        assert_eq!(status.get("isLoaded"), Some(&Any::from(false)));
        assert_eq!(status.get("isPlaying"), Some(&Any::from(false)));
        assert_eq!(status.get("volume"), Some(&Any::from(1.0)));

        // Idle pause / stop / unload do not send MCI commands
        m.invoke_async("pause", &[]).unwrap();
        m.invoke_async("stop", &[]).unwrap();
        m.invoke_async("unload", &[]).unwrap();
        assert!(mci.cmds().is_empty());

        // Idle play / seek / stopRecording fail closed with E_FAILED
        assert_eq!(m.invoke_async("play", &[]).unwrap_err().code, "E_FAILED");
        assert_eq!(m.invoke_async("seek", &[Any::from(1.0)]).unwrap_err().code, "E_FAILED");
        assert_eq!(m.invoke_async("stopRecording", &[]).unwrap_err().code, "E_FAILED");

        // Argument validation fails closed with E_ARGUMENT
        for bad_uri in ["", "   ", "foo\nbar", "bad\"quote"] {
            assert_eq!(m.invoke_async("load", &[Any::from(bad_uri)]).unwrap_err().code, "E_ARGUMENT");
        }
        for bad_vol in [-0.1, 1.1] {
            assert_eq!(m.invoke_async("setVolume", &[Any::from(bad_vol)]).unwrap_err().code, "E_ARGUMENT");
            assert_eq!(
                m.invoke_async(
                    "load",
                    &[Any::from("track.mp3"), serde_json::json!({ "volume": bad_vol })],
                )
                .unwrap_err()
                .code,
                "E_ARGUMENT"
            );
        }
        assert_eq!(m.invoke_async("seek", &[Any::from(-1.0)]).unwrap_err().code, "E_ARGUMENT");
        // Direct non-finite checks on the trait methods
        let direct = AudioModule::with_backend(mci);
        assert_eq!(direct.set_volume(f64::NAN).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(direct.set_volume(f64::INFINITY).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(direct.seek(f64::NAN).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(direct.seek(f64::INFINITY).unwrap_err().code, "E_ARGUMENT");
    }

    #[test]
    fn a_recording_is_in_a_folder_of_the_app() {
        let mci = Arc::new(FakeMci::new());
        let m = audio_module(AudioModule::with_backend(mci.clone()));
        m.invoke_async("startRecording", &[]).unwrap();
        m.invoke_async("stopRecording", &[]).unwrap();
        let own = &bake_runtime::app_directories::AppDirectories::current().temporary;
        let start = format!("save bn_rec \"{}", own.join("bakenative-recording-").display());
        assert!(mci.cmds().iter().any(|cmd| cmd.starts_with(&start)), "{:?}", mci.cmds());
        assert!(own.is_dir(), "the recorder saves only to a folder that is there");
    }

    #[test]
    fn playback_lifecycle_looping_seek_and_volume() {
        let mci = Arc::new(FakeMci::new());
        let module = AudioModule::with_backend(mci.clone());
        let m = audio_module(module);

        let loaded = m
            .invoke_async(
                "load",
                &[
                    Any::from("file:///C:/Users/John%20Doe/song.mp3"),
                    serde_json::json!({ "isLooping": true, "volume": 0.5 }),
                ],
            )
            .unwrap();
        assert_eq!(loaded.get("isLoaded"), Some(&Any::from(true)));
        assert_eq!(loaded.get("isLooping"), Some(&Any::from(true)));
        assert_eq!(loaded.get("volume"), Some(&Any::from(0.5)));
        assert_eq!(loaded.get("positionSeconds"), Some(&Any::from(1.5)));
        assert_eq!(loaded.get("durationSeconds"), Some(&Any::from(12.0)));
        assert!(mci.cmds().iter().any(|c| c == r#"open "C:\Users\John Doe\song.mp3" alias bn_audio"#));

        m.invoke_async("play", &[]).unwrap();
        assert!(mci.cmds().iter().any(|c| c == "play bn_audio repeat"));

        // Seek while playing with looping preserves repeat!
        m.invoke_async("seek", &[Any::from(3.25)]).unwrap();
        let cmds = mci.cmds();
        assert!(cmds.iter().any(|c| c == "seek bn_audio to 3250"));
        assert_eq!(cmds.last().map(String::as_str), Some("play bn_audio repeat"));

        m.invoke_async("setVolume", &[Any::from(0.25)]).unwrap();
        assert!(mci.cmds().iter().any(|c| c == "setaudio bn_audio volume to 250"));

        m.invoke_async("pause", &[]).unwrap();
        m.invoke_async("stop", &[]).unwrap();
        m.invoke_async("unload", &[]).unwrap();
        let after = m.invoke_async("getStatus", &[]).unwrap();
        assert_eq!(after.get("isLoaded"), Some(&Any::from(false)));
        assert_eq!(after.get("isLooping"), Some(&Any::from(false)));
    }

    #[test]
    fn recording_round_trip_and_save_failure() {
        let mci = Arc::new(FakeMci::new());
        let module = AudioModule::with_backend(mci.clone());
        let m = audio_module(module);

        m.invoke_async("startRecording", &[]).unwrap();
        let rec = m.invoke_async("stopRecording", &[]).unwrap();
        let uri = rec.get("uri").and_then(|v| v.as_str()).unwrap();
        assert!(uri.starts_with("file:///"));
        assert!(uri.ends_with(".wav"));

        // Save failure propagates E_FAILED instead of silently returning a broken URI
        mci.fail_on("save bn_rec");
        m.invoke_async("startRecording", &[]).unwrap();
        assert_eq!(m.invoke_async("stopRecording", &[]).unwrap_err().code, "E_FAILED");
    }

    #[test]
    fn a_file_address_is_read_as_a_path_and_every_other_source_stays() {
        for (uri, source) in [
            ("file:///C:/Users/Ada%20Lovelace/track%20%231%25.wav", r"C:\Users\Ada Lovelace\track #1%.wav"),
            (r"C:\a#b.wav", r"C:\a#b.wav"),
            (r"\\nas\photos\a#b.wav", r"\\nas\photos\a#b.wav"),
            (" https://example.com/a#b.mp3 ", "https://example.com/a#b.mp3"),
        ] {
            assert_eq!(mci_source(uri).unwrap(), source);
        }
        for bad in ["", "file:///C:/a#b.wav", "file:///C:/a.wav ", "file://nas/a.wav", "C:\\a\"b"] {
            assert_eq!(mci_source(bad).unwrap_err().code, "E_ARGUMENT", "{bad}");
        }
    }
}
