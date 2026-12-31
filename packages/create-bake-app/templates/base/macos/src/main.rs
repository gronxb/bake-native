use std::fs;
use std::path::PathBuf;

use bake_host_gpui::{DesktopAppConfig, run_desktop_window};
use serde::Deserialize;

include!("../../.bake/native/mac/gpui/registry.rs");
include!("../../.bake/native/mac/gpui/views.rs");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShellConfig {
    name: String,
    width: f32,
    height: f32,
    #[serde(default)]
    window: ShellWindow,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShellWindow {
    title_bar: Option<String>,
}

#[cfg(debug_assertions)]
struct DevLaunch {
    bundle_dir: PathBuf,
    dev_server: Option<String>,
    launch_report: Option<PathBuf>,
    dev_bundle_override: bool,
    started: std::time::Instant,
}

#[cfg(debug_assertions)]
fn resolve_dev_launch(default_bundle_dir: PathBuf) -> DevLaunch {
    let started = std::time::Instant::now();
    let mut bundle_dir = std::env::var_os("BAKE_BUNDLE")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    let mut dev_server = std::env::var("BAKE_DEV_SERVER")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mut launch_report: Option<PathBuf> = None;

    let args: Vec<String> = std::env::args().collect();
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--bundle" if i + 1 < args.len() => {
                let p = PathBuf::from(&args[i + 1]);
                bundle_dir = Some(if p.is_dir() {
                    p
                } else {
                    p.parent().map(PathBuf::from).unwrap_or(p)
                });
                i += 2;
            }
            "--dev-server" if i + 1 < args.len() => {
                let addr = args[i + 1].trim().to_string();
                if !addr.is_empty() {
                    dev_server = Some(addr);
                }
                i += 2;
            }
            "--launch-report" if i + 1 < args.len() => {
                launch_report = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            _ => i += 1,
        }
    }

    let dev_bundle_override = bundle_dir.is_some();
    DevLaunch {
        bundle_dir: bundle_dir.unwrap_or(default_bundle_dir),
        dev_server,
        launch_report,
        dev_bundle_override,
        started,
    }
}

fn main() {
    if let Err(err) = run() {
        eprintln!("BakeNative macOS host error: {err}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let exe = std::env::current_exe()?;
    let resources = exe
        .parent()
        .and_then(|p| p.parent())
        .map(|p| p.join("Resources"))
        .unwrap_or_else(|| PathBuf::from("."));
    let shell_path = resources.join("Shell.json");
    let shell: ShellConfig = if shell_path.is_file() {
        serde_json::from_str(&fs::read_to_string(&shell_path)?)?
    } else {
        ShellConfig {
            name: "__TITLE__".to_string(),
            width: 640.0,
            height: 480.0,
            window: ShellWindow::default(),
        }
    };

    let default_bundle_dir = resources.join("Bundle");
    #[cfg(debug_assertions)]
    let (bundle_dir, dev_server, launch_report, dev_bundle_override, started) = {
        let dev = resolve_dev_launch(default_bundle_dir);
        (
            dev.bundle_dir,
            dev.dev_server,
            dev.launch_report,
            dev.dev_bundle_override,
            dev.started,
        )
    };
    #[cfg(not(debug_assertions))]
    let (bundle_dir, dev_server) = (default_bundle_dir, None);

    let bundle_bytes = fs::read(bundle_dir.join("app.hbc"))
        .or_else(|_| fs::read(bundle_dir.join("app.js")))?;
    let baked_bytes = fs::read(bundle_dir.join("frame.baked"))
        .or_else(|_| fs::read(bundle_dir.join("app.baked")))
        .ok();

    #[cfg(debug_assertions)]
    let on_window_ready = {
        let emit_stderr = dev_bundle_override && dev_server.is_none();
        if launch_report.is_some() || emit_stderr {
            let snapshot = baked_bytes.is_some();
            let report_dir = bundle_dir.clone();
            Some(Box::new(
                move |_: &mut bake_host_gpui::gpui::Window,
                      _: &mut bake_host_gpui::gpui::App,
                      _: bake_host_gpui::DesktopHostHandle| {
                    let ms = started.elapsed().as_secs_f64() * 1000.0;
                    if let Some(path) = launch_report {
                        let report = format!(
                            r#"{{"first_frame_ms":{ms:.3},"hydrated_ms":{ms:.3},"phase":"hydrated","snapshot":{snapshot}}}"#
                        );
                        let _ = fs::write(path, report);
                    }
                    if emit_stderr {
                        eprintln!("bake-dev shown hydrated {} {}", ms as u64, report_dir.display());
                    }
                },
            )
                as Box<
                    dyn FnOnce(
                        &mut bake_host_gpui::gpui::Window,
                        &mut bake_host_gpui::gpui::App,
                        bake_host_gpui::DesktopHostHandle,
                    ),
                >)
        } else {
            None
        }
    };
    #[cfg(not(debug_assertions))]
    let on_window_ready = None;

    run_desktop_window(DesktopAppConfig {
        title: shell.name,
        width: shell.width,
        height: shell.height,
        show_titlebar: shell.window.title_bar.as_deref() != Some("hidden"),
        titlebar_overlay: shell.window.title_bar.as_deref() == Some("overlay"),
        bundle_bytes,
        source_url: "app.hbc".to_string(),
        baked_bytes,
        bundle_dir: Some(bundle_dir),
        modules: registry_modules(),
        views: registry_views(),
        dev_server,
        on_window_ready,
        ..Default::default()
    })
    .map_err(|e| e.into())
}
