//! What waits in a microtask runs when a call of the host into JavaScript has ended, also when that call throws: HTML
//! performs a microtask checkpoint after each callback and each script.
#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::{Cell, RefCell};
use std::ffi::{CStr, c_char, c_int, c_void};
use std::ptr::{null, null_mut};

use bake_core::doc::Doc;
use bake_host::{HostCall, MockHostConfig};
use bake_jsi::{
    BakeJsiRuntimeRaw, BakeJsiValueRaw, JsiDocHandle, JsiEnvC, JsiValue, bake_jsi_dispatch_event,
    bake_jsi_dispatch_host_event, bake_jsi_dispatch_stream_chunk, bake_jsi_eval_bundle,
    bake_jsi_runtime_close, bake_jsi_runtime_free, bake_jsi_runtime_new_with_ops,
};

/// What JavaScript and the bridge told the host, in its order.
struct Seen {
    rt: Cell<*mut BakeJsiRuntimeRaw>,
    ran: RefCell<Vec<String>>,
    errors: RefCell<Vec<String>>,
}

struct Page {
    doc: Box<Doc<MockHostConfig>>,
    seen: Box<Seen>,
}

unsafe extern "C" fn log(ctx: *mut c_void, level: c_int, text: *const c_char) {
    if level == 2 {
        (*ctx.cast::<Seen>())
            .errors
            .borrow_mut()
            .push(CStr::from_ptr(text).to_string_lossy().into_owned());
    }
}

unsafe extern "C" fn invoke(
    ctx: *mut c_void,
    _req: u32,
    _module: *const c_char,
    method: *const c_char,
    _args: *const BakeJsiValueRaw,
    out: *mut *mut BakeJsiValueRaw,
    _err: *mut c_char,
    _cap: usize,
) -> c_int {
    let seen = &*ctx.cast::<Seen>();
    let method = CStr::from_ptr(method).to_string_lossy().into_owned();
    if method == "close" {
        bake_jsi_runtime_close(seen.rt.get());
    }
    seen.ran.borrow_mut().push(method);
    *out = JsiValue::Null.to_raw();
    1
}

impl Drop for Page {
    fn drop(&mut self) {
        unsafe { bake_jsi_runtime_free(self.seen.rt.get()) };
    }
}

const APP: &str = r#"
    globalThis.tell = (what) => __bn.invokeModule("Test", what, []);
    // Each way into JavaScript runs the same code of the test.
    globalThis.step = () => {};
    globalThis.__bnDispatch = () => step();
    globalThis.__bnHostEvent = () => step();
    globalThis.__bnStreamChunk = () => step();
    globalThis.label = __bn.create(1);
    __bn.text(label, "before");
    __bn.insert(__bn.root(), label, null);
    __bn.commit();
"#;

impl Page {
    fn new() -> Self {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let seen = Box::new(Seen {
            rt: Cell::new(null_mut()),
            ran: RefCell::default(),
            errors: RefCell::default(),
        });
        let env = JsiEnvC {
            ctx: std::ptr::from_ref(&*seen).cast_mut().cast(),
            console_log: Some(log),
            invoke_module: Some(invoke),
            ..Default::default()
        };
        let rt = unsafe {
            bake_jsi_runtime_new_with_ops(JsiDocHandle::new(&mut *doc), &env, 320., 480., 1.)
        };
        seen.rt.set(rt);
        let mut page = Page { doc, seen };
        assert_eq!(page.eval(APP), None);
        page
    }

    /// The error of the bundle.
    fn eval(&mut self, source: &str) -> Option<String> {
        let mut error = [0; 256];
        let code = unsafe {
            bake_jsi_eval_bundle(
                self.seen.rt.get(),
                source.as_ptr(),
                source.len(),
                c"app.js".as_ptr(),
                error.as_mut_ptr(),
                error.len(),
            )
        };
        (code != 0).then(|| {
            unsafe { CStr::from_ptr(error.as_ptr()) }
                .to_string_lossy()
                .into_owned()
        })
    }

    /// Lets the host call JavaScript once, which runs `body`. Gives what the host got back.
    fn call(&mut self, way: Way, body: &str) -> c_int {
        if way != Way::Bundle {
            assert_eq!(self.eval(&format!("step = () => {{ {body} }};")), None);
        }
        self.seen.ran.borrow_mut().clear();
        self.seen.errors.borrow_mut().clear();
        self.doc.host.calls.clear();
        match way {
            Way::Event => unsafe {
                bake_jsi_dispatch_event(
                    self.seen.rt.get(),
                    null_mut(),
                    c"click".as_ptr(),
                    0.,
                    null(),
                )
            },
            Way::HostEvent => {
                unsafe {
                    bake_jsi_dispatch_host_event(self.seen.rt.get(), c"resume".as_ptr(), null())
                };
                0
            }
            Way::StreamChunk => unsafe {
                bake_jsi_dispatch_stream_chunk(self.seen.rt.get(), 1, [7].as_ptr(), 1)
            },
            Way::Bundle => {
                // The host of a bundle gets its error as the answer, and words it as the others are.
                let error = self.eval(&format!("(() => {{ {body} }})();"));
                self.seen
                    .errors
                    .borrow_mut()
                    .extend(error.map(|text| format!("Uncaught {text}")));
                0
            }
        }
    }

    fn ran(&self) -> Vec<String> {
        self.seen.ran.borrow().clone()
    }

    fn texts_sent(&self) -> usize {
        self.doc
            .host
            .calls
            .iter()
            .filter(|call| matches!(call, HostCall::SetText { .. }))
            .count()
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Way {
    Event,
    HostEvent,
    StreamChunk,
    Bundle,
}

const WAYS: [Way; 4] = [Way::Event, Way::HostEvent, Way::StreamChunk, Way::Bundle];

/// Runs `body` each way, and compares what ran and the errors that reached the host.
fn expect(body: &str, ran: &[&str], error: Option<&str>) {
    let mut wrong = Vec::new();
    for way in WAYS {
        let mut page = Page::new();
        page.call(way, body);
        // Hermes adds the stack.
        let all = page.seen.errors.borrow();
        let errors: Vec<_> = all
            .iter()
            .map(|text| text.lines().next().unwrap_or(""))
            .collect();
        let same_error = match error {
            None => errors.is_empty(),
            Some(error) => {
                errors.len() == 1 && errors[0].starts_with("Uncaught ") && errors[0].contains(error)
            }
        };
        if page.ran() != ran || !same_error {
            wrong.push(format!("{way:?}: ran {:?}, errors {errors:?}", page.ran()));
        }
    }
    assert!(
        wrong.is_empty(),
        "expected {ran:?} and {error:?}, got {wrong:#?}"
    );
}

#[test]
fn a_microtask_runs_once_after_a_call_that_returns() {
    expect(
        "queueMicrotask(() => tell('microtask')); tell('listener');",
        &["listener", "microtask"],
        None,
    );
}

#[test]
fn a_microtask_runs_once_after_a_call_that_throws() {
    expect(
        "queueMicrotask(() => { tell('microtask'); Promise.resolve().then(() => tell('promise')); });
         tell('listener');
         throw new Error('from the listener');",
        &["listener", "microtask", "promise"],
        Some("from the listener"),
    );
}

#[test]
fn an_error_of_a_microtask_does_not_hide_the_one_of_the_listener() {
    expect(
        "queueMicrotask(() => { tell('microtask'); throw new Error('from the microtask'); });
         throw new Error('from the listener');",
        &["microtask"],
        Some("from the listener"),
    );
    expect(
        "queueMicrotask(() => { tell('microtask'); throw new Error('from the microtask'); });",
        &["microtask"],
        Some("from the microtask"),
    );
}

#[test]
fn a_closed_page_runs_no_microtasks_after_a_throw() {
    expect(
        "queueMicrotask(() => tell('microtask')); tell('close'); throw new Error('from the listener');",
        &["close"],
        Some("from the listener"),
    );
}

#[test]
fn the_answer_of_a_listener_reaches_the_host() {
    let mut page = Page::new();
    assert_eq!(
        page.call(
            Way::Event,
            "queueMicrotask(() => tell('microtask')); return 3;"
        ),
        3
    );
    assert_eq!(page.ran(), ["microtask"]);
    assert_eq!(page.call(Way::Event, "throw new Error('no answer');"), 0);
}

/// `scheduleDirectCommit` of packages/core/src/signal/commit-scheduler.js: a commit takes the one that waits with it.
const WRITE: &str = "
    let pending = true;
    const commit = () => { pending = false; __bn.commit(); tell('commit'); };
    queueMicrotask(() => { if (pending) commit(); });
    __bn.text(label, 'after');";

#[test]
fn a_change_before_a_throw_reaches_the_screen_with_one_commit() {
    for way in WAYS {
        // A bundle that leaves the commit to the microtask, and one that commits before its error leaves JavaScript.
        for commits_first in [false, true] {
            let mut page = Page::new();
            let now = if commits_first { "commit();" } else { "" };
            page.call(
                way,
                &format!("{WRITE} {now} throw new Error('from the listener');"),
            );
            assert_eq!(
                (page.ran().as_slice(), page.texts_sent()),
                (["commit".to_owned()].as_slice(), 1),
                "{way:?}, commits first: {commits_first}"
            );
        }
    }
}
