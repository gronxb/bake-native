// Linking on Windows: ShellExecuteW, URL protocol registry lookup and initial launch URL.
// Spec: Linking.native.ts next to this file. Copied into the app by `bake add linking`
// (registry/modules/linking); the app owns it.

use crate::linking_spec::*;
use bake_runtime::modules::ModuleError;

/// `native.Linking`: the async members run on a worker thread (the generated glue), so
/// ShellExecuteW, which may start an app and block on it, is off the JS thread.
#[derive(Default)]
pub struct LinkingModule;

impl LinkingSpec for LinkingModule {
    fn open_url(&self, url: String) -> Result<(), ModuleError> {
        validate_url(&url)?;
        open_url_win32(&url)
    }

    fn can_open_url(&self, url: String) -> Result<bool, ModuleError> {
        Ok(validate_url(&url).is_ok_and(|s| scheme_handled(&s)))
    }

    fn get_initial_url(&self) -> Result<Option<String>, ModuleError> {
        Ok(initial_url())
    }

    fn get_initial_url_sync(&self) -> Result<Option<String>, ModuleError> {
        Ok(initial_url())
    }

    fn open_settings(&self) -> Result<(), ModuleError> {
        open_url_win32(settings_url(packaged(), false))
    }

    fn open_notification_settings(&self) -> Result<(), ModuleError> {
        open_url_win32(settings_url(packaged(), true))
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

const BLOCKED_SCHEMES: &[&str] = &["javascript", "data", "blob", "about", "file"];

fn scheme_of(url: &str) -> Option<String> {
    if url.bytes().any(|b| b <= 0x20 || b == 0x7f) {
        return None;
    }
    let idx = url.find(':')?;
    let s = &url[..idx];
    // Reject Windows drive-letter paths (e.g. "C:\Windows\..." or "C:/...").
    if s.len() == 1 && matches!(url.as_bytes().get(idx + 1), Some(b'\\' | b'/')) {
        return None;
    }
    let mut bytes = s.bytes();
    let first = bytes.next()?;
    if !first.is_ascii_alphabetic() {
        return None;
    }
    if !bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.')) {
        return None;
    }
    Some(s.to_ascii_lowercase())
}

fn validate_url(url: &str) -> Result<String, ModuleError> {
    let Some(scheme) = scheme_of(url) else {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("\"{url}\" is not an absolute URL (it needs a scheme, e.g. https:, mailto:, tel:)"),
        ));
    };
    if BLOCKED_SCHEMES.contains(&scheme.as_str()) {
        return Err(ModuleError::new("E_ARGUMENT", format!("{scheme}: URLs cannot be opened")));
    }
    Ok(scheme)
}

fn shell_execute_error(rc: isize, url: &str) -> ModuleError {
    // ERROR_FILE_NOT_FOUND (2), ERROR_PATH_NOT_FOUND (3), SE_ERR_ASSOCINCOMPLETE (27), SE_ERR_NOASSOC (31)
    match rc {
        2 | 3 | 27 | 31 => ModuleError::new("E_UNAVAILABLE", format!("no app opens {url} (ShellExecuteW {rc})")),
        _ => ModuleError::new("E_FAILED", format!("ShellExecuteW failed ({rc})")),
    }
}

fn initial_url() -> Option<String> {
    std::env::var("BAKE_INITIAL_URL").ok().filter(|v| !v.is_empty())
}

fn open_url_win32(url: &str) -> Result<(), ModuleError> {
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *mut core::ffi::c_void,
            op: *const u16,
            file: *const u16,
            params: *const u16,
            dir: *const u16,
            show: i32,
        ) -> isize;
    }
    const SW_SHOWNORMAL: i32 = 1;
    let op = wide("open");
    let file = wide(url);
    let rc = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if rc <= 32 {
        return Err(shell_execute_error(rc, url));
    }
    Ok(())
}

fn scheme_handled(scheme: &str) -> bool {
    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegOpenKeyExW(
            hkey: isize,
            subkey: *const u16,
            options: u32,
            sam: u32,
            out: *mut isize,
        ) -> i32;
        fn RegCloseKey(hkey: isize) -> i32;
    }
    const HKEY_CLASSES_ROOT: isize = 0x80000000u32 as i32 as isize;
    const KEY_READ: u32 = 0x20019;
    let key = wide(scheme);
    let mut handle: isize = 0;
    let rc = unsafe { RegOpenKeyExW(HKEY_CLASSES_ROOT, key.as_ptr(), 0, KEY_READ, &mut handle) };
    if rc == 0 {
        unsafe { RegCloseKey(handle) };
        true
    } else {
        false
    }
}

/// The Settings page openSettings (or openNotificationSettings) opens.
fn settings_url(packaged: bool, notifications: bool) -> &'static str {
    match (notifications, packaged) {
        (true, _) => "ms-settings:notifications",
        (false, true) => "ms-settings:appsfeatures-app",
        (false, false) => "ms-settings:privacy",
    }
}

/// Whether the process has package identity (GetCurrentPackageFamilyName answers
/// APPMODEL_ERROR_NO_PACKAGE without it).
fn packaged() -> bool {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentPackageFamilyName(len: *mut u32, name: *mut u16) -> i32;
    }
    const APPMODEL_ERROR_NO_PACKAGE: i32 = 15700;
    let mut len = 0u32;
    unsafe { GetCurrentPackageFamilyName(&mut len, std::ptr::null_mut()) != APPMODEL_ERROR_NO_PACKAGE }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;

    #[test]
    fn settings_pages() {
        assert_eq!(settings_url(true, false), "ms-settings:appsfeatures-app");
        assert_eq!(settings_url(false, false), "ms-settings:privacy");
        assert_eq!(settings_url(true, true), "ms-settings:notifications");
        assert_eq!(settings_url(false, true), "ms-settings:notifications");
    }

    #[test]
    fn url_validation_refuses_blocked_and_relative_urls() {
        for valid in ["https://bake-native.com", "HTTPS://example.com", "mailto:hi@example.com", "tel:+1555", "my-app+1.0://open"] {
            assert!(validate_url(valid).is_ok(), "{valid}");
        }
        assert_eq!(validate_url("HTTPS://example.com").unwrap(), "https");

        for bad in [
            "javascript:alert(1)",
            "JavaScript:void(0)",
            "data:text/plain,x",
            "DATA:text/html,<script>",
            "blob:https://example.com/1",
            "about:blank",
            "file:///a.txt",
            "FILE:///a.txt",
            "ABOUT:srcdoc",
            "/relative/path",
            "C:\\Windows\\System32\\cmd.exe",
            "example.com",
            "",
            " https://example.com",
            "123:bad-scheme",
            "-bad:scheme",
        ] {
            let err = validate_url(bad).unwrap_err();
            assert_eq!(err.code, "E_ARGUMENT", "{bad:?}");
        }
    }

    #[test]
    fn open_url_and_can_open_url_fail_closed_before_win32() {
        let m = LinkingModule;
        for bad in ["javascript:alert(1)", "DATA:text/plain,x", "blob:x", "about:blank", "file:///a.txt", "/relative", ""] {
            assert_eq!(m.open_url(bad.into()).unwrap_err().code, "E_ARGUMENT", "{bad:?}");
            assert_eq!(m.can_open_url(bad.into()).unwrap(), false, "{bad:?}");
        }
    }

    #[test]
    fn shell_execute_error_codes_match_contract() {
        for unavailable in [2, 3, 27, 31] {
            assert_eq!(shell_execute_error(unavailable, "foo://x").code, "E_UNAVAILABLE");
        }
        for failed in [0, 5, 8, 32] {
            assert_eq!(shell_execute_error(failed, "foo://x").code, "E_FAILED");
        }
    }

    #[test]
    fn spec_invoke_rejects_bad_arguments_and_unknown_members() {
        let m = linking_module(LinkingModule);
        assert_eq!(m.invoke_async("openURL", &[Any::from("javascript:alert(1)")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("openURL", &[Any::from("/relative")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("canOpenURL", &[Any::from("javascript:alert(1)")]).unwrap().as_bool(), Some(false));
        assert_eq!(m.invoke_async("openURL", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("openURL", &[Any::from(123)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("canOpenURL", &[Any::from(123)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("getInitialURL", &[Any::from("extra")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("getInitialURLSync", &[Any::from("extra")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("openURL", &[Any::from("https://bake-native.com")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("getInitialURLSync", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("noSuchMember", &[]).unwrap_err().code, "E_ARGUMENT");
    }

    /// `cargo test` runs unpackaged.
    #[test]
    fn a_test_process_is_unpackaged() {
        assert!(!packaged());
    }
}
