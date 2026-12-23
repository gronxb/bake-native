//! A screen that closes inside a living root gives its nodes back without a memory warning (#547).
//! Hermes frees a removed node only when it collects, and it collects when JavaScript allocates enough
//! or when it knows how much native memory its objects hold.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::Doc;
use bake_core::node::Node;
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

/// Hydration makes further handles of living nodes.
#[test]
fn a_second_handle_does_not_count_the_node_again() {
    let mut app = App::start();
    app.run("open(10)");
    let before = app.external_bytes();
    app.run("var again = []; for (var i = 0; i < 20; i++) again.push(__bn.bakedNode(i % 10));");
    app.run(
        "if (again.some(function (h) { return !h; })) throw new Error('SETUP: no second handle');",
    );
    assert_eq!(app.external_bytes(), before);
    // Without the second handles, the first ones still count.
    app.run("again = null;");
    app.rt.collect_garbage();
    app.nodes_after_idle(1);
    assert!(app.external_bytes() >= size_of::<Node>());
}

/// JavaScript drops all handles but the one of the screen here. The other nodes stay in the tree but no
/// longer count, so Hermes knows less than there is, never more.
#[test]
fn an_attached_node_without_a_handle_only_lowers_the_number() {
    let mut app = App::start();
    app.rt.collect_garbage();
    let before = app.external_bytes();
    let one = bake_core::layout::NODE_NATIVE_BYTES;
    app.run("open(100)");
    assert_eq!(
        app.external_bytes() - before,
        100 * one,
        "every created node counts"
    );
    app.run("handles = null");
    app.rt.collect_garbage();
    assert_eq!(app.nodes_after_idle(1), 101, "the tree keeps its nodes");
    assert_eq!(
        app.external_bytes() - before,
        one,
        "only the screen has a handle"
    );
    // The removed screen gives back the rest.
    app.run("close()");
    app.rt.collect_garbage();
    assert_eq!(app.nodes_after_idle(1), 1);
    assert_eq!(app.external_bytes(), before);
}

#[test]
fn hermes_knows_the_native_size_of_the_nodes() {
    let mut app = App::start();
    app.rt.collect_garbage();
    let before = app.external_bytes();
    app.run(&format!("open({SCREEN})"));
    let reported = app.external_bytes().saturating_sub(before);
    let nodes = SCREEN as usize * size_of::<Node>();
    // The node alone is the lower bound. Its entry in the layout engine comes on top.
    assert!(
        reported >= nodes,
        "{reported} bytes reported for at least {nodes}"
    );
    app.run("close()");
    app.rt.collect_garbage();
    app.nodes_after_idle(1);
    let left = app.external_bytes().saturating_sub(before);
    assert!(
        left < size_of::<Node>(),
        "{left} bytes still reported after the screen is gone"
    );
}
