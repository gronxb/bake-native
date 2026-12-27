//! `Linking` on a desktop: hands a link to the app that the system chose for it, and opens the system settings.

/// The file that Windows opens for `url`: the link itself, whole. A space and a double quote separate the arguments of
/// the app that opens it, and no URL has them, so they go as the escapes that the URL Standard gives them.
#[cfg(any(test, target_os = "windows"))]
fn windows_file(url: &str) -> Result<String, String> {
    if url.chars().any(char::is_control) {
        return Err("E_ARGUMENT: a link cannot have a control character".to_owned());
    }
    Ok(url.replace(' ', "%20").replace('"', "%22"))
}

/// Why Windows did not open `url`, from the `hInstApp` of the failed call.
#[cfg(any(test, target_os = "windows"))]
fn windows_error(code: isize, url: &str) -> String {
    match code {
        // ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, SE_ERR_ASSOCINCOMPLETE and SE_ERR_NOASSOC.
        2 | 3 | 27 | 31 => format!("E_UNAVAILABLE: no app opens {url}"),
        _ => format!("E_FAILED: Windows did not open {url} ({code})"),
    }
}

/// Runs on a thread of its own: the shell needs COM in a single-threaded apartment, and may handle window messages
/// while it works, which must not reach the host in the middle of a call from JavaScript. The caller waits for the
/// answer, as it does on macOS.
#[cfg(target_os = "windows")]
fn open_on_windows(url: &str) -> Result<(), String> {
    use windows::Win32::System::Com::{
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize,
    };
    use windows::Win32::UI::Shell::{SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW, ShellExecuteExW};
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{HSTRING, PCWSTR, w};

    let file = HSTRING::from(windows_file(url)?);
    let failed = |why: String| format!("E_FAILED: Windows did not open {url} ({why})");
    // `thread::spawn` would panic when the system has no thread left.
    let shell = std::thread::Builder::new()
        .name("bake-open-link".to_owned())
        .spawn(move || -> Result<Result<(), isize>, String> {
            let mut info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                // The thread ends after the call, so the call must not go on in the background.
                // A failure is our error, not a message box.
                fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
                lpVerb: w!("open"),
                lpFile: PCWSTR(file.as_ptr()),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };
            unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
                    .ok()
                    .map_err(|e| e.to_string())?;
                let opened = ShellExecuteExW(&mut info);
                CoUninitialize();
                Ok(opened.map_err(|_| info.hInstApp.0 as isize))
            }
        })
        .map_err(|e| failed(e.to_string()))?;
    let opened = shell.join().map_err(|_| failed("the shell stopped".to_owned()))?;
    opened.map_err(failed)?.map_err(|code| windows_error(code, url))
}

/// Whether the built-in `Linking` hands `url` to the system. It asks no app.
pub fn may_open(url: &str) -> Result<(), String> {
    // In the URL Standard a scheme has no case. The system gets the link as the app wrote it.
    let parts = url.split_once(':').map(|(scheme, rest)| (scheme.to_ascii_lowercase(), rest));
    let parts = parts.filter(|(scheme, _)| {
        scheme.starts_with(|c: char| c.is_ascii_lowercase())
            && scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    });
    match parts.as_ref().map(|(scheme, rest)| (scheme.as_str(), *rest)) {
        None => Err(format!("E_ARGUMENT: invalid URL: {url}")),
        Some(("mailto" | "tel", _)) => Ok(()),
        Some(("http" | "https", rest)) if rest.starts_with("//") => Ok(()),
        Some(("javascript" | "data" | "blob" | "about" | "file", _)) => {
            Err(format!("E_ARGUMENT: refused URL scheme: {url}"))
        }
        Some(_) => Err(format!("E_UNAVAILABLE: the built-in Linking opens http, https, mailto and tel links, not {url}")),
    }
}

pub fn open_url(url: &str) -> Result<(), String> {
    may_open(url)?;
    #[cfg(target_os = "windows")]
    {
        open_on_windows(url)
    }
    // One argument, and never an option: `may_open` lets only links with a scheme through.
    #[cfg(not(target_os = "windows"))]
    {
        let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        let status = std::process::Command::new(opener)
            .arg(url)
            .status()
            .map_err(|e| format!("E_FAILED: {url} did not open ({e})"))?;
        if status.success() { Ok(()) } else { Err(format!("E_UNAVAILABLE: no app opens {url}")) }
    }
}

/// System Settings at Privacy & Security or at Notifications. macOS has no page for one app.
#[cfg(any(test, target_os = "macos"))]
fn macos_settings(notifications: bool) -> &'static str {
    if notifications {
        "x-apple.systempreferences:com.apple.preference.notifications"
    } else {
        "x-apple.systempreferences:com.apple.preference.security"
    }
}

/// Only an app from a package (MSIX) has a page of its own.
#[cfg(any(test, target_os = "windows"))]
fn windows_settings(notifications: bool, packaged: bool) -> &'static str {
    match (notifications, packaged) {
        (true, _) => "ms-settings:notifications",
        (false, true) => "ms-settings:appsfeatures-app",
        (false, false) => "ms-settings:privacy",
    }
}

/// Whether the process belongs to a package.
#[cfg(target_os = "windows")]
fn is_packaged() -> bool {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentPackageFamilyName(length: *mut u32, name: *mut u16) -> i32;
    }
    const APPMODEL_ERROR_NO_PACKAGE: i32 = 15700;
    let mut length = 0u32;
    unsafe { GetCurrentPackageFamilyName(&mut length, std::ptr::null_mut()) != APPMODEL_ERROR_NO_PACKAGE }
}

/// `Linking.openSettings` and `Linking.openNotificationSettings`, with the pages that the registry module opens.
pub fn open_settings(notifications: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        open_on_windows(windows_settings(notifications, is_packaged()))
    }
    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("open")
            .arg(macos_settings(notifications))
            .status()
            .map_err(|e| format!("E_FAILED: System Settings did not open ({e})"))?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("E_FAILED: System Settings did not open ({status})"))
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = notifications;
        Err("E_UNAVAILABLE: this system has no settings page to open".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // These tests read what the system would get. They open nothing.

    #[test]
    fn windows_gets_the_whole_link() {
        for link in [
            "https://example.com/",
            "https://example.com/list?page=2&sort=name&dir=up",
            "https://example.com/a|b",
            "https://example.com/a^b",
            "https://example.com/%PATH%",
            "https://example.com/100%25?q=%26",
            "https://example.com/it's",
            "https://example.com/(a)!b;c,d",
            "https://example.com/page?q=1#part&more",
            "https://example.com/한국어?q=😀",
            "mailto:hi@example.com?subject=a&body=b",
            "tel:+15550100",
        ] {
            assert_eq!(windows_file(link).as_deref(), Ok(link));
        }
    }

    /// The URL Standard writes both as escapes in a query, so the link means the same.
    #[test]
    fn a_space_and_a_double_quote_reach_windows_as_escapes() {
        for (link, file) in [
            ("https://example.com/?q=two words&n=1", "https://example.com/?q=two%20words&n=1"),
            (r#"https://example.com/?q="exact"&n=1"#, "https://example.com/?q=%22exact%22&n=1"),
            (r#"mailto:hi@example.com?subject=a "b" c"#, "mailto:hi@example.com?subject=a%20%22b%22%20c"),
        ] {
            assert_eq!(windows_file(link).as_deref(), Ok(file));
        }
    }

    #[test]
    fn windows_gets_no_link_with_a_control_character() {
        for link in [
            "https://example.com/\0",
            "https://example.com/a\nb",
            "https://example.com/a\r\nb",
            "https://example.com/a\tb",
            "https://example.com/\u{1b}",
            "https://example.com/\u{7f}",
        ] {
            let err = windows_file(link).expect_err(&format!("{link:?}"));
            assert!(err.starts_with("E_ARGUMENT: "), "{err}");
        }
    }

    #[test]
    fn only_links_for_a_browser_a_mail_app_and_a_phone_open() {
        for (link, code) in [
            ("", "E_ARGUMENT: "),
            ("example.com", "E_ARGUMENT: "),
            ("-a", "E_ARGUMENT: "),
            (" https://example.com", "E_ARGUMENT: "),
            ("1a:b", "E_ARGUMENT: "),
            ("file:///tmp/a", "E_ARGUMENT: "),
            ("FILE:///tmp/a", "E_ARGUMENT: "),
            ("javascript:void(0)", "E_ARGUMENT: "),
            ("data:text/plain,a", "E_ARGUMENT: "),
            ("blob:a", "E_ARGUMENT: "),
            ("about:blank", "E_ARGUMENT: "),
            ("shop://cart/7", "E_UNAVAILABLE: "),
            ("ms-settings:privacy", "E_UNAVAILABLE: "),
        ] {
            let err = may_open(link).expect_err(link);
            assert!(err.starts_with(code), "{link}: {err}");
        }
    }

    /// In the URL Standard a scheme has no case.
    #[test]
    fn the_case_of_a_scheme_does_not_matter() {
        for link in ["HTTPS://example.com", "Http://example.com/A?b=C", "MailTo:hi@example.com", "TEL:+15550100"] {
            assert_eq!(may_open(link), Ok(()));
        }
    }

    #[test]
    fn a_link_that_windows_did_not_open_is_an_error() {
        for code in [2, 3, 27, 31] {
            assert_eq!(windows_error(code, "tel:1"), "E_UNAVAILABLE: no app opens tel:1");
        }
        for code in [0, 5, 8, 32] {
            let err = windows_error(code, "tel:1");
            assert!(err.starts_with("E_FAILED: "), "{err}");
        }
    }

    #[test]
    fn each_settings_call_has_the_page_of_the_registry_module() {
        assert_eq!(macos_settings(false), "x-apple.systempreferences:com.apple.preference.security");
        assert_eq!(macos_settings(true), "x-apple.systempreferences:com.apple.preference.notifications");
        assert_eq!(windows_settings(false, false), "ms-settings:privacy");
        assert_eq!(windows_settings(false, true), "ms-settings:appsfeatures-app");
        for packaged in [false, true] {
            assert_eq!(windows_settings(true, packaged), "ms-settings:notifications");
        }
    }
}
