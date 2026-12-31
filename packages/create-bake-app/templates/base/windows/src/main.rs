#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
#[cfg(debug_assertions)]
use std::path::PathBuf;

use bake_host_gpui::{DesktopAppConfig, run_desktop_window};
use serde::Deserialize;

include!("../../.bake/native/windows/gpui/registry.rs");
include!("../../.bake/native/windows/gpui/views.rs");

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

    DevLaunch {
        bundle_dir: bundle_dir.unwrap_or(default_bundle_dir),
        dev_server,
        launch_report,
        started,
    }
}

fn main() {
    // A release build has no console window; keep stderr when started from a terminal.
    bake_host_gpui::console::attach_parent_console();
    if let Err(err) = run() {
        eprintln!("BakeNative Windows host error: {err}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let config: ShellConfig = serde_json::from_str(include_str!(env!("BAKE_DESKTOP_CONFIG")))?;
    let default_bundle_dir = std::env::current_exe()?.with_file_name("bundle");

    #[cfg(debug_assertions)]
    let (bundle, dev_server, launch_report, started) = {
        let dev = resolve_dev_launch(default_bundle_dir);
        (dev.bundle_dir, dev.dev_server, dev.launch_report, dev.started)
    };
    #[cfg(not(debug_assertions))]
    let (bundle, dev_server) = (default_bundle_dir, None);

    let bundle_bytes = fs::read(bundle.join("app.hbc"))
        .or_else(|_| fs::read(bundle.join("app.js")))?;
    let baked_bytes = fs::read(bundle.join("frame.baked"))
        .or_else(|_| fs::read(bundle.join("app.baked")))
        .ok();

    #[cfg(debug_assertions)]
    let on_window_ready = launch_report.map(|path| {
        let snapshot = baked_bytes.is_some();
        Box::new(
            move |_: &mut bake_host_gpui::gpui::Window,
                  _: &mut bake_host_gpui::gpui::App,
                  _: bake_host_gpui::DesktopHostHandle| {
                let ms = started.elapsed().as_secs_f64() * 1000.0;
                let report = format!(
                    r#"{{"first_frame_ms":{ms:.3},"hydrated_ms":{ms:.3},"phase":"hydrated","snapshot":{snapshot}}}"#
                );
                let _ = fs::write(path, report);
            },
        )
            as Box<
                dyn FnOnce(
                    &mut bake_host_gpui::gpui::Window,
                    &mut bake_host_gpui::gpui::App,
                    bake_host_gpui::DesktopHostHandle,
                ),
            >
    });
    #[cfg(not(debug_assertions))]
    let on_window_ready = None;

    run_desktop_window(DesktopAppConfig {
        title: config.name,
        width: config.width,
        height: config.height,
        show_titlebar: config.window.title_bar.as_deref() != Some("hidden"),
        titlebar_overlay: config.window.title_bar.as_deref() == Some("overlay"),
        bundle_bytes,
        source_url: "app.hbc".to_string(),
        baked_bytes,
        bundle_dir: Some(bundle),
        modules: registry_modules(),
        views: registry_views(),
        dev_server,
        on_window_ready,
        ..Default::default()
    })
    .map_err(|e| e.into())
}
