//! Desktop keyboard bridge budget, after GPUI has normalized key and code.
use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiValue, KeyEvent};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

struct CountRust;
#[global_allocator]
static ALLOCATOR: CountRust = CountRust;
thread_local! {
    static COUNT: Cell<Option<usize>> = const { Cell::new(None) };
}

// SAFETY: forward all allocations unchanged to System. Only count this test's thread.
unsafe impl GlobalAlloc for CountRust {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        COUNT.set(COUNT.get().map(|n| n + 1));
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
}

fn allocations(mut dispatch: impl FnMut() -> i32) -> usize {
    assert_eq!(dispatch(), 3);
    COUNT.set(Some(0));
    let flags = dispatch();
    let count = COUNT.replace(None).unwrap();
    assert_eq!(flags, 3);
    count
}

#[test]
fn borrowed_key_dispatch_needs_no_rust_allocations() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &Default::default(), 320., 480., 1.) };
    rt.eval_bundle(
        b"globalThis.__bnDispatch = function() { return 3; };",
        "keys.js",
    )
    .unwrap();
    for down in [true, false] {
        let kind = if down { "keydown" } else { "keyup" };
        // Same generic payload as f67fe146d7, preparing the normalized strings outside the count.
        let key = "k".to_owned();
        let code = "KeyK".to_owned();
        let mut normalized = [(key.clone(), code.clone()), (key.clone(), code.clone())].into_iter();
        let baseline = allocations(|| {
            let (key, code) = normalized.next().unwrap();
            let mut fields = Vec::with_capacity(if down { 8 } else { 4 });
            fields.push((
                "key".into(),
                JsiValue::String(if down { key.clone() } else { key }),
            ));
            fields.push(("code".into(), JsiValue::String(code)));
            fields.push(("keyCode".into(), JsiValue::Number(75.)));
            if down {
                for modifier in ["shiftKey", "ctrlKey", "altKey", "metaKey"] {
                    fields.push((modifier.into(), JsiValue::Bool(false)));
                }
            }
            fields.push(("isComposing".into(), JsiValue::Bool(false)));
            rt.dispatch_event_flags(doc.root, kind, 75., Some(&JsiValue::Object(fields)))
        });
        let borrowed = allocations(|| {
            rt.dispatch_key_event(
                doc.root,
                KeyEvent {
                    key: &key,
                    code: &code,
                    key_code: 75,
                    down,
                    ..Default::default()
                },
            )
        });
        eprintln!("{kind} Rust allocations: generic {baseline}, borrowed {borrowed}");
        assert!(baseline > borrowed);
        assert_eq!(borrowed, 0);
    }
}

#[test]
fn borrowed_keys_preserve_utf8_flags_and_shortcut_focus() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &Default::default(), 320., 480., 1.) };
    rt.eval_bundle(
        br#"
        var b = __bn, button = b.create(0);
        b.attr(button, "tabindex", "0");
        b.insert(b.root(), button);
        b.commit();
        globalThis.__bnDispatch = function(target, type, number, e) {
            if (target !== b.key(b.root()) || number !== 75 || e.keyCode !== 75 ||
                e.key !== "\u00e9\0k" || e.code !== "KeyK") throw Error("bad key");
            var bits = [e.shiftKey, e.ctrlKey, e.altKey, e.metaKey, e.isComposing, e.repeat];
            if (bits.some(function(v) { return typeof v !== "boolean"; })) throw Error("bad flags");
            if (type !== "keyup" && type !== "keydown") throw Error("bad type");
            return (type === "keyup" ? 128 : 64) + bits.reduce(function(n, held, i) { return n | (held << i); }, 0);
        };
    "#,
        "keys.js",
    )
    .unwrap();
    let button = unsafe { (&(*doc.root).children)[0] };
    let event = |down, bits: i32| KeyEvent {
        key: "\u{e9}\0k",
        code: "KeyK",
        key_code: 75,
        down,
        shift: bits & 1 != 0,
        ctrl: bits & 2 != 0,
        alt: bits & 4 != 0,
        meta: bits & 8 != 0,
        is_composing: bits & 16 != 0,
        repeat: bits & 32 != 0,
    };
    for bits in 0..64 {
        unsafe { doc.note_press(button) };
        assert_eq!(
            rt.dispatch_key_event(doc.root, event(false, bits)),
            128 + bits
        );
        assert!(!doc.shows_script_focus());
        assert_eq!(
            rt.dispatch_key_event(doc.root, event(true, bits)),
            64 + bits
        );
        assert_eq!(doc.shows_script_focus(), bits & 14 == 0);
    }
    rt.eval_bundle(
        b"__bnDispatch = function(node, type, number, e) { return type === 'keyup' && e.key === '' && e.code === ''; };",
        "empty.js",
    ).unwrap();
    assert_eq!(rt.dispatch_key_event(doc.root, KeyEvent::default()), 1);
    rt.eval_bundle(
        b"__bnDispatch = function() { throw Error('boom'); };",
        "throw.js",
    )
    .unwrap();
    assert_eq!(rt.dispatch_key_event(doc.root, event(true, 0)), 0);
}
