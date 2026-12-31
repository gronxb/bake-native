//! Headless Hermes + bake-core verification CLI (`bake-headless`).
//! Runs a `.baked` first frame (optional or manifest-resolved by `--screen`) + `.hbc`/`.js`
//! bundle on real Hermes and prints JSON stats.
//!
//! Usage:
//!   bake-headless --bundle <app.hbc|app.js> [--baked <frame.baked>] [--screen <name>]
//!                 [--params <json>] [--width 390] [--height 844]

#![allow(unsafe_op_in_unsafe_fn)]

#[path = "bake_headless/env.rs"]
mod env;
#[path = "bake_headless/host.rs"]
mod host;

use env::HeadlessEnv;
use host::HeadlessHost;
use std::fs;
use std::path::Path;
use std::time::Instant;

use bake_core::baked::{compute_hbc_identity, load_baked_with_params};
use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::screen::{
    build_frame_params, filter_screen_params, params_to_json, parse_screen_params_json, resolve_screen,
};
use bake_jsi::{BakeRuntime, JsiValue};

fn json_opt_str(v: Option<&str>) -> String {
    match v {
        None => "null".to_string(),
        Some(s) => {
            let mut out = String::with_capacity(s.len() + 2);
            out.push('"');
            for ch in s.chars() {
                match ch {
                    '"' => out.push_str("\\\""),
                    '\\' => out.push_str("\\\\"),
                    '\n' => out.push_str("\\n"),
                    '\r' => out.push_str("\\r"),
                    '\t' => out.push_str("\\t"),
                    c => out.push(c),
                }
            }
            out.push('"');
            out
        }
    }
}

fn json_str_array(items: &[String]) -> String {
    let mut out = String::from("[");
    for (idx, s) in items.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        out.push_str(&json_opt_str(Some(s.as_str())));
    }
    out.push(']');
    out
}

fn find_node_by_testid(root: *mut Node, target: &str) -> Option<*mut Node> {
    if root.is_null() {
        return None;
    }
    let node = unsafe { &*root };
    if node.get_attr("data-testid") == Some(target) {
        return Some(root);
    }
    for &child in &node.children {
        if let Some(found) = find_node_by_testid(child, target) {
            return Some(found);
        }
    }
    None
}

fn find_pressable_by_text(root: *mut Node, target: &str) -> Option<*mut Node> {
    if root.is_null() {
        return None;
    }
    let node = unsafe { &*root };
    if node.text.as_deref() == Some(target) {
        let mut cur = root;
        while !cur.is_null() {
            let n = unsafe { &*cur };
            if n.handlers != 0 {
                return Some(cur);
            }
            cur = n.parent;
        }
        return Some(root);
    }
    for &child in &node.children {
        if let Some(found) = find_pressable_by_text(child, target) {
            return Some(found);
        }
    }
    None
}

fn collect_all_texts(root: *mut Node, out: &mut Vec<String>) {
    if root.is_null() {
        return;
    }
    let node = unsafe { &*root };
    if let Some(ref t) = node.text {
        if !t.is_empty() {
            out.push(t.to_string());
        }
    }
    for &child in &node.children {
        collect_all_texts(child, out);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut bundle_path: Option<String> = None;
    let mut baked_path: Option<String> = None;
    let mut explicit_screen: Option<String> = None;
    let mut saved_group_arg: Option<String> = None;
    let mut params_arg: Option<String> = None;
    let mut tap_testid: Option<String> = None;
    let mut tap_text: Option<String> = None;
    let mut second_tap = false;
    let mut advance_ms: f64 = 0.0;
    let mut post_tap_advance_ms: f64 = 0.0;
    let mut width: f32 = 390.0;
    let mut height: f32 = 844.0;
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--bundle" if i + 1 < args.len() => {
                bundle_path = Some(args[i + 1].clone());
                i += 2;
            }
            "--baked" if i + 1 < args.len() => {
                baked_path = Some(args[i + 1].clone());
                i += 2;
            }
            "--screen" if i + 1 < args.len() => {
                explicit_screen = Some(args[i + 1].clone());
                i += 2;
            }
            "--group" if i + 1 < args.len() => {
                saved_group_arg = Some(args[i + 1].clone());
                i += 2;
            }
            "--params" if i + 1 < args.len() => {
                params_arg = Some(args[i + 1].clone());
                i += 2;
            }
            "--tap-testid" if i + 1 < args.len() => {
                tap_testid = Some(args[i + 1].clone());
                i += 2;
            }
            "--tap-text" if i + 1 < args.len() => {
                tap_text = Some(args[i + 1].clone());
                i += 2;
            }
            "--second-tap" => {
                second_tap = true;
                i += 1;
            }
            "--advance-ms" if i + 1 < args.len() => {
                advance_ms = args[i + 1].parse().unwrap_or(0.0);
                i += 2;
            }
            "--post-tap-advance-ms" if i + 1 < args.len() => {
                post_tap_advance_ms = args[i + 1].parse().unwrap_or(0.0);
                i += 2;
            }
            "--width" if i + 1 < args.len() => {
                width = args[i + 1].parse().unwrap_or(390.0);
                i += 2;
            }
            "--height" if i + 1 < args.len() => {
                height = args[i + 1].parse().unwrap_or(844.0);
                i += 2;
            }
            _ => i += 1,
        }
    }

    let Some(bundle_path) = bundle_path else {
        eprintln!(
            "Usage: bake-headless --bundle <path> [--baked <path>] [--screen <name>] [--params <json>] [--width N] [--height N]"
        );
        std::process::exit(2);
    };

    let bundle_bytes = fs::read(&bundle_path).expect("failed to read bundle");
    let hbc_id = compute_hbc_identity(&bundle_bytes);
    let bundle_dir = Path::new(&bundle_path).parent();

    let parsed_params = params_arg
        .as_deref()
        .map(parse_screen_params_json)
        .unwrap_or_default();

    let origin = Instant::now();
    let mut env = HeadlessEnv::new(bundle_dir, origin);
    env.record_instant("process_start", "lifecycle", 1, None);
    let mut doc = Doc::new_with_host(HeadlessHost::new(), HeadlessHost::ROOT);
    let mut baked_loaded = false;
    let mut resolved_screen: Option<String> = explicit_screen.clone();
    let mut resolved_group: Option<String> = saved_group_arg.clone();
    let mut effective_params: Vec<(String, String)> =
        filter_screen_params(&parsed_params, explicit_screen.is_some(), None);

    let effective_baked_path: Option<std::path::PathBuf> = if let Some(bp) = baked_path {
        Some(std::path::PathBuf::from(bp))
    } else if explicit_screen.is_some()
        || saved_group_arg.is_some()
        || bundle_dir.is_some_and(|d| d.join("manifest.json").is_file())
    {
        let manifest_json = bundle_dir
            .and_then(|d| fs::read_to_string(d.join("manifest.json")).ok());
        let resolved = resolve_screen(
            explicit_screen.as_deref(),
            saved_group_arg.as_deref(),
            manifest_json.as_deref(),
            Default::default(),
        );
        effective_params = build_frame_params(&resolved, &parsed_params);
        resolved_screen = resolved.screen;
        resolved_group = resolved.group;
        if let Some(err) = resolved.error {
            eprintln!("screen frame withheld (fail-closed): {:?}", err);
        }
        match (bundle_dir, resolved.frame_rel_path) {
            (Some(dir), Some(rel)) => Some(dir.join(rel)),
            _ => None,
        }
    } else {
        None
    };

    let params_json: Option<String> = if effective_params.is_empty() {
        None
    } else {
        Some(params_to_json(&effective_params))
    };

    let mut baked_commit_ms = 0.0f64;
    if let Some(bp) = effective_baked_path {
        let t_baked = Instant::now();
        let t_baked_us = env.now_us();
        match fs::read(&bp) {
            Ok(baked_bytes) => {
                let expected = if bundle_bytes.len() >= 20 { Some(hbc_id) } else { None };
                match load_baked_with_params(&mut doc, &baked_bytes, expected, params_json.as_deref()) {
                    Ok(_) => {
                        baked_loaded = true;
                        unsafe { doc.commit(width, height) };
                        baked_commit_ms = t_baked.elapsed().as_secs_f64() * 1000.0;
                        let dur_us = env.now_us().saturating_sub(t_baked_us);
                        let views0 = doc.host.views_created;
                        env.record_span(
                            "snapshot_decode_commit",
                            "baked",
                            1,
                            t_baked_us,
                            dur_us,
                            Some(format!("{{\"bakedLoaded\":true,\"viewsBeforeHermes\":{}}}", views0)),
                        );
                        env.record_instant("first_content", "render", 1, None);
                    }
                    Err(err) => {
                        eprintln!("baked refused (fail-closed): {:?}", err);
                    }
                }
            }
            Err(err) => {
                eprintln!("baked missing (fail-closed): {} ({})", bp.display(), err);
            }
        }
    }

    // Auto-load sibling app.css when no baked snapshot was loaded.
    if !baked_loaded {
        if let Some(dir) = bundle_dir {
            if let Ok(css) = fs::read_to_string(dir.join("app.css")) {
                if !css.trim().is_empty() {
                    unsafe { doc.load_stylesheet(&css) };
                }
            }
        }
    }

    let views_before_hermes = doc.host.finish_frame0();
    let t_hermes = Instant::now();
    let t_hermes_us = env.now_us();
    let jsi_env = env.callbacks();
    let rt = unsafe { BakeRuntime::new(&mut *doc, &jsi_env, width, height, 2.0) };
    let hermes_init_ms = t_hermes.elapsed().as_secs_f64() * 1000.0;
    let hermes_dur_us = env.now_us().saturating_sub(t_hermes_us);
    env.record_span("hermes_init", "hermes", 2, t_hermes_us, hermes_dur_us, None);
    if let Some(ref s) = resolved_screen {
        rt.set_screen(Some(s));
    }
    if let Some(ref g) = resolved_group {
        rt.set_screen_group(Some(g));
    }
    if !effective_params.is_empty() {
        let params_val = JsiValue::Object(
            effective_params
                .iter()
                .map(|(k, v)| (k.clone(), JsiValue::String(v.clone())))
                .collect(),
        );
        rt.set_screen_params(Some(&params_val));
    }
    let t_eval = Instant::now();
    let t_eval_us = env.now_us();
    if let Err(err) = rt.eval_bundle(&bundle_bytes, &bundle_path) {
        eprintln!("JS error: {err}");
        std::process::exit(1);
    }
    let eval_bundle_ms = t_eval.elapsed().as_secs_f64() * 1000.0;
    let eval_dur_us = env.now_us().saturating_sub(t_eval_us);
    env.record_span(
        "boot_eval",
        "hermes",
        2,
        t_eval_us,
        eval_dur_us,
        Some(format!("{{\"bundleBytes\":{}}}", bundle_bytes.len())),
    );

    // Drain any immediate timers (delay <= 0 ms) scheduled during boot/hydration.
    // Delayed timers (e.g. --resumable-idle pre-wake) remain pending until --advance-ms.
    for _ in 0..16 {
        let mut due: Vec<u32> = Vec::new();
        env.timers.retain(|&(tid, delay)| {
            if delay <= 0.0 {
                due.push(tid);
                false
            } else {
                true
            }
        });
        if due.is_empty() {
            break;
        }
        for tid in due {
            rt.fire_timer(tid);
        }
    }
    let t_commit = Instant::now();
    let t_commit_us = env.now_us();
    let stats = unsafe { doc.commit(width, height) };
    let post_commit_ms = t_commit.elapsed().as_secs_f64() * 1000.0;
    let post_commit_dur_us = env.now_us().saturating_sub(t_commit_us);
    let views_created_on_adopt = doc.host.views_created.saturating_sub(views_before_hermes);
    let js_ready_ms = hermes_init_ms + eval_bundle_ms + post_commit_ms;
    let chunks_loaded_on_boot = env.chunks_loaded.len();
    env.record_span(
        "adopt_commit",
        "hermes",
        1,
        t_commit_us,
        post_commit_dur_us,
        Some(format!("{{\"viewsCreatedOnAdopt\":{}}}", views_created_on_adopt)),
    );
    env.record_instant(
        "js_ready",
        "hermes",
        2,
        Some(format!(
            "{{\"jsReadyMs\":{:.3},\"viewsCreatedOnAdopt\":{},\"chunksLoadedOnBoot\":{}}}",
            js_ready_ms, views_created_on_adopt, chunks_loaded_on_boot
        )),
    );

    let mut idle_wake_ms = 0.0f64;
    let mut views_created_on_idle_adopt = 0u32;
    let mut post_idle_texts: Vec<String> = Vec::new();
    if advance_ms > 0.0 {
        let views_before_idle = doc.host.views_created;
        let t_idle = Instant::now();
        let t_idle_us = env.now_us();
        for _ in 0..16 {
            let mut due: Vec<u32> = Vec::new();
            env.timers.retain(|&(tid, delay)| {
                if delay <= advance_ms {
                    due.push(tid);
                    false
                } else {
                    true
                }
            });
            if due.is_empty() {
                break;
            }
            for tid in due {
                rt.fire_timer(tid);
            }
        }
        unsafe { doc.commit(width, height) };
        idle_wake_ms = t_idle.elapsed().as_secs_f64() * 1000.0;
        let idle_dur_us = env.now_us().saturating_sub(t_idle_us);
        views_created_on_idle_adopt = doc.host.views_created.saturating_sub(views_before_idle);
        let chunks_after_idle = env.chunks_loaded.len();
        env.record_span(
            "idle_wake",
            "hermes",
            2,
            t_idle_us,
            idle_dur_us,
            Some(format!(
                "{{\"viewsCreatedOnIdleAdopt\":{},\"chunksLoadedAfterIdle\":{}}}",
                views_created_on_idle_adopt, chunks_after_idle
            )),
        );
        collect_all_texts(doc.root, &mut post_idle_texts);
    }
    let chunks_loaded_after_idle = env.chunks_loaded.len();

    let mut tap_handled = false;
    let mut interaction_ms = 0.0f64;
    let mut second_interaction_ms: Option<f64> = None;
    let mut post_tap_texts: Vec<String> = Vec::new();
    let tap_target = tap_testid
        .as_deref()
        .and_then(|tid| find_node_by_testid(doc.root, tid))
        .or_else(|| tap_text.as_deref().and_then(|txt| find_pressable_by_text(doc.root, txt)));
    if let Some(node_ptr) = tap_target {
        let t_tap = Instant::now();
        let t_tap_us = env.now_us();
        env.record_instant("first_user_input", "interaction", 1, None);
        tap_handled = rt.dispatch_event(node_ptr, "press", 0.0, None);
        for _ in 0..16 {
            let mut due: Vec<u32> = Vec::new();
            env.timers.retain(|&(tid, delay)| {
                if delay <= post_tap_advance_ms {
                    due.push(tid);
                    false
                } else {
                    true
                }
            });
            if due.is_empty() {
                break;
            }
            for tid in due {
                rt.fire_timer(tid);
            }
        }
        unsafe { doc.commit(width, height) };
        interaction_ms = t_tap.elapsed().as_secs_f64() * 1000.0;
        let tap_dur_us = env.now_us().saturating_sub(t_tap_us);
        let chunks_after_tap = env.chunks_loaded.len();
        env.record_span(
            "handler_exec",
            "interaction",
            2,
            t_tap_us,
            tap_dur_us,
            Some(format!(
                "{{\"tapHandled\":{},\"chunksLoadedAfterTap\":{}}}",
                tap_handled, chunks_after_tap
            )),
        );
        env.record_instant(
            "first_interaction_presented",
            "interaction",
            1,
            Some(format!("{{\"interactionMs\":{:.3},\"tapHandled\":{}}}", interaction_ms, tap_handled)),
        );
        collect_all_texts(doc.root, &mut post_tap_texts);

        if second_tap {
            let second_target = tap_testid
                .as_deref()
                .and_then(|tid| find_node_by_testid(doc.root, tid))
                .or_else(|| tap_text.as_deref().and_then(|txt| find_pressable_by_text(doc.root, txt)));
            if let Some(node2) = second_target {
                let t_tap2 = Instant::now();
                let t_tap2_us = env.now_us();
                env.record_instant("second_user_input", "interaction", 1, None);
                let _ = rt.dispatch_event(node2, "press", 0.0, None);
                unsafe { doc.commit(width, height) };
                let ms2 = t_tap2.elapsed().as_secs_f64() * 1000.0;
                let dur2_us = env.now_us().saturating_sub(t_tap2_us);
                second_interaction_ms = Some(ms2);
                env.record_span("second_handler_exec", "interaction", 2, t_tap2_us, dur2_us, None);
                env.record_instant(
                    "second_interaction_presented",
                    "interaction",
                    1,
                    Some(format!("{{\"secondTapLatencyMs\":{:.3}}}", ms2)),
                );
            }
        }
    }
    let chunks_loaded_after_tap = env.chunks_loaded.len();
    let pending_timers_after_tap = env.timers.len();
    let second_ms_json = match second_interaction_ms {
        Some(v) => format!("{:.3}", v),
        None => "null".to_string(),
    };

    println!(
        "{{\"bakedLoaded\":{},\"viewsBeforeHermes\":{},\"viewsCreatedOnAdopt\":{},\"viewsCreatedOnIdleAdopt\":{},\"liveNodes\":{},\"layoutMs\":{:.3},\"logs\":{},\"resolvedScreen\":{},\"resolvedGroup\":{},\"savedGroup\":{},\"frame0Images\":{},\"frame0Texts\":{},\"bundleBytes\":{},\"bakedCommitMs\":{:.3},\"hermesInitMs\":{:.3},\"evalBundleMs\":{:.3},\"postCommitMs\":{:.3},\"jsReadyMs\":{:.3},\"idleWakeMs\":{:.3},\"postIdleTexts\":{},\"tapHandled\":{},\"interactionMs\":{:.3},\"secondInteractionMs\":{},\"postTapTexts\":{},\"chunksLoadedOnBoot\":{},\"chunksLoadedAfterIdle\":{},\"chunksLoadedAfterTap\":{},\"pendingTimersAfterTap\":{},\"chunksLoaded\":{},\"traceEvents\":{}}}",
        baked_loaded,
        views_before_hermes,
        views_created_on_adopt,
        views_created_on_idle_adopt,
        doc.live_nodes,
        stats.layout_ms,
        env.logs.len(),
        json_opt_str(resolved_screen.as_deref()),
        json_opt_str(resolved_group.as_deref()),
        json_opt_str(env.saved_group.as_deref()),
        json_str_array(&doc.host.frame0_images),
        json_str_array(&doc.host.frame0_texts),
        bundle_bytes.len(),
        baked_commit_ms,
        hermes_init_ms,
        eval_bundle_ms,
        post_commit_ms,
        js_ready_ms,
        idle_wake_ms,
        json_str_array(&post_idle_texts),
        tap_handled,
        interaction_ms,
        second_ms_json,
        json_str_array(&post_tap_texts),
        chunks_loaded_on_boot,
        chunks_loaded_after_idle,
        chunks_loaded_after_tap,
        pending_timers_after_tap,
        json_str_array(&env.chunks_loaded),
        env.trace_json()
    );

    drop(rt);
}
