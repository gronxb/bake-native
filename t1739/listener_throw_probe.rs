//! Presses a checkbox on the real bridge, and prints for each row what the host got and what the page did.
use std::cell::RefCell;
use std::ffi::{CStr, c_char, c_int, c_void};

use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC, JsiValue};

type Log = RefCell<Vec<(c_int, String)>>;

unsafe extern "C" fn log(ctx: *mut c_void, level: c_int, text: *const c_char) {
    unsafe {
        let text = CStr::from_ptr(text).to_string_lossy().into_owned();
        let log = &*ctx.cast::<Log>();
        log.borrow_mut().push((level, text));
    }
}

#[test]
fn rows() {
    let bundle = std::fs::read(std::env::var("PROBE_BUNDLE").unwrap()).unwrap();
    for index in 0.. {
        let seen = Box::new(Log::default());
        let env = JsiEnvC {
            ctx: std::ptr::from_ref(&*seen).cast_mut().cast(),
            console_log: Some(log),
            ..Default::default()
        };
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let doc: *mut Doc<MockHostConfig> = &mut *doc;
        let rt = unsafe { BakeRuntime::new(doc, &env, 320., 480., 1.) };
        rt.eval_bundle(&bundle, "app.hbc").unwrap();
        let eval = |code: &str| rt.eval_bundle(code.as_bytes(), "probe.js").unwrap();
        let count = |what: &str| seen.borrow().iter().filter(|(_, m)| m == what).count();
        eval(&format!("start({index})"));
        let first = seen.borrow().last().unwrap().1.clone();
        let Some(via) = first.strip_prefix("via ") else {
            assert_eq!(first, "end");
            assert_eq!(index, 37);
            return;
        };
        let [label, checkbox] = unsafe {
            let page = &*doc;
            let root = &*page.root;
            let parent = &*root.children[0];
            [root.children[1], parent.children[0]]
        };
        let (mut sent, mut on_time) = (0, true);
        let mut send = |node, kind: &str, payload: f64, extra: JsiValue| {
            sent += 1;
            let bits = rt.dispatch_event_flags(node, kind, payload, Some(&extra));
            // Before the host goes on: one microtask for each listener.
            on_time &= count("micro") == count("listener");
            bits
        };
        let text = |t: &str| JsiValue::String(t.into());
        let bits = match via {
            "key" => send(checkbox, "keydown", 32., JsiValue::Object(vec![("key".into(), text(" "))])),
            "self" => {
                eval("show(true)");
                let on = JsiValue::Object(vec![("checked".into(), JsiValue::Bool(true))]);
                let bits = send(checkbox, "press", 1., on);
                if bits & 2 != 0 {
                    eval("show(false)");
                } else {
                    send(checkbox, "input", 1., text("true"));
                    send(checkbox, "change", 1., text("true"));
                }
                bits
            }
            _ => send(label, "press", 0., text("")),
        };
        eval("report()");
        let seen = seen.borrow();
        // A microtask that was late can write its line after the row.
        let row = seen.iter().rev().find_map(|(_, m)| m.strip_prefix("row {")).unwrap();
        let errors: Vec<_> = seen.iter().filter(|(level, _)| *level == 2).collect();
        // The first line, and whether a place in the code follows.
        let errors: Vec<_> = errors
            .iter()
            .map(|(_, m)| (m.lines().next().unwrap(), m.contains("\n    at ")))
            .map(|(line, stack)| format!("\"{line}{}\"", if stack { " +stack" } else { "" }))
            .collect();
        let (heard, ran) = (count_in(&seen, "listener"), count_in(&seen, "micro"));
        println!(
            "ROW {{\"bits\":{bits},\"sent\":{sent},\"listeners\":{heard},\"microtasks\":{ran},\"onTime\":{on_time},\"errors\":[{}],{row}",
            errors.join(",")
        );
    }
}

fn count_in(seen: &[(c_int, String)], what: &str) -> usize {
    seen.iter().filter(|(_, m)| m == what).count()
}
