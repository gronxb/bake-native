//! What waits in a microtask runs when the outermost call of the host into JavaScript has ended, also when that call
//! throws: HTML performs a microtask checkpoint after a callback or a script when no other code of the page runs.
#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::{Cell, RefCell};
use std::ffi::{CStr, c_char, c_int, c_void};
use std::ptr::{null, null_mut};

use bake_core::doc::Doc;
use bake_host::{HostCall, MockHostConfig};
use bake_jsi::{
    BakeJsiRuntimeRaw, BakeJsiValueRaw, JsiDocHandle, JsiEnvC, JsiValue, bake_jsi_dispatch_event,
    bake_jsi_dispatch_host_event, bake_jsi_dispatch_stream_chunk, bake_jsi_eval_bundle,
    bake_jsi_fire_raf, bake_jsi_fire_timer, bake_jsi_runtime_close, bake_jsi_runtime_free,
    bake_jsi_runtime_new_with_ops, bake_jsi_set_global, bake_jsi_settle_fetch,
    bake_jsi_settle_promise,
};

/// `bake_jsi_key_event` in bake_jsi_doc.h.
#[repr(C)]
struct KeyDown {
    key: *const u8,
    key_len: usize,
    code: *const u8,
    code_len: usize,
    key_code: u32,
    /// `down`, then the modifiers, `is_composing` and `repeat`.
    flags: [u8; 7],
}

unsafe extern "C" {
    fn bake_jsi_dispatch_key_event(
        rt: *mut BakeJsiRuntimeRaw,
        node: *mut c_void,
        event: *const KeyDown,
    ) -> c_int;
}

/// What JavaScript and the bridge told the host, in its order.
struct Seen {
    rt: Cell<*mut BakeJsiRuntimeRaw>,
    /// The last timer, animation frame, promise or request that JavaScript asked for.
    wanted: Cell<u32>,
    /// A page with its own runtime, which the method `other` sends an event.
    other: Cell<*const Seen>,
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

unsafe extern "C" fn timer(ctx: *mut c_void, id: u32, _delay: f64, _repeat: u8) {
    (*ctx.cast::<Seen>()).wanted.set(id);
}

unsafe extern "C" fn frame(ctx: *mut c_void, id: u32) {
    (*ctx.cast::<Seen>()).wanted.set(id);
}

unsafe extern "C" fn fetch(
    ctx: *mut c_void,
    id: u32,
    _url: *const c_char,
    _method: *const c_char,
    _headers: *const BakeJsiValueRaw,
    _body: *const c_char,
) {
    (*ctx.cast::<Seen>()).wanted.set(id);
}

/// The answer of a bundle: its code, and its error if it has one.
unsafe fn eval(rt: *mut BakeJsiRuntimeRaw, source: &str) -> (c_int, String) {
    let mut error = [0; 256];
    let code = bake_jsi_eval_bundle(
        rt,
        source.as_ptr(),
        source.len(),
        c"app.js".as_ptr(),
        error.as_mut_ptr(),
        error.len(),
    );
    let text = CStr::from_ptr(error.as_ptr());
    (code, text.to_string_lossy().into_owned())
}

unsafe extern "C" fn invoke(
    ctx: *mut c_void,
    req: u32,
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
    if method == "nested" {
        // A view or a module that sends an event while JavaScript runs, as `video.play()` does.
        bake_jsi_dispatch_event(seen.rt.get(), null_mut(), c"nested".as_ptr(), 0., null());
    }
    if method == "later" {
        // A promise, which the host settles later.
        seen.wanted.set(req);
        return 2;
    }
    if method == "other" {
        let other = &*seen.other.get();
        bake_jsi_dispatch_event(other.rt.get(), null_mut(), c"click".as_ptr(), 0., null());
        let all = other.ran.borrow().join(", ");
        seen.ran.borrow_mut().push(format!("other: {all}"));
        return 1;
    }
    if method == "bundle" {
        // A host that loads code while a listener runs.
        let (code, _) = eval(seen.rt.get(), "inner();");
        seen.ran.borrow_mut().push(format!("bundle {code}"));
        return 1;
    }
    if method == "settleFetch" {
        settle_fetch(seen);
    }
    if method == "settle" {
        settle_promise(seen);
    }
    seen.ran.borrow_mut().push(method);
    *out = JsiValue::Null.to_raw();
    1
}

unsafe fn settle_promise(seen: &Seen) {
    bake_jsi_settle_promise(seen.rt.get(), seen.wanted.get(), 1, null(), null());
}

unsafe fn settle_fetch(seen: &Seen) {
    let (rt, id) = (seen.rt.get(), seen.wanted.get());
    bake_jsi_settle_fetch(rt, id, 200, null(), c"".as_ptr(), null());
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
    globalThis.inner = () => {};
    globalThis.__bnDispatch = (key, type) => type === 'nested' ? inner() : step();
    globalThis.__bnHostEvent = () => step();
    globalThis.__bnStreamChunk = () => step();
    Object.defineProperty(globalThis, 'setting', { set: () => step() });
    globalThis.label = __bn.create(1);
    __bn.text(label, "before");
    __bn.insert(__bn.root(), label, null);
    __bn.commit();
    // `scheduleDirectCommit` of packages/core/src/signal/commit-scheduler.js: a commit takes the one that waits with it.
    let pending = false;
    globalThis.commit = () => { pending = false; __bn.commit(); tell('commit'); };
    globalThis.write = (text) => {
        __bn.text(label, text);
        if (!pending) queueMicrotask(() => { if (pending) commit(); });
        pending = true;
    };
"#;

impl Page {
    fn new() -> Self {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let seen = Box::new(Seen {
            rt: Cell::new(null_mut()),
            wanted: Cell::new(0),
            other: Cell::new(null()),
            ran: RefCell::default(),
            errors: RefCell::default(),
        });
        let env = JsiEnvC {
            ctx: std::ptr::from_ref(&*seen).cast_mut().cast(),
            console_log: Some(log),
            schedule_timeout: Some(timer),
            request_raf: Some(frame),
            fetch_start: Some(fetch),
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
        let (code, error) = unsafe { eval(self.seen.rt.get(), source) };
        (code != 0).then_some(error)
    }

    /// Lets the host call JavaScript once, which runs `body`. Gives what the host got back.
    fn call(&mut self, way: Way, body: &str) -> c_int {
        let ask = match way {
            Way::Timer => "setTimeout(() => step(), 0);",
            Way::Frame => "requestAnimationFrame(() => step());",
            _ => "",
        };
        if way != Way::Bundle {
            let once = format!("step = () => {{ step = () => {{}}; {body} }}; {ask}");
            assert_eq!(self.eval(&once), None);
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
            Way::Key => {
                let event = KeyDown {
                    key: c"a".as_ptr().cast(),
                    key_len: 1,
                    code: c"KeyA".as_ptr().cast(),
                    code_len: 4,
                    key_code: 65,
                    flags: [1, 0, 0, 0, 0, 0, 0],
                };
                unsafe { bake_jsi_dispatch_key_event(self.seen.rt.get(), null_mut(), &event) }
            }
            Way::Global => {
                unsafe { bake_jsi_set_global(self.seen.rt.get(), c"setting".as_ptr(), null()) };
                0
            }
            Way::HostEvent => {
                unsafe {
                    bake_jsi_dispatch_host_event(self.seen.rt.get(), c"resume".as_ptr(), null())
                };
                0
            }
            Way::StreamChunk => unsafe {
                bake_jsi_dispatch_stream_chunk(self.seen.rt.get(), 1, [7].as_ptr(), 1)
            },
            Way::Timer => {
                unsafe { bake_jsi_fire_timer(self.seen.rt.get(), self.seen.wanted.get()) };
                0
            }
            Way::Frame => {
                unsafe { bake_jsi_fire_raf(self.seen.rt.get(), self.seen.wanted.get(), 16.) };
                0
            }
            Way::Bundle => {
                // The host of a bundle gets its error as the answer, and words it as the others are.
                let error = self.eval(&format!("(() => {{ {body} }})();"));
                if let Some(text) = error {
                    self.seen
                        .errors
                        .borrow_mut()
                        .insert(0, format!("Uncaught {text}"));
                }
                0
            }
        }
    }

    fn ran(&self) -> Vec<String> {
        self.seen.ran.borrow().clone()
    }

    /// The first line of each: Hermes adds the stack.
    fn errors(&self) -> Vec<String> {
        let first = |text: &String| text.lines().next().unwrap_or("").to_owned();
        self.seen.errors.borrow().iter().map(first).collect()
    }

    /// An event that finds no listener.
    fn next_event(&self) {
        unsafe {
            bake_jsi_dispatch_event(
                self.seen.rt.get(),
                null_mut(),
                c"click".as_ptr(),
                0.,
                null(),
            )
        };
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
    Key,
    /// A value of the host, for which the app has a setter.
    Global,
    HostEvent,
    StreamChunk,
    Timer,
    Frame,
    Bundle,
}

const WAYS: [Way; 8] = [
    Way::Event,
    Way::Key,
    Way::Global,
    Way::HostEvent,
    Way::StreamChunk,
    Way::Timer,
    Way::Frame,
    Way::Bundle,
];

/// Runs `body` each way, and compares what ran and the errors that reached the host, both in their order. Nothing may
/// wait for the next event.
fn expect(body: &str, ran: &[&str], errors: &[&str]) {
    let mut wrong = Vec::new();
    for way in WAYS {
        let mut page = Page::new();
        page.call(way, body);
        let now = (page.ran(), page.errors());
        page.next_event();
        let same_errors = now.1.len() == errors.len()
            && std::iter::zip(&now.1, errors)
                .all(|(got, want)| got.starts_with("Uncaught ") && got.contains(want));
        if now.0 != ran || !same_errors {
            wrong.push(format!("{way:?}: ran {:?}, errors {:?}", now.0, now.1));
        }
        if (page.ran(), page.errors()) != now {
            wrong.push(format!(
                "{way:?}: late {:?}, {:?}",
                page.ran(),
                page.errors()
            ));
        }
    }
    assert!(
        wrong.is_empty(),
        "expected {ran:?} and {errors:?}, got {wrong:#?}"
    );
}

#[test]
fn a_microtask_runs_once_after_a_call_that_returns() {
    expect(
        "queueMicrotask(() => tell('microtask')); tell('listener');",
        &["listener", "microtask"],
        &[],
    );
}

#[test]
fn a_microtask_runs_once_after_a_call_that_throws() {
    expect(
        "queueMicrotask(() => { tell('microtask'); Promise.resolve().then(() => tell('promise')); });
         tell('listener');
         throw new Error('from the listener');",
        &["listener", "microtask", "promise"],
        &["from the listener"],
    );
}

#[test]
fn an_error_of_a_microtask_is_told_after_the_one_of_the_listener_and_the_others_run() {
    const MICROTASKS: &str = "
        queueMicrotask(() => { tell('first'); throw new Error('from the first'); });
        queueMicrotask(() => tell('second'));
        queueMicrotask(() => { tell('third'); throw new Error('from the third'); });
        queueMicrotask(() => tell('fourth'));";
    let ran = ["first", "second", "third", "fourth"];
    expect(
        &format!("{MICROTASKS} throw new Error('from the listener');"),
        &ran,
        &["from the listener", "from the first", "from the third"],
    );
    expect(MICROTASKS, &ran, &["from the first", "from the third"]);
}

/// The host takes the answer of a bundle as "the app has started", so an error of its microtasks counts too.
#[test]
fn the_first_error_of_a_bundle_or_its_microtasks_is_the_answer() {
    const MICROTASKS: &str = "
        queueMicrotask(() => { throw new Error('from the first'); });
        queueMicrotask(() => { throw new Error('from the second'); });";
    let own = format!("{MICROTASKS} throw new Error('from the bundle');");
    let cases: [(&str, &str, &[&str]); 2] = [
        (MICROTASKS, "from the first", &["from the second"]),
        (
            &own,
            "from the bundle",
            &["from the first", "from the second"],
        ),
    ];
    for (source, answer, told) in cases {
        let mut page = Page::new();
        let error = page.eval(source).expect("the bundle failed");
        assert!(error.contains(answer), "{error}");
        let errors = page.errors();
        assert_eq!(errors.len(), told.len(), "{errors:?}");
        for (got, want) in std::iter::zip(&errors, told) {
            assert!(got.contains(want), "{errors:?}");
        }
    }
}

#[test]
fn a_microtask_that_always_queues_one_that_throws_does_not_hold_the_app() {
    for way in WAYS {
        let mut page = Page::new();
        page.call(
            way,
            "const again = () => { queueMicrotask(again); throw new Error('again'); };
             queueMicrotask(again);",
        );
        let errors = page.errors().len();
        assert!((1..=101).contains(&errors), "{way:?}: {errors} errors");
        // The app goes on, and so does the microtask.
        page.next_event();
        assert!(page.errors().len() > errors, "{way:?}");
        assert!(page.errors().len() <= 2 * 101, "{way:?}");
    }
}

/// How the listener of the nested event ends, and its error.
const ENDS: [(&str, &[&str]); 2] = [
    ("", &[]),
    ("throw new Error('from the nested');", &["from the nested"]),
];

#[test]
fn a_nested_event_leaves_the_microtasks_to_the_outer_call() {
    for (end, errors) in ENDS {
        expect(
            &format!(
                "inner = () => {{ queueMicrotask(() => tell('of the nested')); {end} }};
                 queueMicrotask(() => tell('of the outer'));
                 tell('nested');
                 tell('end of the outer');"
            ),
            &[
                "nested",
                "end of the outer",
                "of the outer",
                "of the nested",
            ],
            errors,
        );
    }
}

/// The code of a nested bundle says if the bundle failed, and its error goes to the host that loaded it.
#[test]
fn a_nested_bundle_leaves_the_microtasks_to_the_outer_call() {
    for (end, answer) in [
        ("", "bundle 0"),
        ("throw new Error('from the nested');", "bundle 2"),
    ] {
        expect(
            &format!(
                "inner = () => {{ queueMicrotask(() => tell('of the nested')); {end} }};
                 queueMicrotask(() => tell('of the outer'));
                 tell('bundle');
                 tell('end of the outer');"
            ),
            &[answer, "end of the outer", "of the outer", "of the nested"],
            &[],
        );
    }
}

#[test]
fn a_nested_event_of_a_microtask_leaves_nothing_behind() {
    for (end, errors) in ENDS {
        expect(
            &format!(
                "inner = () => {{ queueMicrotask(() => tell('of the nested')); {end} }};
                 queueMicrotask(() => {{ tell('nested'); tell('end of the first'); }});
                 queueMicrotask(() => tell('second'));"
            ),
            &["nested", "end of the first", "second", "of the nested"],
            errors,
        );
    }
}

#[test]
fn a_nested_call_into_another_page_does_not_wait_for_this_one() {
    // The other page stays, or is closed by its listener and then runs no microtask.
    for (close, want) in [
        ("", "other: listener, microtask"),
        ("tell('close');", "other: listener, close"),
    ] {
        for way in WAYS {
            let mut other = Page::new();
            let listener = format!(
                "step = () => {{ queueMicrotask(() => tell('microtask')); tell('listener'); {close} }};"
            );
            assert_eq!(other.eval(&listener), None);
            let mut page = Page::new();
            page.seen.other.set(&raw const *other.seen);
            page.call(
                way,
                "queueMicrotask(() => tell('microtask')); tell('other'); tell('end');",
            );
            assert_eq!(page.ran(), [want, "end", "microtask"], "{way:?}");
            // The calls of this page are still counted right.
            page.call(way, "queueMicrotask(() => tell('again'));");
            assert_eq!(page.ran(), ["again"], "{way:?}");
        }
    }
}

#[test]
fn writes_around_a_nested_event_are_one_commit() {
    let mut wrong = Vec::new();
    for way in WAYS {
        for (end, _) in ENDS {
            let mut page = Page::new();
            page.call(
                way,
                &format!(
                    "inner = () => {{ write('nested'); {end} }};
                     write('before'); tell('nested'); write('after');"
                ),
            );
            let ran = page.ran();
            if ran != ["nested", "commit"] || page.texts_sent() != 1 {
                wrong.push(format!(
                    "{way:?}, end {end:?}: {ran:?}, {} texts",
                    page.texts_sent()
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn what_a_media_query_listener_queued_runs_before_the_layout_event() {
    let mut page = Page::new();
    let ready = page.eval(
        "__bn.watchMedia(true);
         __bnHostEvent = () => { queueMicrotask(() => tell('microtask')); throw new Error('media'); };
         __bnDispatch = (key, type) => tell(type);",
    );
    assert_eq!(ready, None);
    unsafe {
        page.doc.set_environment(true, 1., false, "en");
        page.doc.commit(320., 480.);
        bake_jsi_dispatch_event(
            page.seen.rt.get(),
            null_mut(),
            c"layout".as_ptr(),
            0.,
            null(),
        );
    }
    assert_eq!(page.ran(), ["microtask", "layout"]);
    assert_eq!(page.errors().len(), 1);
}

#[test]
fn a_closed_page_runs_no_microtasks() {
    const QUEUE: &str = "queueMicrotask(() => tell('microtask'));";
    expect(&format!("{QUEUE} tell('close');"), &["close"], &[]);
    expect(
        &format!("{QUEUE} tell('close'); throw new Error('from the listener');"),
        &["close"],
        &["from the listener"],
    );
    // The nested listener closes the page, and the outer one still ends.
    expect(
        &format!("inner = () => tell('close'); {QUEUE} tell('nested'); tell('end');"),
        &["close", "nested", "end"],
        &[],
    );
    expect(
        &format!("queueMicrotask(() => {{ tell('close'); throw new Error('of it'); }}); {QUEUE}"),
        &["close"],
        &["of it"],
    );
}

#[test]
fn a_settled_promise_or_request_runs_what_waits_for_it() {
    type Settle = unsafe fn(&Seen);
    let ways: [(&str, &str, Settle); 2] = [
        (
            "__bn.invokeModule('Test', 'later', [])",
            "settle",
            settle_promise,
        ),
        ("__bn.fetchStart('/', 'GET')", "settleFetch", settle_fetch),
    ];
    for (ask, method, settle) in ways {
        let ask = format!("{ask}.then(() => tell('settled'));");
        let mut page = Page::new();
        page.call(Way::Event, &ask);
        assert_eq!(page.ran(), [""; 0], "{method}");
        unsafe { settle(&page.seen) };
        assert_eq!(page.ran(), ["settled"], "{method}");

        // Inside a listener it waits for the end of that.
        expect(
            &format!("{ask} tell('{method}'); tell('end');"),
            &[method, "end", "settled"],
            &[],
        );
    }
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
    assert_eq!(
        page.call(
            Way::Event,
            "queueMicrotask(() => { throw new Error('later'); }); return 3;"
        ),
        3
    );
    assert_eq!(page.call(Way::Event, "throw new Error('no answer');"), 0);
}

#[test]
fn a_change_before_a_throw_reaches_the_screen_with_one_commit() {
    for way in WAYS {
        // A bundle that leaves the commit to the microtask, and one that commits before its error leaves JavaScript.
        for commits_first in [false, true] {
            let mut page = Page::new();
            let now = if commits_first { "commit();" } else { "" };
            page.call(
                way,
                &format!("write('after'); {now} throw new Error('from the listener');"),
            );
            assert_eq!(
                (page.ran().as_slice(), page.texts_sent()),
                (["commit".to_owned()].as_slice(), 1),
                "{way:?}, commits first: {commits_first}"
            );
        }
    }
}
