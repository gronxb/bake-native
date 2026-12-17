//! Automated GPUI desktop host verifier & headless E2E script driver (`bake_gpui_check`).
//!
//! Boots `BakeDesktopHost`, loads optional `.baked`, evaluates the bundle on Hermes (with optional
//! `--prelude <js>`), runs optional `--script <actions.json>` E2E steps (IME, cursor/selection,
//! clicks, scrolling, HTTP fetch/SSE streaming waits, async image waits, accessibility assertions,
//! and CSS transform assertions), builds a GPUI `SceneFrame`, and prints a JSON diagnostic summary.

use std::env;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::process;
use std::time::{Duration, Instant};

use bake_host_gpui::{BakeDesktopHost, PaintContent, SceneFrame};
use serde_json::{json, Value};

fn pump_once(host: &mut BakeDesktopHost) {
    let _ = host.drain_host_commands();
    let _ = host.tick_motion();
    let _ = host.flush_due_timers();
    let _ = host.flush_rafs();
    host.commit_current();
}

fn scene_contains_text(host: &mut BakeDesktopHost, w: f32, h: f32, dpr: f32, needle: &str) -> bool {
    if let Some(tree) = host.a11y_tree() {
        if tree.aggregate_text().contains(needle) {
            return true;
        }
    }
    let scene = host.build_scene(w, h, dpr);
    scene.records.iter().any(|r| match &r.content {
        PaintContent::Text { text, .. } => text.contains(needle),
        PaintContent::Control { value, placeholder, .. } => {
            value.contains(needle) || placeholder.contains(needle)
        }
        PaintContent::Header(hdr) => hdr.title.contains(needle),
        _ => false,
    })
}

fn run_script(
    host: &mut BakeDesktopHost,
    steps: &[Value],
    w: f32,
    h: f32,
    dpr: f32,
) -> Result<usize, String> {
    let mut executed = 0usize;
    for (idx, step) in steps.iter().enumerate() {
        let op = step
            .get("op")
            .and_then(|v| v.as_str())
            .ok_or_else(|| format!("step {idx}: missing string `op`"))?;
        match op {
            "wait" => {
                let ms = step.get("ms").and_then(|v| v.as_u64()).unwrap_or(50);
                let deadline = Instant::now() + Duration::from_millis(ms);
                while Instant::now() < deadline {
                    pump_once(host);
                    std::thread::sleep(Duration::from_millis(10));
                }
                pump_once(host);
            }
            "waitText" => {
                let needle = step
                    .get("text")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| format!("step {idx}: waitText needs `text`"))?;
                let timeout = step
                    .get("timeoutMs")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(5000);
                let deadline = Instant::now() + Duration::from_millis(timeout);
                let mut found = false;
                while Instant::now() < deadline {
                    pump_once(host);
                    if scene_contains_text(host, w, h, dpr, needle) {
                        found = true;
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(15));
                }
                if !found {
                    return Err(format!(
                        "step {idx}: waitText timed out waiting for {:?} (a11y={})",
                        needle,
                        host.a11y_tree_json()
                    ));
                }
            }
            "waitImages" => {
                let timeout = step
                    .get("timeoutMs")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(5000);
                pump_once(host);
                if !host.wait_for_pending_images(Duration::from_millis(timeout)) {
                    return Err(format!(
                        "step {idx}: waitImages timed out with {} pending",
                        host.pending_image_decodes()
                    ));
                }
                pump_once(host);
            }
            "click" => {
                pump_once(host);
                if let Some(tid) = step.get("testId").and_then(|v| v.as_str()) {
                    let tree = host
                        .a11y_tree()
                        .ok_or_else(|| format!("step {idx}: no a11y tree"))?;
                    let node = tree
                        .find_by_test_id(tid)
                        .ok_or_else(|| format!("step {idx}: click testId {tid:?} not found"))?;
                    let cx = node.frame.x + node.frame.w * 0.5;
                    let cy = node.frame.y + node.frame.h * 0.5;
                    host.handle_pointer_down(cx, cy);
                    host.handle_pointer_up(cx, cy);
                    host.handle_click(cx, cy);
                } else {
                    let x = step.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
                    let y = step.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
                    host.handle_pointer_down(x, y);
                    host.handle_pointer_up(x, y);
                    host.handle_click(x, y);
                }
                pump_once(host);
            }
            "focus" => {
                let tid = step
                    .get("testId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| format!("step {idx}: focus needs `testId`"))?;
                let tree = host
                    .a11y_tree()
                    .ok_or_else(|| format!("step {idx}: no a11y tree"))?;
                let node = tree
                    .find_by_test_id(tid)
                    .ok_or_else(|| format!("step {idx}: focus testId {tid:?} not found"))?;
                if !host.a11y_perform_action(node.node_key, "focus", None) {
                    return Err(format!("step {idx}: focus action failed on {tid:?}"));
                }
                pump_once(host);
            }
            "type" => {
                let text = step
                    .get("text")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| format!("step {idx}: type needs `text`"))?;
                if !host.insert_text_at_cursor(text) {
                    return Err(format!("step {idx}: insert_text_at_cursor failed (no focused text input?)"));
                }
                pump_once(host);
            }
            "imeMark" => {
                let text = step.get("text").and_then(|v| v.as_str()).unwrap_or("");
                if !host.ime_replace_and_mark_text_in_range(None, text, None) {
                    return Err(format!("step {idx}: imeMark failed"));
                }
                pump_once(host);
            }
            "imeCommit" => {
                let text = step.get("text").and_then(|v| v.as_str()).unwrap_or("");
                if !host.ime_replace_text_in_range(None, text) {
                    return Err(format!("step {idx}: imeCommit failed"));
                }
                pump_once(host);
            }
            "key" => {
                let key = step
                    .get("key")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| format!("step {idx}: key needs `key`"))?;
                let shift = step.get("shift").and_then(|v| v.as_bool()).unwrap_or(false);
                let ctrl = step.get("ctrl").and_then(|v| v.as_bool()).unwrap_or(false);
                let alt = step.get("alt").and_then(|v| v.as_bool()).unwrap_or(false);
                let meta = step.get("meta").and_then(|v| v.as_bool()).unwrap_or(false);
                host.handle_key_down_with_modifiers(key, shift, ctrl, alt, meta);
                pump_once(host);
            }
            "a11yAction" => {
                // The node: its `testId`, or its `role` and exact `name`.
                let by_role = step.get("role").and_then(|v| v.as_str());
                let tid = step
                    .get("testId")
                    .and_then(|v| v.as_str())
                    .or(by_role)
                    .ok_or_else(|| format!("step {idx}: a11yAction needs `testId` or `role`"))?;
                let action = step
                    .get("action")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| format!("step {idx}: a11yAction needs `action`"))?;
                let val = step.get("value").and_then(|v| v.as_str());
                let tree = host
                    .a11y_tree()
                    .ok_or_else(|| format!("step {idx}: no a11y tree"))?;
                let name = step.get("name").and_then(|v| v.as_str());
                let node = match by_role {
                    Some(role) => tree
                        .find_by_role(role, name)
                        .into_iter()
                        .find(|n| name.is_none_or(|name| n.label == name)),
                    None => tree.find_by_test_id(tid),
                }
                .ok_or_else(|| format!("step {idx}: a11yAction {tid:?} {name:?} not found"))?;
                if !host.a11y_perform_action(node.node_key, action, val) {
                    return Err(format!("step {idx}: a11yAction {action:?} failed on {tid:?}"));
                }
                pump_once(host);
            }
            "move" => {
                // A mouse move with no button down (hover: :hover, pointerover/enter/leave).
                let x = step.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
                let y = step.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
                host.handle_pointer_move(x, y, false);
                pump_once(host);
            }
            "exit" => {
                // The mouse leaves the window.
                host.handle_pointer_exit(-1.0, -1.0);
                pump_once(host);
            }
            "scroll" => {
                let x = step.get("x").and_then(|v| v.as_f64()).unwrap_or(w as f64 * 0.5) as f32;
                let y = step.get("y").and_then(|v| v.as_f64()).unwrap_or(h as f64 * 0.5) as f32;
                let dx = step.get("dx").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
                let dy = step.get("dy").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
                host.handle_scroll(x, y, dx, dy);
                pump_once(host);
            }
            "setEnv" => {
                let dark = step.get("dark").and_then(|v| v.as_bool()).unwrap_or(false);
                let env_dpr = step.get("dpr").and_then(|v| v.as_f64()).unwrap_or(dpr as f64) as f32;
                let locale = step.get("locale").and_then(|v| v.as_str()).unwrap_or("en-US");
                host.set_environment(dark, env_dpr, false, locale);
                pump_once(host);
            }
            "assertA11y" => {
                pump_once(host);
                let tid = step
                    .get("testId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| format!("step {idx}: assertA11y needs `testId`"))?;
                let tree = host
                    .a11y_tree()
                    .ok_or_else(|| format!("step {idx}: no a11y tree"))?;
                let node = tree
                    .find_by_test_id(tid)
                    .ok_or_else(|| format!("step {idx}: assertA11y testId {tid:?} not found"))?;
                if let Some(want_role) = step.get("role").and_then(|v| v.as_str()) {
                    if node.role != want_role {
                        return Err(format!(
                            "step {idx}: {tid} role expected {want_role:?}, got {:?}",
                            node.role
                        ));
                    }
                }
                if let Some(want_name) = step.get("nameContains").and_then(|v| v.as_str()) {
                    let text = node.aggregate_text();
                    if !node.label.contains(want_name) && !text.contains(want_name) {
                        return Err(format!(
                            "step {idx}: {tid} name/text expected to contain {want_name:?}, got label={:?} text={:?}",
                            node.label, text
                        ));
                    }
                }
                if let Some(want_val) = step.get("value").and_then(|v| v.as_str()) {
                    if node.value != want_val {
                        return Err(format!(
                            "step {idx}: {tid} value expected {want_val:?}, got {:?}",
                            node.value
                        ));
                    }
                }
                if let Some(want_live) = step.get("live").and_then(|v| v.as_str()) {
                    if node.live_region != Some(want_live) {
                        return Err(format!(
                            "step {idx}: {tid} live expected {want_live:?}, got {:?}",
                            node.live_region
                        ));
                    }
                }
                if let Some(want_exp) = step.get("expanded").and_then(|v| v.as_bool()) {
                    if node.expanded != Some(want_exp) {
                        return Err(format!(
                            "step {idx}: {tid} expanded expected {want_exp:?}, got {:?}",
                            node.expanded
                        ));
                    }
                }
                if let Some(want_foc) = step.get("focused").and_then(|v| v.as_bool()) {
                    if node.focused != want_foc {
                        return Err(format!(
                            "step {idx}: {tid} focused expected {want_foc}, got {}",
                            node.focused
                        ));
                    }
                }
            }
            "assertTransform" => {
                pump_once(host);
                let tid = step
                    .get("testId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| format!("step {idx}: assertTransform needs `testId`"))?;
                let tree = host
                    .a11y_tree()
                    .ok_or_else(|| format!("step {idx}: no a11y tree"))?;
                let node = tree
                    .find_by_test_id(tid)
                    .ok_or_else(|| format!("step {idx}: assertTransform testId {tid:?} not found"))?;
                let scene = host.build_scene(w, h, dpr);
                let rec = scene
                    .records
                    .iter()
                    .find(|r| (r.node_ptr as u64 & 0x0000_FFFF_FFFF_FFFF) == node.node_key)
                    .ok_or_else(|| format!("step {idx}: paint record not found for {tid:?}"))?;
                if let Some(want_rot) = step.get("rotated").and_then(|v| v.as_bool()) {
                    if rec.has_general_transform() != want_rot {
                        return Err(format!(
                            "step {idx}: {tid} rotated expected {want_rot}, transform={:?}",
                            rec.transform
                        ));
                    }
                }
                if let Some(want_scale) = step.get("scaled").and_then(|v| v.as_bool()) {
                    if rec.has_axis_scale() != want_scale {
                        return Err(format!(
                            "step {idx}: {tid} scaled expected {want_scale}, transform={:?}",
                            rec.transform
                        ));
                    }
                }
            }
            "assertAnnouncement" => {
                let needle = step
                    .get("contains")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| format!("step {idx}: assertAnnouncement needs `contains`"))?;
                if !host
                    .a11y_announcements()
                    .iter()
                    .any(|a| a.text.contains(needle))
                {
                    return Err(format!(
                        "step {idx}: no a11y announcement containing {:?}, got {:?}",
                        needle,
                        host.a11y_announcements()
                    ));
                }
            }
            other => return Err(format!("step {idx}: unknown op {other:?}")),
        }
        executed += 1;
    }
    Ok(executed)
}

fn scene_summary(scene: &SceneFrame) -> Vec<Value> {
    scene
        .records
        .iter()
        .map(|r| {
            let kind = match &r.content {
                PaintContent::Box => "box",
                PaintContent::Text { .. } => "text",
                PaintContent::Chart { .. } => "chart",
                PaintContent::Svg { .. } => "svg",
                PaintContent::Image { .. } => "image",
                PaintContent::Control { .. } => "control",
                PaintContent::Header(_) => "header",
                PaintContent::TabBar(_) => "tabbar",
                PaintContent::Canvas(_) => "canvas",
                PaintContent::Custom { .. } => "custom",
            };
            let aabb = r.world_aabb();
            json!({
                "kind": kind,
                "rect": [aabb.x, aabb.y, aabb.w, aabb.h],
                "rotated": r.has_general_transform(),
                "scaled": r.has_axis_scale(),
            })
        })
        .collect()
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let mut bundle_path = String::new();
    let mut baked_path: Option<String> = None;
    let mut prelude_js: Option<String> = None;
    let mut script_path: Option<String> = None;
    let mut include_a11y = false;
    let mut include_layout = false;
    let mut include_scene = false;
    let mut wait_images = false;
    let mut dark = false;
    let mut font_family: Option<String> = None;
    let mut actions_json: Option<String> = None;
    let mut width = 412.0f32;
    let mut height = 915.0f32;
    let mut dpr = 2.0f32;
    let mut font_scale: Option<f32> = None;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--bundle" if i + 1 < args.len() => {
                bundle_path = args[i + 1].clone();
                i += 2;
            }
            "--baked" if i + 1 < args.len() => {
                baked_path = Some(args[i + 1].clone());
                i += 2;
            }
            "--prelude" if i + 1 < args.len() => {
                prelude_js = Some(args[i + 1].clone());
                i += 2;
            }
            "--script" if i + 1 < args.len() => {
                script_path = Some(args[i + 1].clone());
                i += 2;
            }
            "--a11y" => {
                include_a11y = true;
                i += 1;
            }
            "--layout" => {
                include_layout = true;
                i += 1;
            }
            "--font" if i + 1 < args.len() => {
                font_family = Some(args[i + 1].clone());
                i += 2;
            }
            "--actions" if i + 1 < args.len() => {
                actions_json = Some(args[i + 1].clone());
                i += 2;
            }
            "--scene" => {
                include_scene = true;
                i += 1;
            }
            "--wait-images" => {
                wait_images = true;
                i += 1;
            }
            "--dark" => {
                dark = true;
                i += 1;
            }
            "--width" if i + 1 < args.len() => {
                width = args[i + 1].parse().unwrap_or(412.0);
                i += 2;
            }
            "--height" if i + 1 < args.len() => {
                height = args[i + 1].parse().unwrap_or(915.0);
                i += 2;
            }
            "--dpr" if i + 1 < args.len() => {
                dpr = args[i + 1].parse().unwrap_or(2.0);
                i += 2;
            }
            "--font-scale" if i + 1 < args.len() => {
                font_scale = bake_host_gpui::font_scale::parse_font_scale_str(&args[i + 1]).or(font_scale);
                i += 2;
            }
            other if bundle_path.is_empty() && !other.starts_with("--") => {
                bundle_path = other.to_owned();
                i += 1;
            }
            _ => i += 1,
        }
    }

    if bundle_path.is_empty() {
        eprintln!(
            "usage: bake_gpui_check --bundle <app.hbc|app.js> [--baked <frame.baked>] [--prelude <js>] [--script <actions.json|->] [--a11y] [--scene] [--wait-images] [--dark]"
        );
        process::exit(2);
    }

    let bundle_bytes = fs::read(&bundle_path).unwrap_or_else(|e| {
        eprintln!("failed to read bundle: {e}");
        process::exit(1);
    });

    let mut host = BakeDesktopHost::new(width, height, dpr);
    if let Some(font) = &font_family {
        host.set_default_font_family(Some(font.clone()), true);
    }
    host.set_environment(dark, dpr, false, "en-US");
    host.set_font_scale(bake_host_gpui::font_scale::resolve_font_scale(font_scale));
    if let Some(dir) = Path::new(&bundle_path)
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
    {
        host.set_bundle_dir(Some(dir.to_path_buf()));
        host.try_load_sibling_css(dir);
    }
    if let Some(bp) = &baked_path {
        let baked_bytes = fs::read(bp).unwrap_or_else(|e| {
            eprintln!("failed to read baked: {e}");
            process::exit(1);
        });
        host.load_baked_first_frame(&baked_bytes, Some(&bundle_bytes))
            .unwrap_or_else(|e| {
                eprintln!("baked load failed: {e:?}");
                process::exit(1);
            });
    }

    host.boot_hermes_with_prelude(prelude_js.as_deref(), &bundle_bytes, &bundle_path)
        .unwrap_or_else(|e| {
            eprintln!("hermes eval failed: {e}");
            process::exit(1);
        });

    if wait_images {
        host.wait_for_pending_images(Duration::from_secs(5));
    }

    let mut steps_executed = 0usize;
    if let Some(sp) = &script_path {
        let raw = if sp == "-" {
            let mut s = String::new();
            std::io::stdin().read_to_string(&mut s).unwrap_or_else(|e| {
                eprintln!("failed to read script stdin: {e}");
                process::exit(1);
            });
            s
        } else {
            fs::read_to_string(sp).unwrap_or_else(|e| {
                eprintln!("failed to read script {sp}: {e}");
                process::exit(1);
            })
        };
        let steps: Vec<Value> = serde_json::from_str(&raw).unwrap_or_else(|e| {
            eprintln!("invalid script JSON: {e}");
            process::exit(1);
        });
        steps_executed = run_script(&mut host, &steps, width, height, dpr).unwrap_or_else(|e| {
            eprintln!("FAIL: {e}");
            print_logs(&host);
            process::exit(1);
        });
    }

    if let Some(raw_actions) = &actions_json {
        let acts: Vec<Value> = serde_json::from_str(raw_actions).unwrap_or_else(|e| {
            eprintln!("invalid --actions JSON: {e}");
            process::exit(1);
        });
        for act in &acts {
            let res = if let Some(t) = act.get("tap").and_then(|v| v.as_str()) {
                host.run_test_action("tap", Some(t), None)
            } else if let Some(t) = act.get("focus").and_then(|v| v.as_str()) {
                host.run_test_action("focus", Some(t), None)
            } else if let Some(t) = act.get("fill").and_then(|v| v.as_str()) {
                host.run_test_action("fill", Some(t), act.get("value").and_then(|v| v.as_str()))
            } else if let Some(k) = act.get("key").and_then(|v| v.as_str()) {
                host.run_test_action("key", None, Some(k))
            } else {
                Err(format!("unknown --actions entry: {act}"))
            };
            if let Err(e) = res {
                eprintln!("FAIL action: {e}");
                process::exit(1);
            }
            pump_once(&mut host);
        }
    }

    let scene = host.build_scene(width, height, dpr);
    let stats = host.last_commit_stats();

    let mut out = json!({
        "ok": true,
        "platform": bake_host_gpui::platform::platform_os_name(),
        "bakedLoaded": host.baked_loaded,
        "viewsBeforeHermes": host.views_before_hermes,
        "viewsCreatedOnAdopt": host.views_created_on_adopt,
        "sceneRecords": scene.records.len(),
        "layoutMs": (stats.layout_ms * 10000.0).round() / 10000.0,
    });
    if script_path.is_some() {
        out["stepsExecuted"] = json!(steps_executed);
    }
    if include_a11y {
        out["a11y"] = host
            .a11y_tree()
            .map(|t| t.to_json_value())
            .unwrap_or(Value::Null);
        out["announcements"] = json!(
            host.a11y_announcements()
                .iter()
                .map(|a| json!({
                    "politeness": a.politeness,
                    "text": a.text,
                    "testId": a.test_id,
                }))
                .collect::<Vec<_>>()
        );
    }
    if include_layout {
        out["tree"] = serde_json::from_str(&host.layout_dump_json()).unwrap_or(Value::Null);
    }
    if include_scene {
        out["scene"] = Value::Array(scene_summary(&scene));
    }

    println!("{out}");
    print_logs(&host);

    if host.baked_loaded && host.views_created_on_adopt != 0 {
        eprintln!(
            "FAIL: expected viewsCreatedOnAdopt == 0, got {}",
            host.views_created_on_adopt
        );
        process::exit(1);
    }
}

/// The bundle's console output (errors a script step ran into, for one), on stderr.
fn print_logs(host: &BakeDesktopHost) {
    for (level, message) in host.logs() {
        eprintln!("console[{level}]: {message}");
    }
}
