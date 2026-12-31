//! A native module that ends the runtime which is calling it (#890).

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{CStr, c_char, c_int, c_void};

use bake_core::doc::Doc;
use bake_core::ffi::BakeAppLocale;
use bake_core::locale::AppLocale;
use bake_host::MockHostConfig;
use bake_jsi::{
    BakeJsiValueRaw, JsiDocHandle, JsiEnvC, JsiValue, bake_jsi_dispatch_event,
    bake_jsi_eval_bundle, bake_jsi_fire_timer, bake_jsi_runtime_close, bake_jsi_runtime_free_then,
    bake_jsi_runtime_new_with_ops, bake_jsi_set_locale,
};

type Raw = *mut bake_jsi::BakeJsiRuntimeRaw;

struct Host {
    rt: Raw,
    /// `close` only refuses entries, `free` also wants the runtime gone.
    free: bool,
    saved: Vec<String>,
    languages: Vec<String>,
    logs: Vec<String>,
    timers: usize,
    frames: usize,
    freed: usize,
    freed_inside: usize,
}

unsafe extern "C" fn freed(ctx: *mut c_void) {
    (*ctx.cast::<Host>()).freed += 1;
}

unsafe extern "C" fn log(ctx: *mut c_void, _level: c_int, text: *const c_char) {
    (*ctx.cast::<Host>())
        .logs
        .push(CStr::from_ptr(text).to_string_lossy().into_owned());
}

unsafe extern "C" fn timer(ctx: *mut c_void, _id: u32, _ms: f64, _repeat: u8) {
    (*ctx.cast::<Host>()).timers += 1;
}

unsafe extern "C" fn frame(ctx: *mut c_void, _id: u32) {
    (*ctx.cast::<Host>()).frames += 1;
}

unsafe extern "C" fn save_locale(ctx: *mut c_void, tag: *const c_char) {
    (*ctx.cast::<Host>())
        .languages
        .push(CStr::from_ptr(tag).to_string_lossy().into_owned());
}

unsafe fn set_locale(rt: Raw, tag: &str) {
    let locale = BakeAppLocale::from(&AppLocale {
        tag: tag.to_owned(),
        dir: "ltr",
        ..AppLocale::default()
    });
    bake_jsi_set_locale(rt, &locale, std::ptr::null(), 1);
}

unsafe extern "C" fn invoke(
    ctx: *mut c_void,
    _req: u32,
    _module: *const c_char,
    method: *const c_char,
    args: *const BakeJsiValueRaw,
    out: *mut *mut BakeJsiValueRaw,
    _err: *mut c_char,
    _cap: usize,
) -> c_int {
    let host = ctx.cast::<Host>();
    match CStr::from_ptr(method).to_bytes() {
        b"close" => {
            bake_jsi_runtime_close((*host).rt);
            if (*host).free {
                bake_jsi_runtime_free_then((*host).rt, Some(freed), ctx);
            }
            // A run loop inside the method: a timer that is due does not enter.
            bake_jsi_fire_timer((*host).rt, 1);
            // Nor does the language of a bundle that opens there.
            set_locale((*host).rt, "ar");
            (*host).freed_inside = (*host).freed;
            *out = JsiValue::Null.to_raw();
            1
        }
        b"later" => 2,
        _ => {
            let args = JsiValue::from_raw(args);
            let text = args.as_array().unwrap()[0].as_str().unwrap().to_owned();
            *out = JsiValue::String(format!("saved {text}")).to_raw();
            (*host).saved.push(text);
            1
        }
    }
}

const APP: &str = r#"
    const call = (method, ...args) => __bn.invokeModule("Screen", method, args);
    setTimeout(() => call("save", "early timer"), 1);
    globalThis.__bnDispatch = (key, type) => {
      call("later").then(() => call("save", "promise"));
      Promise.resolve().then(() => call("save", "microtask"));
      __bakeSetLocale("en");
      call("close");
      __bakeSetLocale("ar");
      __bn.commit();
      setTimeout(() => {}, 1);
      requestAnimationFrame(() => {});
      call("save", call("save", "now"));
      call("save", __bakeAppLocale.tag);
      if (type === "throw") throw new Error("after");
      return 1;
    };
"#;

fn run(event: &CStr, free: bool) -> Box<Host> {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let mut host = Box::new(Host {
        rt: std::ptr::null_mut(),
        free,
        saved: vec![],
        languages: vec![],
        logs: vec![],
        timers: 0,
        frames: 0,
        freed: 0,
        freed_inside: 0,
    });
    let ctx = std::ptr::from_mut(&mut *host).cast::<c_void>();
    let env = JsiEnvC {
        ctx,
        schedule_timeout: Some(timer),
        request_raf: Some(frame),
        console_log: Some(log),
        invoke_module: Some(invoke),
        save_locale: Some(save_locale),
        ..Default::default()
    };
    unsafe {
        let rt = bake_jsi_runtime_new_with_ops(JsiDocHandle::new(&mut *doc), &env, 320., 480., 1.);
        (*ctx.cast::<Host>()).rt = rt;
        set_locale(rt, "ko");
        let mut err = [0; 256];
        let code = bake_jsi_eval_bundle(
            rt,
            APP.as_ptr(),
            APP.len(),
            c"app.js".as_ptr(),
            err.as_mut_ptr(),
            err.len(),
        );
        assert_eq!(code, 0, "{:?}", CStr::from_ptr(err.as_ptr()));
        bake_jsi_dispatch_event(
            rt,
            std::ptr::null_mut(),
            event.as_ptr(),
            0.,
            std::ptr::null(),
        );
        if !free {
            assert_eq!((*ctx.cast::<Host>()).freed, 0);
            bake_jsi_dispatch_event(
                rt,
                std::ptr::null_mut(),
                event.as_ptr(),
                0.,
                std::ptr::null(),
            );
            bake_jsi_runtime_free_then(rt, Some(freed), ctx);
        }
    }
    host
}

#[test]
fn javascript_goes_on_to_its_end_and_the_runtime_is_freed_once() {
    // Closed and freed from the method, or closed there and freed by the owner after the call. With a throw at the end too.
    for event in [c"closerequest", c"throw"] {
        for free in [true, false] {
            let host = run(event, free);
            assert_eq!(
                host.saved,
                ["now", "saved now", "ko"],
                "modules answer, promise callbacks do not run, and the page keeps its language"
            );
            assert_eq!(host.languages, ["en"], "a closed page saves no language");
            assert_eq!((host.freed_inside, host.freed), (0, 1), "{event:?} {free}");
            assert_eq!(
                (host.timers, host.frames),
                (1, 0),
                "only the timer from before"
            );
            let refusals = host
                .logs
                .iter()
                .filter(|line| line.contains("closed by code that it still runs"))
                .count();
            assert_eq!(refusals, 1, "{:?}", host.logs);
        }
    }
}
