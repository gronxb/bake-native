//! JavaScript must not run while a commit of its own document runs: the commit holds `&mut Doc`. Debug and test builds
//! end the process with a clear message when a host lets it happen.

#![cfg(debug_assertions)]
#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::Cell;
use std::ffi::c_void;
use std::process::{Command, Output};
use std::ptr::null_mut;

use bake_core::doc::Doc;
use bake_host::{CHostVTable, MockHostConfig};
use bake_jsi::{
    BakeJsiRuntimeRaw, JsiDocHandle, JsiEnvC, bake_jsi_dispatch_host_event, bake_jsi_eval_bundle,
    bake_jsi_runtime_free, bake_jsi_runtime_new_with_ops,
};

const CASE: &str = "BAKE_COMMIT_ENTRY_CASE";
const MESSAGE: &str = "JavaScript was entered while its document commits";

const APP: &str = "var b = __bn, box = b.create(0); b.style(box, 4, 40, 0);
    b.insert(b.root(), box, null); b.commit();
    var heard = 0;
    globalThis.__bnHostEvent = function () { heard++; b.style(box, 4, 40 + heard, 0); b.commit(); };";

thread_local! {
    /// The runtime that hears of each new box, straight from the host's callback.
    static TELLS: Cell<*mut BakeJsiRuntimeRaw> = const { Cell::new(null_mut()) };
    static TOLD: Cell<u32> = const { Cell::new(0) };
}

unsafe extern "C" fn set_frame(_: *mut c_void, _: *mut c_void, _: f32, _: f32, _: f32, _: f32) {
    let rt = TELLS.get();
    if !rt.is_null() {
        TOLD.set(TOLD.get() + 1);
        bake_jsi_dispatch_host_event(rt, c"moved".as_ptr(), std::ptr::null());
    }
}

/// Raw pointers all the way: JavaScript writes to the document through one of its own.
unsafe fn open(table: CHostVTable) -> (*mut Doc<CHostVTable>, *mut BakeJsiRuntimeRaw) {
    let doc = Box::into_raw(Doc::new_with_host(table, 1 as *mut c_void));
    let rt =
        bake_jsi_runtime_new_with_ops(JsiDocHandle::new(doc), &JsiEnvC::default(), 320., 480., 1.);
    let code = bake_jsi_eval_bundle(
        rt,
        APP.as_ptr(),
        APP.len(),
        c"app.js".as_ptr(),
        null_mut(),
        0,
    );
    assert_eq!(code, 0);
    (doc, rt)
}

unsafe fn run(case: &str) {
    let mut host = MockHostConfig::new();
    let mut other = MockHostConfig::new();
    host.with_c_vtable(|table| {
        table.set_frame = Some(set_frame);
        other.with_c_vtable(|other| {
            let (doc, rt) = open(*table);
            let (doc_2, rt_2) = open(*other);
            match case {
                // The host commits by itself, as after a turn, and its callback tells the page at once.
                "inside" => TELLS.set(rt),
                "another document" => TELLS.set(rt_2),
                _ => {}
            }
            // The box is as wide as the page, so it gets a new frame.
            (&mut *doc).commit(280., 480.);
            TELLS.set(null_mut());
            if case == "after" {
                bake_jsi_dispatch_host_event(rt, c"moved".as_ptr(), std::ptr::null());
                TOLD.set(1);
            }
            assert!(TOLD.get() > 0, "SETUP: the host told a page");
            for (doc, rt) in [(doc, rt), (doc_2, rt_2)] {
                bake_jsi_runtime_free(rt);
                drop(Box::from_raw(doc));
            }
        });
    });
    println!("CASE ended");
}

fn in_a_process(case: &str) -> (Output, String) {
    let output = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "one_case", "--ignored", "--nocapture"])
        .env(CASE, case)
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&output.stdout).into_owned()
        + &String::from_utf8_lossy(&output.stderr);
    (output, text)
}

#[test]
#[ignore = "started by the other tests of this file"]
fn one_case() {
    unsafe { run(&std::env::var(CASE).unwrap()) }
}

#[test]
fn an_event_inside_the_commit_ends_the_process_and_says_why() {
    let (output, text) = in_a_process("inside");
    assert!(!output.status.success() && text.contains(MESSAGE), "{text}");
}

#[test]
fn an_event_after_the_commit_is_heard() {
    let (output, text) = in_a_process("after");
    assert!(
        output.status.success() && text.contains("CASE ended"),
        "{text}"
    );
}

/// Two roots of one process: a commit of one may tell the page of the other.
#[test]
fn an_event_for_another_document_is_heard() {
    let (output, text) = in_a_process("another document");
    assert!(
        output.status.success() && text.contains("CASE ended"),
        "{text}"
    );
}
