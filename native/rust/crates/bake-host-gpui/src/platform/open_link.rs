//! `Linking.openURL`: hands a link to the app that the system chose for it.

use std::process::Command;

/// The file that Windows opens for `url`.
#[cfg(any(test, target_os = "windows"))]
fn windows_file(_url: &str) -> Result<String, String> {
    Ok("cmd".to_owned())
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
        Command::new(windows_file(url)?)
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
}
