//! The small `fetch()` that a bundle has when its build did not include the whole one: it sends text only.
#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{c_char, c_int, c_void, CStr};

use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeJsiValueRaw, BakeRuntime, JsiEnvC};

#[derive(Default)]
struct Sent {
    logs: Vec<String>,
    bodies: Vec<String>,
}

unsafe extern "C" fn console_log(ctx: *mut c_void, _level: c_int, text: *const c_char) {
    (*ctx.cast::<Sent>()).logs.push(CStr::from_ptr(text).to_string_lossy().into_owned());
}

unsafe extern "C" fn fetch_start(
    ctx: *mut c_void,
    _id: u32,
    _url: *const c_char,
    _method: *const c_char,
    _headers: *const BakeJsiValueRaw,
    body: *const c_char,
) {
    let body = if body.is_null() { String::new() } else { CStr::from_ptr(body).to_string_lossy().into_owned() };
    (*ctx.cast::<Sent>()).bodies.push(body);
}

/// Sends `body`, a JavaScript expression, and returns what the app logged and what reached the network.
fn send(body: &str) -> Sent {
    let mut sent = Sent::default();
    let env = JsiEnvC {
        ctx: (&raw mut sent).cast(),
        console_log: Some(console_log),
        fetch_start: Some(fetch_start),
        platform_os: c"macos".as_ptr(),
        ..Default::default()
    };
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &env, 390.0, 844.0, 2.0) };
    // `tagged`: what a library's own Blob or FormData looks like in a bundle without the whole `fetch()`.
    let js = format!(
        "var tagged = function(tag) {{ var o = {{}}; o[Symbol.toStringTag] = tag; return o; }};
         var sent = fetch('https://example.test/', {{ method: 'POST', body: {body} }});
         console.log('promise=' + (sent instanceof Promise));
         sent.catch(function(e) {{ console.log((e instanceof TypeError) + ' ' + e.message); }});"
    );
    rt.eval_bundle(js.as_bytes(), "startup_fetch.js").expect("fetch() reports by its promise");
    drop(rt);
    sent
}

#[test]
fn a_body_that_is_not_text_is_refused_and_nothing_is_sent() {
    for (body, name) in [
        ("new Uint8Array([1, 2, 255])", "Uint8Array"),
        ("new Uint8Array([1, 2, 255]).buffer", "ArrayBuffer"),
        ("new DataView(new ArrayBuffer(2))", "DataView"),
        ("new URLSearchParams('a=1')", "URLSearchParams"),
        ("tagged('Blob')", "Blob"),
        ("tagged('File')", "File"),
        ("tagged('FormData')", "FormData"),
        ("tagged('ReadableStream')", "ReadableStream"),
    ] {
        let sent = send(body);
        assert_eq!(sent.bodies, Vec::<String>::new(), "{body}");
        assert_eq!(
            sent.logs,
            [
                "promise=true".to_owned(),
                format!(
                    "true this fetch() sends text only, and the body is of type {name}. \
                     Call fetch by its name, so that the build includes the whole one."
                ),
            ],
            "{body}"
        );
    }
}

#[test]
fn a_body_that_the_web_sends_as_text_is_sent() {
    for (body, text) in [
        ("'{\"a\":\"\u{ac00}\"}'", "{\"a\":\"\u{ac00}\"}"),
        ("12", "12"),
        ("false", "false"),
        ("null", ""),
        ("undefined", ""),
        ("new URL('https://example.test/a')", "https://example.test/a"),
        ("{ a: 1 }", "[object Object]"),
    ] {
        let sent = send(body);
        assert_eq!(sent.bodies, [text], "{body}");
        assert_eq!(sent.logs, ["promise=true"], "{body}");
    }
}
