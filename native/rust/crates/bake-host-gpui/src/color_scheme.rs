//! The color scheme of a window. The system's is read before the bundle runs, so the first render, `matchMedia` and the
//! `.baked` file see the scheme that the window will have. The open window corrects it and follows it.

use gpui::{Window, WindowAppearance};

/// `--color-scheme light|dark`: `Some(true)` is dark. Anything else is no choice.
pub fn parse_color_scheme(raw: &str) -> Option<bool> {
    match raw {
        "dark" => Some(true),
        "light" => Some(false),
        _ => None,
    }
}

pub(crate) fn window_is_dark(window: &Window) -> bool {
    matches!(window.appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark)
}

#[cfg(target_os = "windows")]
pub(crate) fn system_is_dark() -> bool {
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW};
    use windows::core::w;

    let mut light: u32 = 1;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some((&mut light as *mut u32).cast()),
            Some(&mut size),
        )
    };
    status.is_ok() && light == 0
}

#[cfg(target_os = "macos")]
pub(crate) fn system_is_dark() -> bool {
    use objc::{class, msg_send, runtime::Object, sel, sel_impl};

    // The key exists only in dark mode, also when the system switches by the time of day.
    unsafe {
        let key: *mut Object = msg_send![class!(NSString), stringWithUTF8String: c"AppleInterfaceStyle".as_ptr()];
        let defaults: *mut Object = msg_send![class!(NSUserDefaults), standardUserDefaults];
        let style: *mut Object = msg_send![defaults, stringForKey: key];
        !style.is_null()
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(crate) fn system_is_dark() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::parse_color_scheme;

    #[test]
    fn only_light_and_dark_are_a_choice() {
        assert_eq!(parse_color_scheme("dark"), Some(true));
        assert_eq!(parse_color_scheme("light"), Some(false));
        for raw in ["", "auto", "Dark", "1"] {
            assert_eq!(parse_color_scheme(raw), None, "{raw:?}");
        }
    }
}
