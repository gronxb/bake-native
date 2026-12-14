//! Cross-platform window capture wrapper and external-capture `.wait` handshake.

use std::path::Path;
use std::time::{Duration, Instant};

#[cfg(target_os = "macos")]
#[path = "capture_macos.rs"]
pub(crate) mod platform_capture;

#[cfg(target_os = "windows")]
#[path = "capture_windows.rs"]
pub(crate) mod platform_capture;

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub(crate) mod platform_capture {
    use std::path::Path;
    pub fn make_window_borderless(_width: f64, _height: f64) {}
    pub fn sync_tab_toolbar(_tab_bar: &bake_host_gpui::TabBarPaint) -> Option<serde_json::Value> {
        None
    }
    pub fn capture_own_window(_path: &Path) -> Result<(), String> {
        Err("window capture not implemented on this platform".into())
    }
}

pub(crate) fn capture_window_png(out_dir: &Path, name: &str, external: bool) -> Result<(), String> {
    let png_path = out_dir.join(format!("{name}.png"));
    if external {
        let wait_path = out_dir.join(format!("{name}.wait"));
        let _ = std::fs::remove_file(&png_path);
        std::fs::write(&wait_path, std::process::id().to_string())
            .map_err(|e| format!("write {}: {e}", wait_path.display()))?;
        let deadline = Instant::now() + Duration::from_secs(60);
        while Instant::now() < deadline {
            if !wait_path.exists() && png_path.exists() {
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        return Err(format!(
            "--external-capture timed out waiting for {name}.png"
        ));
    }
    platform_capture::capture_own_window(&png_path)
}
