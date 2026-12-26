//! Cross-platform desktop OS integrations (macOS + Windows) for `bake-host-gpui`:
//! Clipboard, Linking, Share, Dialogs, and OS metadata.

#[cfg(not(target_os = "windows"))]
use std::io::Write;
use std::process::Command;
#[cfg(not(target_os = "windows"))]
use std::process::Stdio;

use bake_jsi::JsiValue;

pub fn platform_os_name() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "linux"
    }
}

fn first_string_arg(args: &[JsiValue]) -> String {
    args.first().map(JsiValue::to_lossy_string).unwrap_or_default()
}

#[cfg(target_os = "macos")]
fn os_clipboard_write(text: &str) -> Result<(), String> {
    let mut child = Command::new("pbcopy")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("pbcopy spawn failed: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("pbcopy write failed: {e}"))?;
    }
    let status = child
        .wait()
        .map_err(|e| format!("pbcopy wait failed: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("pbcopy exited with {status}"))
    }
}

#[cfg(target_os = "macos")]
fn os_clipboard_read() -> Result<String, String> {
    let out = Command::new("pbpaste")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|e| format!("pbpaste failed: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(format!("pbpaste exited with {}", out.status))
    }
}

#[cfg(target_os = "windows")]
mod win_clipboard {
    use std::ffi::c_void;

    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn OpenClipboard(hwnd_new_owner: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn GetClipboardData(format: u32) -> *mut c_void;
        fn SetClipboardData(format: u32, mem: *mut c_void) -> *mut c_void;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
        fn GlobalLock(mem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(mem: *mut c_void) -> i32;
        fn GlobalFree(mem: *mut c_void) -> *mut c_void;
    }

    pub fn write(text: &str) -> Result<(), String> {
        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let byte_len = wide.len() * std::mem::size_of::<u16>();
        unsafe {
            if OpenClipboard(std::ptr::null_mut()) == 0 {
                return Err("OpenClipboard failed".into());
            }
            let _ = EmptyClipboard();
            let hmem = GlobalAlloc(GMEM_MOVEABLE, byte_len);
            if hmem.is_null() {
                let _ = CloseClipboard();
                return Err("GlobalAlloc failed".into());
            }
            let ptr = GlobalLock(hmem) as *mut u16;
            if ptr.is_null() {
                let _ = GlobalFree(hmem);
                let _ = CloseClipboard();
                return Err("GlobalLock failed".into());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
            let _ = GlobalUnlock(hmem);
            if SetClipboardData(CF_UNICODETEXT, hmem).is_null() {
                let _ = GlobalFree(hmem);
                let _ = CloseClipboard();
                return Err("SetClipboardData failed".into());
            }
            let _ = CloseClipboard();
            Ok(())
        }
    }

    pub fn read() -> Result<String, String> {
        unsafe {
            if OpenClipboard(std::ptr::null_mut()) == 0 {
                return Err("OpenClipboard failed".into());
            }
            let handle = GetClipboardData(CF_UNICODETEXT);
            if handle.is_null() {
                let _ = CloseClipboard();
                return Ok(String::new());
            }
            let ptr = GlobalLock(handle) as *const u16;
            if ptr.is_null() {
                let _ = CloseClipboard();
                return Err("GlobalLock failed".into());
            }
            let mut len = 0usize;
            while *ptr.add(len) != 0 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(ptr, len);
            let out = String::from_utf16_lossy(slice);
            let _ = GlobalUnlock(handle);
            let _ = CloseClipboard();
            Ok(out)
        }
    }
}

#[cfg(target_os = "windows")]
fn os_clipboard_write(text: &str) -> Result<(), String> {
    win_clipboard::write(text)
}

#[cfg(target_os = "windows")]
fn os_clipboard_read() -> Result<String, String> {
    win_clipboard::read()
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn os_clipboard_write(text: &str) -> Result<(), String> {
    let mut child = Command::new("xclip")
        .args(["-selection", "clipboard"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("xclip spawn failed: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("xclip write failed: {e}"))?;
    }
    let status = child.wait().map_err(|e| format!("xclip wait failed: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("xclip exited with {status}"))
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn os_clipboard_read() -> Result<String, String> {
    let out = Command::new("xclip")
        .args(["-selection", "clipboard", "-o"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|e| format!("xclip failed: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(format!("xclip exited with {}", out.status))
    }
}

/// The clipboard that an app reads and writes: the computer's, or one of its own, so that a test leaves the
/// computer's alone. It keeps the last text for when the computer's cannot be read.
#[derive(Default)]
pub struct Clipboard {
    text: String,
    in_memory: bool,
}

impl Clipboard {
    pub fn in_memory() -> Self {
        Self { in_memory: true, ..Self::default() }
    }

    pub fn write(&mut self, text: String) {
        if !self.in_memory {
            let _ = os_clipboard_write(&text);
        }
        self.text = text;
    }

    pub fn read(&mut self) -> String {
        if !self.in_memory {
            if let Ok(text) = os_clipboard_read() {
                self.text = text;
            }
        }
        self.text.clone()
    }
}

pub fn open_url(url: &str) -> Result<(), String> {
    if !(url.starts_with("http://")
        || url.starts_with("https://")
        || url.starts_with("mailto:")
        || url.starts_with("tel:"))
    {
        return Err(format!("unsupported URL scheme: {url}"));
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .status()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Command::new("xdg-open")
            .arg(url)
            .status()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// `Share.share(data)` (registry/modules/share/Share.native.ts): the content is its `text` and
/// `url`; a title alone is a mail subject, not content, so nothing to share rejects with
/// E_ARGUMENT, as on the other platforms and in the module's own `share.rs`.
fn share(data: Option<&JsiValue>) -> Result<JsiValue, String> {
    let has_content = ["text", "url"].iter().any(|key| {
        data.and_then(|d| d.get(key))
            .and_then(JsiValue::as_str)
            .is_some_and(|s| !s.is_empty())
    });
    if !has_content {
        return Err("E_ARGUMENT: Share.share: nothing to share (give text or url)".to_owned());
    }
    Ok(JsiValue::Object(vec![(
        "action".to_owned(),
        JsiValue::String("shared".to_owned()),
    )]))
}

/// How long `Platform.delay(ms)` waits, as the iOS and Android hosts read it: `ms` when it is a
/// finite number, never less than zero, else no wait.
pub fn platform_delay(args: &[JsiValue]) -> std::time::Duration {
    let ms = args
        .first()
        .and_then(JsiValue::as_f64)
        .filter(|ms| ms.is_finite())
        .unwrap_or(0.0)
        .max(0.0);
    std::time::Duration::from_secs_f64(ms / 1000.0)
}

/// What `Platform.delay` resolves with: the milliseconds it waited, to two decimals.
pub fn platform_delay_elapsed(elapsed: std::time::Duration) -> JsiValue {
    JsiValue::Number((elapsed.as_secs_f64() * 1000.0 * 100.0).round() / 100.0)
}

/// Handle built-in native module calls (`Platform`, `Linking`, `Clipboard`, `Share`, `BakeDialogs`, `Storage`)
/// directly on desktop hosts (macOS & Windows) using typed `JsiValue` (zero JSON).
pub fn invoke_builtin_module(
    module: &str,
    method: &str,
    args: &[JsiValue],
    storage: &mut std::collections::HashMap<String, JsiValue>,
    clipboard: &mut Clipboard,
) -> Result<JsiValue, String> {
    match (module, method) {
        ("Platform", "info") => Ok(JsiValue::Object(vec![
            ("os".to_owned(), JsiValue::String(platform_os_name().to_owned())),
            ("version".to_owned(), JsiValue::String("2.0".to_owned())),
            ("hostProtocol".to_owned(), JsiValue::Number(5.0)),
            ("backend".to_owned(), JsiValue::String("gpui".to_owned())),
        ])),
        ("Platform", "getOS") => Ok(JsiValue::String(platform_os_name().to_owned())),
        ("Clipboard", "writeText") | ("Clipboard", "setString") => {
            clipboard.write(first_string_arg(args));
            Ok(JsiValue::Null)
        }
        ("Clipboard", "readText") | ("Clipboard", "getString") => {
            Ok(JsiValue::String(clipboard.read()))
        }
        ("Linking", "canOpenURL") => {
            let url = first_string_arg(args);
            let ok = url.starts_with("http://")
                || url.starts_with("https://")
                || url.starts_with("mailto:")
                || url.starts_with("tel:");
            Ok(JsiValue::Bool(ok))
        }
        ("Linking", "getInitialURL") | ("Linking", "getInitialURLSync") => Ok(JsiValue::Null),
        ("Linking", "openURL") => {
            let url = first_string_arg(args);
            open_url(&url)?;
            Ok(JsiValue::Null)
        }
        ("Share", "share") => share(args.first()),
        ("BakeDialogs", "alert" | "confirm" | "prompt" | "showAlert") => {
            Err(crate::dialogs::ERR_NO_WINDOW.to_owned())
        }
        ("Storage", "set") | ("Storage", "setItem") => {
            if args.len() >= 2 {
                let key = args[0].to_lossy_string();
                storage.insert(key, args[1].clone());
            } else if let Some(first) = args.first() {
                storage.insert("last".to_owned(), first.clone());
            }
            Ok(JsiValue::Null)
        }
        ("Storage", "get") | ("Storage", "getItem") => {
            let key = first_string_arg(args);
            Ok(storage
                .get(&key)
                .or_else(|| storage.get("last"))
                .cloned()
                .unwrap_or(JsiValue::Null))
        }
        ("Storage", "keys") => {
            let keys: Vec<JsiValue> = storage
                .keys()
                .map(|k| JsiValue::String(k.clone()))
                .collect();
            Ok(JsiValue::Array(keys))
        }
        _ => Err(format!("unknown desktop module call: {module}.{method}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn content(pairs: &[(&str, &str)]) -> JsiValue {
        JsiValue::Object(
            pairs
                .iter()
                .map(|(k, v)| ((*k).to_owned(), JsiValue::String((*v).to_owned())))
                .collect(),
        )
    }

    fn call_share(args: &[JsiValue]) -> Result<JsiValue, String> {
        invoke_builtin_module("Share", "share", args, &mut Default::default(), &mut Clipboard::in_memory())
    }

    /// The only test that touches the computer's clipboard: CI asks for it, nobody's own computer does by itself.
    #[test]
    fn the_computers_clipboard_keeps_a_text() {
        if std::env::var("BAKE_CHECK_DESKTOP_TESTS").as_deref() != Ok("1") {
            return println!("not run: it writes to this computer's clipboard (BAKE_CHECK_DESKTOP_TESTS=1 runs it)");
        }
        Clipboard::default().write("é 한 \u{1F600}".to_owned());
        // Another value has no text of its own to fall back to.
        assert_eq!(Clipboard::default().read(), "é 한 \u{1F600}");
    }

    #[test]
    fn share_with_nothing_to_share_rejects_with_e_argument() {
        for args in [
            vec![],
            vec![JsiValue::Undefined],
            vec![content(&[])],
            vec![content(&[("title", "Subject"), ("text", ""), ("url", "")])],
        ] {
            let err = call_share(&args).expect_err("rejected");
            assert!(err.starts_with("E_ARGUMENT: "), "{err}");
        }
    }

    #[test]
    fn platform_delay_waits_the_milliseconds_given_and_never_less_than_none() {
        use std::time::Duration;
        assert_eq!(platform_delay(&[JsiValue::Number(20.0)]), Duration::from_millis(20));
        assert_eq!(platform_delay(&[JsiValue::Number(1.5)]), Duration::from_micros(1500));
        for args in [
            vec![],
            vec![JsiValue::Number(-5.0)],
            vec![JsiValue::Number(f64::NAN)],
            vec![JsiValue::Number(f64::INFINITY)],
            vec![JsiValue::String("20".to_owned())],
        ] {
            assert_eq!(platform_delay(&args), Duration::ZERO, "{args:?}");
        }
        assert_eq!(
            platform_delay_elapsed(Duration::from_micros(20_123_456)).as_f64(),
            Some(20123.46)
        );
    }

    #[test]
    fn share_with_text_or_url_resolves_shared() {
        for args in [content(&[("text", "hi")]), content(&[("url", "https://a.b/")])] {
            let out = call_share(&[args]).expect("shared");
            assert_eq!(out.get("action").and_then(JsiValue::as_str), Some("shared"));
        }
    }
}
