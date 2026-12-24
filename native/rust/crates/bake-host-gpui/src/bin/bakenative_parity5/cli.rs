//! CLI argument parsing, bundle font discovery, and action dispatch helpers for
//! `bakenative-parity5`.

use std::borrow::Cow;
use std::path::{Path, PathBuf};

use bake_host_gpui::BakeDesktopHost;
use serde_json::Value;

pub(crate) struct Args {
    pub bundle: PathBuf,
    pub width: f32,
    pub height: f32,
    pub scheme: String,
    pub out: PathBuf,
    pub font: String,
    pub inner_scroll: Vec<(String, f32, f32)>,
    pub actions: Vec<Value>,
    /// Text the screen shows once it is ready: nothing is tapped or captured before.
    pub ready_text: Option<String>,
    pub external_capture: bool,
    pub a11y_only: bool,
}

pub(crate) fn parse_args() -> Result<Args, String> {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    parse_args_from(&argv)
}

pub(crate) fn parse_args_from(argv: &[String]) -> Result<Args, String> {
    let mut bundle: Option<PathBuf> = None;
    let mut width = 390.0f32;
    let mut height = 844.0f32;
    let mut scheme = "light".to_owned();
    let mut out: Option<PathBuf> = None;
    let mut font = "Bake Parity Sans".to_owned();
    let mut inner_scroll = Vec::new();
    let mut actions: Vec<Value> = Vec::new();
    let mut ready_text = None;
    let mut external_capture = false;
    let mut a11y_only = false;

    let mut i = 0;
    while i < argv.len() {
        match argv[i].as_str() {
            "--bundle" => {
                i += 1;
                bundle = argv.get(i).map(PathBuf::from);
            }
            "--size" => {
                i += 1;
                if let Some(s) = argv.get(i) {
                    if let Some((w, h)) = parse_size(s)? {
                        width = w;
                        height = h;
                    }
                }
            }
            "--scheme" => {
                i += 1;
                if let Some(s) = argv.get(i) {
                    scheme = s.clone();
                }
            }
            "--out" => {
                i += 1;
                out = argv.get(i).map(PathBuf::from);
            }
            "--font" => {
                i += 1;
                if let Some(s) = argv.get(i) {
                    font = s.clone();
                }
            }
            "--inner-scroll" => {
                i += 1;
                if let Some(raw) = argv.get(i) {
                    inner_scroll.extend(parse_inner_scroll(raw));
                }
            }
            "--actions" => {
                i += 1;
                if let Some(raw) = argv.get(i) {
                    actions = serde_json::from_str::<Vec<Value>>(raw)
                        .map_err(|e| format!("invalid --actions JSON: {e}"))?;
                }
            }
            "--ready-text" => {
                i += 1;
                ready_text = argv.get(i).cloned();
            }
            "--external-capture" => {
                external_capture = true;
            }
            "--a11y-only" => {
                a11y_only = true;
            }
            _ => {}
        }
        i += 1;
    }

    let bundle = bundle.ok_or_else(|| "--bundle <dir> is required".to_owned())?;
    let out = out.ok_or_else(|| "--out <dir> is required".to_owned())?;
    Ok(Args {
        bundle,
        width,
        height,
        scheme,
        out,
        font,
        inner_scroll,
        actions,
        ready_text,
        external_capture,
        a11y_only,
    })
}

pub(crate) fn parse_size(s: &str) -> Result<Option<(f32, f32)>, String> {
    let parts: Vec<&str> = s.split('x').collect();
    if parts.len() != 2 {
        return Ok(None);
    }
    let w = parts[0]
        .parse()
        .map_err(|_| format!("invalid width in {s}"))?;
    let h = parts[1]
        .parse()
        .map_err(|_| format!("invalid height in {s}"))?;
    Ok(Some((w, h)))
}

pub(crate) fn parse_inner_scroll(raw: &str) -> Vec<(String, f32, f32)> {
    let mut out = Vec::new();
    for entry in raw.split(';') {
        if let Some((id, xy)) = entry.split_once('=') {
            let coords: Vec<f32> = xy.split(',').filter_map(|p| p.parse().ok()).collect();
            if coords.len() == 2 {
                out.push((id.to_owned(), coords[0], coords[1]));
            }
        }
    }
    out
}

pub(crate) fn r3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

pub(crate) fn os_label() -> String {
    #[cfg(target_os = "windows")]
    {
        "Windows GPUI (DX11)".to_owned()
    }
    #[cfg(target_os = "macos")]
    {
        "macOS GPUI (Metal)".to_owned()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::consts::OS.to_owned()
    }
}

pub(crate) fn load_bundle_fonts(bundle: &Path) -> Vec<Cow<'static, [u8]>> {
    let mut out: Vec<Cow<'static, [u8]>> = Vec::new();
    let dir = bundle.join("fonts");
    if let Ok(entries) = std::fs::read_dir(&dir) {
        let mut paths: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| {
                p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| matches!(e.to_ascii_lowercase().as_str(), "ttf" | "otf"))
                    .unwrap_or(false)
            })
            .collect();
        paths.sort();
        for p in paths {
            if let Ok(bytes) = std::fs::read(&p) {
                if !out.iter().any(|existing| existing.as_ref() == bytes.as_slice()) {
                    out.push(Cow::Owned(bytes));
                }
            }
        }
    }
    out
}

pub(crate) fn run_action(
    host: &mut BakeDesktopHost,
    act: &Value,
    unknown_as_err: bool,
) -> Result<(), String> {
    if let Some(t) = act.get("tap").and_then(|v| v.as_str()) {
        host.run_test_action("tap", Some(t), None)
    } else if let Some(t) = act.get("focus").and_then(|v| v.as_str()) {
        host.run_test_action("focus", Some(t), None)
    } else if let Some(t) = act.get("fill").and_then(|v| v.as_str()) {
        host.run_test_action("fill", Some(t), act.get("value").and_then(|v| v.as_str()))
    } else if let Some(k) = act.get("key").and_then(|v| v.as_str()) {
        host.run_test_action("key", None, Some(k))
    } else if unknown_as_err {
        Err(format!("unknown --actions entry: {act}"))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(items: &[&str]) -> Vec<String> {
        items.iter().map(|v| (*v).to_owned()).collect()
    }

    #[test]
    fn parse_args_from_parses_all_options() {
        let argv = s(&[
            "--bundle",
            "/tmp/b",
            "--size",
            "800x600",
            "--scheme",
            "dark",
            "--out",
            "/tmp/out",
            "--font",
            "Inter",
            "--inner-scroll",
            "root=0,400;list=10,20",
            "--actions",
            r#"[{"tap":"btn"}]"#,
            "--ready-text",
            "Ready to go",
            "--external-capture",
            "--a11y-only",
        ]);
        let args = parse_args_from(&argv).unwrap();
        assert_eq!(args.bundle, PathBuf::from("/tmp/b"));
        assert_eq!(args.out, PathBuf::from("/tmp/out"));
        assert_eq!((args.width, args.height), (800.0, 600.0));
        assert_eq!(args.scheme, "dark");
        assert_eq!(args.font, "Inter");
        assert_eq!(
            args.inner_scroll,
            vec![
                ("root".to_owned(), 0.0, 400.0),
                ("list".to_owned(), 10.0, 20.0)
            ]
        );
        assert_eq!(args.actions.len(), 1);
        assert_eq!(args.ready_text.as_deref(), Some("Ready to go"));
        assert!(args.external_capture);
        assert!(args.a11y_only);
    }

    #[test]
    fn parse_args_from_requires_bundle_and_out_and_validates_size() {
        assert!(parse_args_from(&s(&["--out", "/tmp/o"])).is_err());
        assert!(parse_args_from(&s(&["--bundle", "/tmp/b"])).is_err());
        assert!(parse_args_from(&s(&[
            "--bundle", "/tmp/b", "--out", "/tmp/o", "--size", "abcx100"
        ]))
        .is_err());
    }

    #[test]
    fn r3_rounds_to_three_decimal_places() {
        assert_eq!(r3(1.23456), 1.235);
        assert_eq!(r3(-0.0004), 0.0);
    }
}
