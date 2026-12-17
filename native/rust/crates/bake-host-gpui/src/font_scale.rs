//! System text-size multiplier (`fontScale`) resolution for the GPUI desktop host.
//!
//! Precedence:
//! 1. Explicit override (`--font-scale <N>` CLI flag or `DesktopAppConfig::font_scale`)
//! 2. `BAKE_FONT_SCALE` environment variable (used for deterministic headless/E2E runs)
//! 3. OS system text-size setting (Windows Accessibility "Text size" `TextScaleFactor`
//!    in `HKCU\Software\Microsoft\Accessibility`; `1.0` on macOS where no global scale exists)

use bake_css::clamp_font_scale;

/// Parse a user/CLI/env font scale string into a clamped scale factor (`0.5..=4.0`).
/// Returns `None` for empty, non-numeric, or non-positive values.
pub fn parse_font_scale_str(raw: &str) -> Option<f32> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed: f64 = trimmed.parse().ok()?;
    if !parsed.is_finite() || parsed <= 0.0 {
        return None;
    }
    Some(clamp_font_scale(parsed) as f32)
}

/// Convert Windows Registry `HKCU\Software\Microsoft\Accessibility\TextScaleFactor`
/// DWORD percentage (100 = 100%, 150 = 150%, 225 = 225%) into a clamped multiplier.
pub fn parse_windows_text_scale_percent(percent: u32) -> f32 {
    if percent == 0 {
        return 1.0;
    }
    clamp_font_scale(f64::from(percent) / 100.0) as f32
}

/// Resolve the active font scale from explicit override, environment override, and system scale.
pub fn resolve_font_scale_with(
    explicit: Option<f32>,
    env_raw: Option<&str>,
    system_scale: f32,
) -> f32 {
    if let Some(scale) = explicit {
        if scale.is_finite() && scale > 0.0 {
            return clamp_font_scale(f64::from(scale)) as f32;
        }
    }
    if let Some(scale) = env_raw.and_then(parse_font_scale_str) {
        return scale;
    }
    clamp_font_scale(f64::from(system_scale)) as f32
}

/// Read the OS system text-size scale factor (Windows Accessibility Text size; 1.0 elsewhere).
#[cfg(target_os = "windows")]
pub fn read_system_font_scale() -> f32 {
    use windows::Win32::System::Registry::{
        HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW,
    };
    use windows::core::w;

    let mut value: u32 = 100;
    let mut size: u32 = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!(r"Software\Microsoft\Accessibility"),
            w!("TextScaleFactor"),
            RRF_RT_REG_DWORD,
            None,
            Some((&mut value as *mut u32).cast()),
            Some(&mut size),
        )
    };
    if status.is_ok() {
        parse_windows_text_scale_percent(value)
    } else {
        1.0
    }
}

/// Read the OS system text-size scale factor (1.0 on platforms without a global text-size setting).
#[cfg(not(target_os = "windows"))]
pub fn read_system_font_scale() -> f32 {
    1.0
}

/// Whether an explicit CLI or `BAKE_FONT_SCALE` override is active (suppressing live OS polling).
pub fn has_explicit_font_scale(explicit: Option<f32>) -> bool {
    if explicit.is_some_and(|s| s.is_finite() && s > 0.0) {
        return true;
    }
    std::env::var("BAKE_FONT_SCALE")
        .ok()
        .as_deref()
        .and_then(parse_font_scale_str)
        .is_some()
}

/// Resolve the active font scale for this process.
pub fn resolve_font_scale(explicit: Option<f32>) -> f32 {
    let env_raw = std::env::var("BAKE_FONT_SCALE").ok();
    resolve_font_scale_with(explicit, env_raw.as_deref(), read_system_font_scale())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_clamps_font_scale_strings() {
        assert_eq!(parse_font_scale_str("1.5"), Some(1.5));
        assert_eq!(parse_font_scale_str(" 2.25 "), Some(2.25));
        assert_eq!(parse_font_scale_str("0.2"), Some(0.5));
        assert_eq!(parse_font_scale_str("9.0"), Some(4.0));
        assert_eq!(parse_font_scale_str("0"), None);
        assert_eq!(parse_font_scale_str("-1"), None);
        assert_eq!(parse_font_scale_str("abc"), None);
        assert_eq!(parse_font_scale_str(""), None);
    }

    #[test]
    fn converts_windows_text_scale_percent() {
        assert_eq!(parse_windows_text_scale_percent(100), 1.0);
        assert_eq!(parse_windows_text_scale_percent(150), 1.5);
        assert_eq!(parse_windows_text_scale_percent(225), 2.25);
        assert_eq!(parse_windows_text_scale_percent(0), 1.0);
        assert_eq!(parse_windows_text_scale_percent(500), 4.0);
    }

    #[test]
    fn precedence_prefers_explicit_then_env_then_system() {
        assert_eq!(resolve_font_scale_with(Some(1.75), Some("2.0"), 1.25), 1.75);
        assert_eq!(resolve_font_scale_with(None, Some("2.0"), 1.25), 2.0);
        assert_eq!(resolve_font_scale_with(None, Some("bad"), 1.25), 1.25);
        assert_eq!(resolve_font_scale_with(None, None, 1.25), 1.25);
        assert_eq!(resolve_font_scale_with(Some(-1.0), Some("1.5"), 1.25), 1.5);
    }
}
