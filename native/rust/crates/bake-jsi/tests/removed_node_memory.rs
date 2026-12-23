//! A screen that closes inside a living root gives its nodes back without a memory warning (#547).
//! Hermes frees a removed node only when it collects, and it collects when JavaScript allocates enough
//! or when it knows how much native memory its objects hold.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC};
use std::ffi::{CStr, c_char, c_int, c_void};
use std::time::{Duration, Instant};

const SCREEN: u32 = 1_000;
const ROUNDS: u32 = 20;

/// Opens and closes a screen as a router does: one commit each, in one root. `handles` holds every node
/// while its screen is open, as a renderer does.
const APP: &str = "
    var screen = null, handles = null;
    function open(count) {
        screen = __bn.create(0);
        handles = [];
        for (var i = 1; i < count; i++) {
            handles.push(__bn.create(0));
            __bn.insert(screen, handles[i - 1], null);
        }
        __bn.insert(__bn.root(), screen, null);
        __bn.commit();
    }
    function close() {
        __bn.remove(__bn.root(), screen);
        screen = handles = null;
        __bn.commit();
    }
    function externalBytes() {
        console.log(String(HermesInternal.getInstrumentedStats().js_externalBytes));
    }";

unsafe extern "C" fn log(ctx: *mut c_void, _level: c_int, message: *const c_char) {
    (*ctx.cast::<Vec<String>>()).push(CStr::from_ptr(message).to_string_lossy().into_owned());
}

struct App {
    // Before `doc`: the runtime holds nodes of the document.
    rt: BakeRuntime,
    doc: Box<Doc<MockHostConfig>>,
    logs: Box<Vec<String>>,
}

impl App {
    fn start() -> Self {
        let mut logs = Box::new(Vec::new());
        let env = JsiEnvC {
            ctx: std::ptr::from_mut(&mut *logs).cast(),
            console_log: Some(log),
            ..Default::default()
        };
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 390., 844., 1.) };
        rt.eval_bundle(APP.as_bytes(), "app.js").unwrap();
        Self { rt, doc, logs }
    }

    fn run(&self, js: &str) {
        self.rt.eval_bundle(js.as_bytes(), "step.js").unwrap();
    }

    fn external_bytes(&self) -> usize {
        self.run("externalBytes()");
        self.logs.last().unwrap().parse().unwrap()
    }

    /// Hermes hands freed nodes over on a thread of its own, so give it a moment. Runs no JavaScript.
    fn nodes_after_idle(&mut self, enough: u32) -> u32 {
        let end = Instant::now() + Duration::from_secs(2);
        loop {
            unsafe { self.doc.drain_release_queue() };
            if self.doc.live_nodes <= enough || Instant::now() >= end {
                return self.doc.live_nodes;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }
}

#[test]
fn closed_screens_do_not_pile_up() {
    let mut app = App::start();
    let mut after_round = Vec::new();
    for _ in 0..ROUNDS {
        app.run(&format!("open({SCREEN})"));
        app.run("close()");
        after_round.push(app.doc.live_nodes);
    }
    // The nodes of a few screens may wait for the next collection, not those of every screen.
    let limit = 4 * SCREEN;
    let left = app.nodes_after_idle(limit);
    // Known good state: nothing holds the nodes, so a collection frees them all. Only the root stays.
    app.rt.collect_garbage();
    assert_eq!(
        app.nodes_after_idle(1),
        1,
        "nodes are held after a collection"
    );
    assert!(
        left <= limit,
        "{left} nodes left after {ROUNDS} closed screens; after each round: {after_round:?}"
    );
}

/// An open screen is no reason to collect, whatever the number of its handles.
#[test]
fn an_open_screen_reports_nothing() {
    let mut app = App::start();
    app.rt.collect_garbage();
    let before = app.external_bytes();
    app.run(&format!("open({SCREEN})"));
    app.run("var again = []; for (var i = 0; i < 20; i++) again.push(__bn.bakedNode(i % 10));");
    assert_eq!(app.external_bytes(), before);
    app.run("again = handles = null");
    app.rt.collect_garbage();
    assert_eq!(app.nodes_after_idle(1), SCREEN + 1);
    assert_eq!(app.external_bytes(), before);
}

/// The number goes up once with the screen and down again when its nodes are free.
#[test]
fn hermes_knows_the_native_size_of_the_waiting_nodes() {
    let mut app = App::start();
    app.rt.collect_garbage();
    let before = app.external_bytes();
    let one = bake_core::layout::NODE_NATIVE_BYTES;
    app.run("open(100); var kept = handles[5];");
    app.run("close()");
    assert_eq!(app.external_bytes() - before, 100 * one);
    // A commit frees the nodes that Hermes gave back, and reports the rest.
    app.rt.collect_garbage();
    assert_eq!(app.nodes_after_idle(2), 2, "the root and the kept node");
    app.run("__bn.commit()");
    assert_eq!(app.external_bytes() - before, one, "the kept node waits");
    app.run("kept = null");
    app.rt.collect_garbage();
    assert_eq!(app.nodes_after_idle(1), 1);
    app.run("__bn.commit()");
    assert_eq!(app.external_bytes(), before);
}

/// A move to another parent is no removal.
#[test]
fn a_node_that_moves_does_not_wait() {
    let app = App::start();
    let before = app.external_bytes();
    app.run("open(10)");
    app.run("__bn.insert(__bn.root(), handles[3], null); __bn.commit();");
    assert_eq!(app.external_bytes(), before);
}
