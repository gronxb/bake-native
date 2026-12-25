//! The color scheme a window starts with, read before the bundle runs: the first render, `matchMedia`
//! and the `.baked` file see the scheme that the window will have.
//!
//! 1. `BAKE_COLOR_SCHEME=light|dark`, for one process. Tests use it, so they change no system setting.
//! 2. The setting of the system. The open window corrects it (`window.appearance()`) and follows it.

/// `light` or `dark`; anything else is no choice.
fn parse_color_scheme(raw: &str) -> Option<bool> {
    match raw.trim() {
        "dark" => Some(true),
        "light" => Some(false),
        _ => None,
    }
}

/// The scheme that `BAKE_COLOR_SCHEME` fixes for this process. `Some(true)` is dark.
pub(crate) fn fixed_color_scheme() -> Option<bool> {
    parse_color_scheme(&std::env::var("BAKE_COLOR_SCHEME").ok()?)
}

/// Whether a window opened now starts in dark mode.
pub(crate) fn starts_dark() -> bool {
    fixed_color_scheme().unwrap_or_else(system_is_dark)
}

#[cfg(target_os = "windows")]
fn system_is_dark() -> bool {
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
fn system_is_dark() -> bool {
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
fn system_is_dark() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::parse_color_scheme;

    #[test]
    fn only_light_and_dark_are_a_choice() {
        assert_eq!(parse_color_scheme("dark"), Some(true));
        assert_eq!(parse_color_scheme(" light\n"), Some(false));
        for raw in ["", "auto", "Dark", "1"] {
            assert_eq!(parse_color_scheme(raw), None, "{raw:?}");
        }
    }
}
