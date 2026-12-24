//! One commit from JavaScript on a page with 100 `onLayout` handlers: the commit, the handlers it tells, and the frame callback that follows
//! (#929). Real Hermes, the session of this checkout, a mock host. build.sh copies this file and the bundled page into bake-jsi/tests.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC};
use std::ffi::{CStr, c_char, c_int, c_void};
use std::ptr::null_mut;
use std::time::Instant;

const PAGE: &str = include_str!("layout_commit.js");
const WARM: usize = 200;
const COMMITS: usize = 2000;

/// What JavaScript asked of the host.
#[derive(Default)]
struct Host {
    frames: Vec<u32>,
    said: Vec<String>,
}

unsafe extern "C" fn request_raf(ctx: *mut c_void, id: u32) {
    let host = &mut *(ctx as *mut Host);
    host.frames.push(id);
}

unsafe extern "C" fn console_log(ctx: *mut c_void, _level: c_int, text: *const c_char) {
    let host = &mut *(ctx as *mut Host);
    host.said.push(CStr::from_ptr(text).to_string_lossy().into_owned());
}

#[test]
#[ignore = "a measurement"]
fn layout_commit() {
    // The observed boxes that each commit changes.
    for (case, changed) in [("none", 0), ("one", 1), ("all", 100)] {
        unsafe { measure(case, changed) };
    }
}

unsafe fn measure(case: &str, changed: i32) {
    let host: *mut Host = Box::into_raw(Box::default());
    let env = JsiEnvC {
        ctx: host as *mut c_void,
        request_raf: Some(request_raf),
        console_log: Some(console_log),
        ..Default::default()
    };
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    // Higher than the page, so that no box shrinks and a change of one box stays a change of one.
    let rt = BakeRuntime::new(&mut *doc, &env, 390., 4000., 1.);
    let doc: *mut Doc<MockHostConfig> = &mut *doc;
    let ask = |what: &str| rt.dispatch_event_flags(null_mut(), what, 0., None);
    // Runs the frame callback that is due, and says how many there were. A page may ask for one frame at a time, not more.
    let frame = |at: usize| match (&mut (*host).frames).pop() {
        Some(id) => {
            rt.fire_raf(id, at as f64 * 16.);
            1
        }
        None => 0,
    };

    rt.eval_bundle(format!("globalThis.GATE_CASE = '{case}';").as_bytes(), "case.js")
        .unwrap();
    rt.eval_bundle(PAGE.as_bytes(), "page.js").unwrap();
    assert_eq!(ask("told"), 100, "{case}: the first commit tells every handler");
    // The first commit may have asked for a frame. While that is due, no commit asks for another, and `none` would prove nothing.
    frame(0);
    assert!(
        (&(*host).frames).is_empty(),
        "{case}: a frame is still due before the first commit"
    );
    ask("probe");
    assert_eq!(
        (&(*host).frames).len(),
        1,
        "{case}: a frame that was asked for is not counted"
    );
    frame(0);
    assert_eq!(ask("probed"), 1, "{case}: a frame callback does not run");

    let mut times = Vec::with_capacity(COMMITS);
    let mut asked = 0;
    for i in 0..WARM + COMMITS {
        (&mut (*doc).host.calls).clear();
        let from = Instant::now();
        ask("commit"); // The handlers run in microtasks, which end before this returns.
        let frames = frame(i + 1);
        let time = from.elapsed();
        assert!(
            !(&(*doc).host.calls).is_empty(),
            "{case}: commit {i} wrote nothing to the host"
        );
        assert_eq!(ask("told"), changed, "{case}: handlers told by commit {i}");
        assert!(
            (&(*host).frames).is_empty(),
            "{case}: commit {i} asked for a second frame"
        );
        if i >= WARM {
            times.push(time.as_nanos());
            asked += frames;
        }
    }
    assert!((&(*host).said).is_empty(), "{case}: the console has {:?}", (*host).said);
    assert!(
        changed != 0 || asked == 0,
        "{case}: {asked} of {COMMITS} commits asked for a frame"
    );
    assert!(
        asked == 0 || asked == COMMITS,
        "{case}: {asked} of {COMMITS} commits asked for a frame"
    );
    times.sort_unstable();
    println!(
        "LAYOUT_COMMIT {case} ns={} frames={}",
        times[COMMITS / 2],
        asked / COMMITS
    );
    drop(rt);
    drop(Box::from_raw(host));
}
