//! `Linking.openURL`: hands a link to the app that the system chose for it.

/// The file that Windows opens for `url`: the link itself, whole. A space and a double quote separate the arguments of
/// the app that opens it, and no URL has them, so they go as the escapes that the URL Standard gives them.
#[cfg(any(test, target_os = "windows"))]
fn windows_file(url: &str) -> Result<String, String> {
    if url.chars().any(char::is_control) {
        return Err("E_ARGUMENT: a link cannot have a control character".to_owned());
    }
    Ok(url.replace(' ', "%20").replace('"', "%22"))
}

/// Why Windows did not open `url`, from the `hInstApp` of the call (above 32: it did).
#[cfg(any(test, target_os = "windows"))]
fn windows_result(code: isize, url: &str) -> Result<(), String> {
    match code {
        33.. => Ok(()),
        // ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, SE_ERR_ASSOCINCOMPLETE and SE_ERR_NOASSOC.
        2 | 3 | 27 | 31 => Err(format!("E_UNAVAILABLE: no app opens {url}")),
        _ => Err(format!("E_FAILED: Windows did not open {url} ({code})")),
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
    let code = std::thread::spawn(move || {
        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            // The thread ends after the call, so the call must be complete when it returns.
            // A failure is our error, not a message box.
            fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
            lpVerb: w!("open"),
            lpFile: PCWSTR(file.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        unsafe {
            let com = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
            // The code in `hInstApp` tells more than the result.
            let _ = ShellExecuteExW(&mut info);
            if com.is_ok() {
                CoUninitialize();
            }
        }
        info.hInstApp.0 as isize
    })
    .join()
    .map_err(|_| format!("E_FAILED: Windows did not open {url}"))?;
    windows_result(code, url)
}

pub fn open_url(url: &str) -> Result<(), String> {
    if !(url.starts_with("http://")
        || url.starts_with("https://")
        || url.starts_with("mailto:")
        || url.starts_with("tel:"))
    {
        return Err(format!("unsupported URL scheme: {url}"));
    }
    #[cfg(target_os = "windows")]
    {
        open_on_windows(url)
    }
    // One argument, and never an option: it starts with one of the schemes above.
    #[cfg(not(target_os = "windows"))]
    {
        let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        std::process::Command::new(opener)
            .arg(url)
            .status()
            .map_err(|e| e.to_string())?;
        Ok(())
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
        for link in ["", "example.com", "-a", "file:///tmp/a", "javascript:void(0)", " https://example.com"] {
            let err = open_url(link).expect_err(link);
            assert!(err.starts_with("unsupported URL scheme: "), "{err}");
        }
    }

    #[test]
    fn a_link_that_windows_did_not_open_is_an_error() {
        for code in [33, 42] {
            assert_eq!(windows_result(code, "tel:1"), Ok(()));
        }
        for code in [2, 3, 27, 31] {
            assert_eq!(windows_result(code, "tel:1"), Err("E_UNAVAILABLE: no app opens tel:1".to_owned()));
        }
        for code in [0, 5, 8, 32] {
            let err = windows_result(code, "tel:1").expect_err("an error");
            assert!(err.starts_with("E_FAILED: "), "{err}");
        }
    }
}
