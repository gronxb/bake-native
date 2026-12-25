// Clipboard on Windows: CF_UNICODETEXT through the Win32 clipboard. Spec: Clipboard.native.ts next
// to this file. Copied into the app by `bake add clipboard` (registry/modules/clipboard); the app
// owns it. The next bake build makes it a module of the generated crate (.bake/native/windows).
//
// Each call runs on a worker thread (async in the spec): OpenClipboard can wait for another process holding the
// clipboard, which must not stall the JS thread.

use crate::clipboard_spec::*;
use bake_runtime::modules::ModuleError;

trait Backend: Send + Sync {
    fn write_text(&self, text: &str) -> Result<(), String>;
    fn read_text(&self) -> Result<Option<String>, String>;
}

struct Win32Backend;

impl Backend for Win32Backend {
    fn write_text(&self, text: &str) -> Result<(), String> {
        win32::write_text(text)
    }

    fn read_text(&self) -> Result<Option<String>, String> {
        win32::read_text()
    }
}

/// `native.Clipboard.writeText(text)`, `.readText()`: async in the spec, so the generated glue calls
/// them on a worker thread.
pub struct ClipboardModule {
    backend: Box<dyn Backend>,
}

impl Default for ClipboardModule {
    fn default() -> Self {
        Self { backend: Box::new(Win32Backend) }
    }
}

#[cfg(test)]
impl ClipboardModule {
    fn with_backend(backend: impl Backend + 'static) -> Self {
        Self { backend: Box::new(backend) }
    }
}

impl ClipboardSpec for ClipboardModule {
    fn write_text(&self, text: String) -> Result<(), ModuleError> {
        self.backend.write_text(&text).map_err(|e| ModuleError::new("E_FAILED", e))
    }

    fn read_text(&self) -> Result<Option<String>, ModuleError> {
        self.backend.read_text().map_err(|e| ModuleError::new("E_FAILED", e))
    }
}

fn encode_utf16_nul(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn decode_utf16_nul(wide: &[u16]) -> String {
    let end = wide.iter().position(|&c| c == 0).unwrap_or(wide.len());
    String::from_utf16_lossy(&wide[..end])
}

mod win32 {
    use std::{ffi::c_void, ptr::null_mut};

    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn CreateWindowExW(
            ex_style: u32, class: *const u16, name: *const u16, style: u32,
            x: i32, y: i32, width: i32, height: i32, parent: *mut c_void,
            menu: *mut c_void, instance: *mut c_void, param: *mut c_void,
        ) -> *mut c_void;
        fn DestroyWindow(hwnd: *mut c_void) -> i32;
        fn OpenClipboard(owner: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, data: *mut c_void) -> *mut c_void;
        fn GetClipboardData(format: u32) -> *mut c_void;
        fn IsClipboardFormatAvailable(format: u32) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
        fn GlobalFree(mem: *mut c_void) -> *mut c_void;
        fn GlobalLock(mem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(mem: *mut c_void) -> i32;
        fn GetLastError() -> u32;
    }

    // Writes need an owner HWND. Using a private, hidden window also works in background
    // apps, and keeps the worker independent of the lifetime of any BakeNative view.
    struct Owner(*mut c_void);

    impl Owner {
        fn new() -> Result<Self, String> {
            const STATIC: &[u16] = &[83, 84, 65, 84, 73, 67, 0];
            let hwnd = unsafe {
                CreateWindowExW(0, STATIC.as_ptr(), std::ptr::null(), 0, 0, 0, 0, 0,
                    null_mut(), null_mut(), null_mut(), null_mut())
            };
            if hwnd.is_null() {
                return Err(format!("CreateWindowExW: error {}", unsafe { GetLastError() }));
            }
            Ok(Self(hwnd))
        }
    }

    impl Drop for Owner {
        fn drop(&mut self) {
            unsafe { DestroyWindow(self.0) };
        }
    }

    /// The clipboard, open until dropped. Another process may hold it for a moment: retried.
    struct Open;

    impl Open {
        fn new(owner: *mut c_void) -> Result<Self, String> {
            for _ in 0..10 {
                if unsafe { OpenClipboard(owner) } != 0 {
                    return Ok(Open);
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            Err(format!("another app holds the clipboard (OpenClipboard: error {})", unsafe { GetLastError() }))
        }
    }

    impl Drop for Open {
        fn drop(&mut self) {
            unsafe { CloseClipboard() };
        }
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        let wide = super::encode_utf16_nul(text);
        let owner = Owner::new()?;
        let _open = Open::new(owner.0)?;
        unsafe {
            let mem = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2);
            if mem.is_null() {
                return Err("out of memory".into());
            }
            let dst = GlobalLock(mem) as *mut u16;
            if dst.is_null() {
                let err = GetLastError();
                GlobalFree(mem);
                return Err(format!("GlobalLock: error {err}"));
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), dst, wide.len());
            GlobalUnlock(mem);
            if EmptyClipboard() == 0 {
                let err = GetLastError();
                GlobalFree(mem);
                return Err(format!("EmptyClipboard: error {err}"));
            }
            // The clipboard owns the memory once SetClipboardData succeeds.
            if SetClipboardData(CF_UNICODETEXT, mem).is_null() {
                let err = GetLastError();
                GlobalFree(mem);
                return Err(format!("SetClipboardData: error {err}"));
            }
        }
        Ok(())
    }

    pub fn read_text() -> Result<Option<String>, String> {
        if unsafe { IsClipboardFormatAvailable(CF_UNICODETEXT) } == 0 {
            return Ok(None);
        }
        let _open = Open::new(null_mut())?;
        unsafe {
            let mem = GetClipboardData(CF_UNICODETEXT);
            if mem.is_null() {
                return Ok(None);
            }
            let src = GlobalLock(mem) as *const u16;
            if src.is_null() {
                return Err(format!("GlobalLock: error {}", GetLastError()));
            }
            let mut len = 0;
            while *src.add(len) != 0 {
                len += 1;
            }
            let text = super::decode_utf16_nul(std::slice::from_raw_parts(src, len + 1));
            GlobalUnlock(mem);
            Ok(Some(text))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_runtime::modules::Any;
    use std::sync::Mutex;

    struct MemoryClipboard {
        value: Mutex<Option<String>>,
        write_err: Option<String>,
        read_err: Option<String>,
    }

    impl MemoryClipboard {
        fn new() -> Self {
            Self { value: Mutex::new(None), write_err: None, read_err: None }
        }
    }

    impl Backend for MemoryClipboard {
        fn write_text(&self, text: &str) -> Result<(), String> {
            if let Some(err) = &self.write_err {
                return Err(err.clone());
            }
            *self.value.lock().unwrap() = Some(text.to_owned());
            Ok(())
        }

        fn read_text(&self) -> Result<Option<String>, String> {
            if let Some(err) = &self.read_err {
                return Err(err.clone());
            }
            Ok(self.value.lock().unwrap().clone())
        }
    }

    #[test]
    fn round_trips_via_spec_and_handles_empty() {
        let m = clipboard_module(ClipboardModule::with_backend(MemoryClipboard::new()));
        assert_eq!(m.invoke_async("readText", &[]).unwrap(), Any::Null);
        m.invoke_async("writeText", &[serde_json::json!("hello 🐙")]).unwrap();
        assert_eq!(m.invoke_async("readText", &[]).unwrap(), serde_json::json!("hello 🐙"));
        m.invoke_async("writeText", &[serde_json::json!("")]).unwrap();
        assert_eq!(m.invoke_async("readText", &[]).unwrap(), serde_json::json!(""));
    }

    #[test]
    fn maps_backend_errors_to_e_failed() {
        let m = clipboard_module(ClipboardModule::with_backend(MemoryClipboard {
            value: Mutex::new(None),
            write_err: Some("locked by another app".into()),
            read_err: Some("GlobalLock failed".into()),
        }));
        assert_eq!(m.invoke_async("writeText", &[serde_json::json!("x")]).unwrap_err().code, "E_FAILED");
        assert_eq!(m.invoke_async("readText", &[]).unwrap_err().code, "E_FAILED");
    }

    #[test]
    fn bad_arguments_fail_closed() {
        let m = clipboard_module(ClipboardModule::with_backend(MemoryClipboard::new()));
        assert_eq!(m.invoke_async("writeText", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("writeText", &[serde_json::json!(42)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("readText", &[serde_json::json!("extra")]).unwrap_err().code, "E_ARGUMENT");
    }

    #[test]
    fn utf16_encoding_and_decoding_handles_unicode_and_nul() {
        let link = "example://connect?name=My%20PC%20🐙";
        let wide = encode_utf16_nul(link);
        assert_eq!(wide.last(), Some(&0));
        assert_eq!(decode_utf16_nul(&wide), link);
        assert_eq!(decode_utf16_nul(&[0]), "");
        assert_eq!(decode_utf16_nul(&encode_utf16_nul("a\0b")), "a");
    }

    #[test]
    #[ignore = "run on an isolated Windows desktop because it replaces the system clipboard"]
    fn clipboard_text_remains_after_writer_window_closes() {
        let module = ClipboardModule::default();
        let link = "example://connect?name=My%20PC%20🐙";
        module.write_text(link.into()).unwrap();
        // The temporary writer HWND and the clipboard lock have both been released.
        assert_eq!(module.read_text().unwrap().as_deref(), Some(link));
    }
}
