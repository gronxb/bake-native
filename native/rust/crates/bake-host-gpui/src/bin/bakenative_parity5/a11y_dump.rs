//! Headless `--a11y-only` parity5 runner and accessibility tree serialization helpers.

use std::time::Duration;

use bake_host_gpui::a11y::DesktopA11yNode;
use bake_host_gpui::BakeDesktopHost;
use serde_json::{json, Value};

use crate::cli::{run_action, Args};

pub(crate) fn flatten_host(n: &DesktopA11yNode, out: &mut Vec<Value>) {
    out.push(json!({
        "id": n.node_key,
        "role": n.role,
        "name": n.label,
        "testId": n.test_id,
        "children": n.children.iter().map(|c| c.node_key).collect::<Vec<_>>(),
    }));
    for c in &n.children {
        flatten_host(c, out);
    }
}

pub(crate) fn with_ids(n: &DesktopA11yNode) -> Value {
    let mut v = n.to_json_value();
    if let Some(m) = v.as_object_mut() {
        m.insert("id".into(), json!(n.node_key));
        m.insert(
            "children".into(),
            Value::Array(n.children.iter().map(with_ids).collect()),
        );
    }
    v
}

pub(crate) fn build_a11y_payload(tree: Option<&DesktopA11yNode>) -> Value {
    let mut flat = Vec::new();
    let root_val = if let Some(t) = tree {
        flatten_host(t, &mut flat);
        with_ids(t)
    } else {
        json!({ "id": 0, "role": "generic", "name": "", "children": [] })
    };
    json!({
        "core": { "root": root_val },
        "host": flat,
    })
}

pub(crate) fn run_a11y_only(args: &Args, hbc_bytes: &[u8], baked_bytes: Option<&[u8]>) {
    let mut host = BakeDesktopHost::new(args.width, args.height, 1.0);
    host.set_bundle_dir(Some(args.bundle.clone()));
    host.set_default_font_family(Some(args.font.clone()), true);
    host.set_environment(args.scheme == "dark", 1.0, false, "en-US");
    host.set_viewport(args.width, args.height, 1.0);
    host.set_external_chrome(true, true);
    host.try_load_sibling_css(&args.bundle);
    if let Some(baked) = baked_bytes {
        let _ = host.load_baked_first_frame(baked, Some(hbc_bytes));
    }
    let source_url = args.bundle.join("app.hbc").to_string_lossy().into_owned();
    if let Err(e) = host.boot_hermes_and_eval(hbc_bytes, &source_url) {
        eprintln!("bakenative-parity5 --a11y-only: boot_hermes failed: {e}");
        std::process::exit(1);
    }
    // Drain deferred lazy-chunk hydration timers (baked-tree bootloaders schedule
    // `setTimeout(wake, 1)` so the main chunk loads on the next tick) and post-hydration
    // RAF/layout passes before dumping the a11y tree.
    for _ in 0..8 {
        host.drain_host_commands();
        let timers = host.flush_due_timers();
        let rafs = host.flush_rafs();
        host.commit_current();
        if timers > 0 || rafs > 0 || host.has_pending_rafs() {
            continue;
        }
        if let Some(ms) = host.ms_until_next_timer() {
            if ms <= 50.0 {
                std::thread::sleep(Duration::from_millis((ms.ceil() as u64).max(1) + 1));
                continue;
            }
        }
        break;
    }
    for act in &args.actions {
        if let Err(e) = run_action(&mut host, act, false) {
            eprintln!("bakenative-parity5 --a11y-only action error: {e}");
        }
        host.flush_due_timers();
        host.flush_rafs();
        host.commit_current();
    }
    let tree = host.a11y_tree();
    let mut payload = build_a11y_payload(tree.as_ref());
    // `core` and `host` are both this host's tree. This is the core's own, before any host.
    payload["coreTree"] = serde_json::from_str(&host.core_a11y_json()).unwrap_or(Value::Null);
    let p = args.out.join("a11y.json");
    if let Err(e) = std::fs::write(&p, serde_json::to_string_pretty(&payload).unwrap_or_default()) {
        eprintln!("bakenative-parity5 --a11y-only: write {}: {e}", p.display());
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_a11y_payload_handles_empty_tree() {
        let payload = build_a11y_payload(None);
        assert_eq!(payload["core"]["root"]["role"], "generic");
        assert_eq!(payload["host"].as_array().unwrap().len(), 0);
    }
}
