// Standalone GPUI desktop runner (`bake_desktop` / `bakenative-app`) for macOS and Windows.
//
// Bundle resolution order:
//   1. `--bundle <app.hbc|app.js|dir>` (or the first plain argument)
//   2. `$BAKE_BUNDLE` (how `bake dev` launches this host)
//   3. `$BAKE_UPDATE_DIR` (optional verified OTA update directory; falls back to embedded if absent)
//   4. Embedded standalone bundle:
//        - macOS `.app`: `<exe>/../Resources/Bundle/{app.hbc,app.js}` (+ `Resources/Shell.json`)
//        - Windows:      `<exe_dir>/bundle/{app.hbc,app.js}` (+ `<exe_dir>/Shell.json`)
//
// `--dev-server <host:port>` (else `$BAKE_DEV_SERVER`) connects to `bake dev`, which then sends
// changed stylesheets, JS patches and new builds to this window instead of restarting it.
// `--launch-report <file.json>` writes when the first screen was shown, once it is.
// `--args-file <file.json>` reads more arguments from a JSON array of strings, in its place on
// the command line: a launcher that can only start a fixed command rewrites the file instead.
// `--fresh-state` forgets what earlier launches of this bundle saved (its screen group).
// Cocoa defaults arguments (`-ApplePersistenceIgnoreState YES`) are left to AppKit.

#[path = "args.rs"]
mod args;

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process;
use std::time::Instant;

use bake_host_gpui::{
    DesktopAppConfig,
    plugin::{discover_plugin_paths, load_plugin_modules},
    run_desktop_window,
};

#[derive(Debug, Clone, PartialEq)]
struct ShellConfig {
    title: String,
    width: f32,
    height: f32,
    show_titlebar: bool,
    titlebar_overlay: bool,
    start_visible: bool,
}

impl Default for ShellConfig {
    fn default() -> Self {
        Self {
            title: String::from("BakeNative Desktop"),
            width: 1024.0,
            height: 768.0,
            show_titlebar: true,
            titlebar_overlay: false,
            start_visible: true,
        }
    }
}

impl ShellConfig {
    fn set_title_bar(&mut self, mode: &str) {
        if args::is_title_bar_mode(mode) {
            self.show_titlebar = mode != "hidden";
            self.titlebar_overlay = mode == "overlay";
        }
    }
}

/// Parse `Shell.json` written by `bake package desktop` without requiring `serde` derives.
fn parse_shell_config(json: &str) -> ShellConfig {
    let mut cfg = ShellConfig::default();
    let Ok(val) = serde_json::from_str::<serde_json::Value>(json) else {
        return cfg;
    };
    if let Some(name) = val.get("name").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
        cfg.title = name.to_owned();
    }
    if let Some(w) = val.get("width").and_then(|v| v.as_f64()).filter(|&n| n > 0.0 && n.is_finite()) {
        cfg.width = w as f32;
    }
    if let Some(h) = val.get("height").and_then(|v| v.as_f64()).filter(|&n| n > 0.0 && n.is_finite()) {
        cfg.height = h as f32;
    }
    if let Some(win) = val.get("window").and_then(|v| v.as_object()) {
        if let Some(tb) = win.get("titleBar").and_then(|v| v.as_str()) {
            cfg.set_title_bar(tb);
        }
        if let Some(sv) = win.get("startVisible").and_then(|v| v.as_bool()) {
            cfg.start_visible = sv;
        }
    }
    cfg
}

/// Locate embedded `Shell.json` and default bundle directory relative to the running executable.
fn embedded_standalone_paths(exe: &Path, is_macos: bool) -> (Option<PathBuf>, Option<PathBuf>) {
    if is_macos {
        if let Some(contents) = exe.parent().and_then(|p| p.parent()) {
            let resources = contents.join("Resources");
            let shell = resources.join("Shell.json");
            let bundle = resources.join("Bundle");
            return (
                shell.is_file().then_some(shell),
                bundle.is_dir().then_some(bundle),
            );
        }
    } else if let Some(dir) = exe.parent() {
        let shell = dir.join("Shell.json");
        let bundle = dir.join("bundle");
        return (
            shell.is_file().then_some(shell),
            bundle.is_dir().then_some(bundle),
        );
    }
    (None, None)
}

/// The bundle file of a path (direct file or directory containing `app.hbc` / `app.js`).
fn bundle_in(path: &Path) -> Option<String> {
    if path.is_file() {
        return Some(path.to_string_lossy().into_owned());
    }
    ["app.hbc", "app.js"]
        .iter()
        .map(|name| path.join(name))
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

/// The first frame to show from `bundle_dir` when `--baked` was not passed: its `frame.baked`
/// or `app.baked`. A build with a `manifest.json` names a frame per screen, so none is picked
/// here: the host resolves the launch screen (the one asked for, the saved screen group's, or the
/// default) and loads that screen's frame.
fn discover_baked_in(bundle_dir: &Path) -> Option<PathBuf> {
    if bundle_dir.join("manifest.json").is_file() {
        return None;
    }
    baked_frame_in(bundle_dir)
}

/// The `frame.baked` or `app.baked` inside `bundle_dir`.
fn baked_frame_in(bundle_dir: &Path) -> Option<PathBuf> {
    ["frame.baked", "app.baked"]
        .iter()
        .map(|name| bundle_dir.join(name))
        .find(|p| p.is_file())
}

/// Resolve the active bundle path from explicit CLI arg, `$BAKE_BUNDLE`, `$BAKE_UPDATE_DIR`, or embedded standalone dir.
fn resolve_bundle_path(
    explicit: &str,
    env_bundle: Option<&Path>,
    env_update_dir: Option<&Path>,
    embedded_bundle_dir: Option<&Path>,
) -> Result<(String, bool), String> {
    if !explicit.is_empty() {
        let p = Path::new(explicit);
        let resolved = bundle_in(p).unwrap_or_else(|| explicit.to_owned());
        return Ok((resolved, true));
    }
    if let Some(dir) = env_bundle.filter(|d| !d.as_os_str().is_empty()) {
        return bundle_in(dir)
            .map(|p| (p, true))
            .ok_or_else(|| format!("no app.hbc or app.js in $BAKE_BUNDLE ({})", dir.display()));
    }
    if let Some(update_dir) = env_update_dir.filter(|d| !d.as_os_str().is_empty()) {
        if let Some(found) = bundle_in(update_dir) {
            return Ok((found, false));
        }
    }
    if let Some(embedded) = embedded_bundle_dir {
        if let Some(found) = bundle_in(embedded) {
            return Ok((found, false));
        }
    }
    Err(String::new())
}

fn main() {
    bake_host_gpui::console::attach_parent_console();
    let started = Instant::now();
    let args: Vec<String> = env::args().skip(1).collect();
    let options = args::parse_args(&args, &|path| fs::read_to_string(path)).unwrap_or_else(|err| {
        eprintln!("bake_desktop error: {err}");
        process::exit(2);
    });

    let (embedded_shell, embedded_bundle_dir) = env::current_exe()
        .ok()
        .map(|exe| embedded_standalone_paths(&exe, cfg!(target_os = "macos")))
        .unwrap_or((None, None));

    let mut shell = embedded_shell
        .as_deref()
        .and_then(|p| fs::read_to_string(p).ok())
        .map(|text| parse_shell_config(&text))
        .unwrap_or_default();

    let args::Options {
        bundle,
        baked: baked_path,
        screen,
        params: screen_params,
        title,
        title_bar,
        width,
        height,
        font_scale,
        dark,
        dev_server,
        launch_report,
        plugins: explicit_plugins,
        fresh_state,
    } = options;
    // Launch arguments take precedence over dev settings and the packaged Shell.json.
    if let Some(mode) = title_bar.or_else(|| env::var("BAKE_DESKTOP_TITLE_BAR").ok()) {
        shell.set_title_bar(&mode);
    }
    let bundle_arg = bundle.unwrap_or_default();
    let title = title.unwrap_or(shell.title);
    let width = width.unwrap_or(shell.width);
    let height = height.unwrap_or(shell.height);
    let dev_server =
        dev_server.or_else(|| env::var("BAKE_DEV_SERVER").ok().filter(|s| !s.trim().is_empty()));

    let env_bundle = env::var_os("BAKE_BUNDLE").map(PathBuf::from);
    let env_update_dir = env::var_os("BAKE_UPDATE_DIR").map(PathBuf::from);
    let (bundle_path, dev_bundle_override) = match resolve_bundle_path(
        &bundle_arg,
        env_bundle.as_deref(),
        env_update_dir.as_deref(),
        embedded_bundle_dir.as_deref(),
    ) {
        Ok(res) => res,
        Err(msg) if !msg.is_empty() => {
            eprintln!("{msg}");
            process::exit(1);
        }
        Err(_) => {
            eprintln!("usage: bake_desktop --bundle <app.hbc|app.js|dir> [--baked <frame.baked>] [--screen <name>] [--params <json>] [--title <t>] [--title-bar system|overlay|hidden] [--width <w>] [--height <h>] [--dev-server <host:port>] [--launch-report <file.json>] [--plugin <library>] [--fresh-state] [--args-file <file.json>]\n       (without --bundle: $BAKE_BUNDLE, $BAKE_UPDATE_DIR, or embedded standalone Resources/Bundle | bundle)\n       --args-file reads more arguments from a JSON array of strings; --fresh-state forgets what earlier launches saved");
            process::exit(2);
        }
    };

    let bundle_bytes = fs::read(&bundle_path).unwrap_or_else(|e| {
        eprintln!("failed to read bundle {bundle_path}: {e}");
        process::exit(1);
    });

    let bundle_dir = Path::new(&bundle_path)
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(|p| p.to_path_buf());

    let baked_bytes = if let Some(p) = baked_path.as_ref() {
        Some(fs::read(p).unwrap_or_else(|e| {
            eprintln!("failed to read baked {p}: {e}");
            process::exit(1);
        }))
    } else {
        bundle_dir
            .as_deref()
            .and_then(discover_baked_in)
            .and_then(|p| fs::read(p).ok())
    };

    // The window opens with the bundle's first screen committed: the baked frame adopted by JS,
    // or the tree JS mounted. `bake dev` reads this to time a launch.
    let snapshot =
        baked_bytes.is_some() || bundle_dir.as_deref().and_then(baked_frame_in).is_some();
    let emit_stderr = dev_bundle_override && dev_server.is_none();
    let on_window_ready = if launch_report.is_some() || emit_stderr {
        let report_dir = bundle_dir.clone().unwrap_or_else(|| PathBuf::from("."));
        Some(Box::new(move |_: &mut bake_host_gpui::gpui::Window, _: &mut bake_host_gpui::gpui::App, _| {
            let ms = started.elapsed().as_secs_f64() * 1000.0;
            if let Some(path) = launch_report {
                let report = format!(
                    r#"{{"first_frame_ms":{ms:.3},"hydrated_ms":{ms:.3},"phase":"hydrated","snapshot":{snapshot}}}"#
                );
                if let Err(e) = fs::write(&path, report) {
                    eprintln!("failed to write the launch report {}: {e}", path.display());
                }
            }
            if emit_stderr {
                eprintln!("bake-dev shown hydrated {} {}", ms as u64, report_dir.display());
            }
        }) as Box<dyn FnOnce(&mut bake_host_gpui::gpui::Window, &mut bake_host_gpui::gpui::App, bake_host_gpui::DesktopHostHandle)>)
    } else {
        None
    };

    let current_exe = env::current_exe().ok();
    let env_plugins = env::var("BAKE_DESKTOP_PLUGINS").ok();
    let plugin_paths = discover_plugin_paths(
        &explicit_plugins,
        env_plugins.as_deref(),
        current_exe.as_deref(),
        cfg!(target_os = "macos"),
    );
    let mut modules = Vec::new();
    for plugin_path in &plugin_paths {
        match load_plugin_modules(plugin_path) {
            Ok(loaded) => modules.extend(loaded),
            Err(err) => {
                eprintln!("bake_desktop error: {err}");
                process::exit(1);
            }
        }
    }

    if let Err(err) = run_desktop_window(DesktopAppConfig {
        title,
        width,
        height,
        bundle_bytes,
        source_url: bundle_path,
        baked_bytes,
        bundle_dir,
        modules,
        screen,
        screen_params,
        show_titlebar: shell.show_titlebar,
        titlebar_overlay: shell.titlebar_overlay,
        start_visible: shell.start_visible,
        on_window_ready,
        dev_server,
        fresh_state,
        font_scale,
        dark,
        ..Default::default()
    }) {
        eprintln!("bake_desktop error: {err}");
        process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!("bake-desktop-bin-{label}-{}", process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn dev_title_bar_can_override_the_embedded_mode() {
        let mut shell = parse_shell_config(r#"{"window":{"titleBar":"hidden"}}"#);
        shell.set_title_bar("overlay");
        assert!(shell.show_titlebar && shell.titlebar_overlay);
        shell.set_title_bar("invalid");
        assert!(shell.show_titlebar && shell.titlebar_overlay);
        shell.set_title_bar("system");
        assert!(shell.show_titlebar && !shell.titlebar_overlay);
        shell.set_title_bar("hidden");
        assert!(!shell.show_titlebar && !shell.titlebar_overlay);
    }

    #[test]
    fn titlebar_overlay_retains_system_controls_only_when_requested() {
        let overlay = parse_shell_config(r#"{"window":{"titleBar":"overlay"}}"#);
        assert!(overlay.show_titlebar && overlay.titlebar_overlay);
        for mode in ["hidden", "system", "unknown"] {
            let config = parse_shell_config(&format!(r#"{{"window":{{"titleBar":"{mode}"}}}}"#));
            assert_eq!(config.show_titlebar, mode != "hidden");
            assert!(!config.titlebar_overlay);
        }
    }

    #[test]
    fn parse_shell_config_reads_metadata_and_falls_back_on_invalid_json() {
        let parsed = parse_shell_config(
            r#"{"name":"Receipts","width":900,"height":640,"window":{"titleBar":"hidden","startVisible":false}}"#,
        );
        assert_eq!(parsed.title, "Receipts");
        assert_eq!(parsed.width, 900.0);
        assert_eq!(parsed.height, 640.0);
        assert!(!parsed.show_titlebar);
        assert!(!parsed.start_visible);

        let fallback = parse_shell_config("not json");
        assert_eq!(fallback, ShellConfig::default());
    }

    #[test]
    fn embedded_standalone_paths_discover_macos_and_windows_layouts() {
        let root = temp_dir("layouts");

        // macOS .app layout
        let mac_exe = root.join("Demo.app/Contents/MacOS/Demo");
        fs::create_dir_all(mac_exe.parent().unwrap()).unwrap();
        let mac_res = root.join("Demo.app/Contents/Resources");
        fs::create_dir_all(mac_res.join("Bundle")).unwrap();
        fs::write(mac_res.join("Shell.json"), r#"{"name":"Demo"}"#).unwrap();
        let (shell, bundle) = embedded_standalone_paths(&mac_exe, true);
        assert_eq!(shell.as_deref(), Some(mac_res.join("Shell.json").as_path()));
        assert_eq!(bundle.as_deref(), Some(mac_res.join("Bundle").as_path()));

        // Windows standalone layout
        let win_dir = root.join("windows");
        fs::create_dir_all(win_dir.join("bundle")).unwrap();
        fs::write(win_dir.join("Shell.json"), r#"{"name":"DemoWin"}"#).unwrap();
        let win_exe = win_dir.join("DemoWin.exe");
        let (wshell, wbundle) = embedded_standalone_paths(&win_exe, false);
        assert_eq!(wshell.as_deref(), Some(win_dir.join("Shell.json").as_path()));
        assert_eq!(wbundle.as_deref(), Some(win_dir.join("bundle").as_path()));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resolve_bundle_path_follows_precedence_and_discovers_baked_frame() {
        let root = temp_dir("precedence");
        let embedded = root.join("embedded");
        let update = root.join("update");
        let dev = root.join("dev");
        for d in [&embedded, &update, &dev] {
            fs::create_dir_all(d).unwrap();
            fs::write(d.join("app.hbc"), b"hbc").unwrap();
        }
        fs::write(embedded.join("frame.baked"), b"baked").unwrap();

        // Embedded fallback when nothing else is set
        let (p, is_dev) = resolve_bundle_path("", None, None, Some(&embedded)).unwrap();
        assert_eq!(PathBuf::from(&p), embedded.join("app.hbc"));
        assert!(!is_dev);
        assert_eq!(discover_baked_in(&embedded), Some(embedded.join("frame.baked")));
        // A build with a manifest has a frame per screen: the host resolves which one.
        fs::write(update.join("frame.baked"), b"baked").unwrap();
        fs::write(update.join("manifest.json"), b"{}").unwrap();
        assert_eq!(discover_baked_in(&update), None);
        assert_eq!(baked_frame_in(&update), Some(update.join("frame.baked")));

        // OTA update overrides embedded, falls back if update dir lacks bundle
        let (p, is_dev) = resolve_bundle_path("", None, Some(&update), Some(&embedded)).unwrap();
        assert_eq!(PathBuf::from(&p), update.join("app.hbc"));
        assert!(!is_dev);

        let empty_update = root.join("empty-update");
        fs::create_dir_all(&empty_update).unwrap();
        let (p, _) = resolve_bundle_path("", None, Some(&empty_update), Some(&embedded)).unwrap();
        assert_eq!(PathBuf::from(&p), embedded.join("app.hbc"));

        // $BAKE_BUNDLE overrides update & embedded
        let (p, is_dev) = resolve_bundle_path("", Some(&dev), Some(&update), Some(&embedded)).unwrap();
        assert_eq!(PathBuf::from(&p), dev.join("app.hbc"));
        assert!(is_dev);

        // Explicit --bundle overrides everything
        let (p, is_dev) = resolve_bundle_path(
            &embedded.join("app.hbc").to_string_lossy(),
            Some(&dev),
            Some(&update),
            Some(&embedded),
        )
        .unwrap();
        assert_eq!(PathBuf::from(&p), embedded.join("app.hbc"));
        assert!(is_dev);

        let _ = fs::remove_dir_all(&root);
    }
}
