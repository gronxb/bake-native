//! Measuring only, never committed. Reads trees, writes what the real core says of each element.
use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC};
use std::ffi::{CStr, c_char, c_int, c_void};
unsafe extern "C" fn log(ctx: *mut c_void, _: c_int, msg: *const c_char) {
    unsafe { (*ctx.cast::<String>()).push_str(&CStr::from_ptr(msg).to_string_lossy()) }
}
unsafe extern "C" fn origin(_: *mut c_void, x: *mut f32, y: *mut f32) {
    let on = std::env::var_os("CMP_ORIGIN").is_some();
    unsafe { (*x, *y) = if on { (13., 29.) } else { (0., 0.) } }
}
unsafe extern "C" fn font(_: *mut c_void, size: f32, _: u16, a: *mut f32, d: *mut f32, n: *mut f32) -> u8 {
    unsafe { (*a, *d, *n) = ((size * 0.8).round(), (size * 0.2).round(), size) };
    1
}
#[test]
fn compare() {
    let trees = std::fs::read_to_string(std::env::var("CMP_IN").unwrap()).unwrap();
    let dpr: f32 = std::env::var("CMP_DPR").map_or(1., |v| v.parse().unwrap());
    let geometry = std::fs::read_to_string("../../../../packages/core/src/signal/geometry.js").unwrap().replace("export function", "function");
    let driver = std::fs::read_to_string(std::env::var("CMP_JS").unwrap()).unwrap();
    let mut out = Vec::new();
    for tree in trees.split("\u{1}") {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        unsafe {
            doc.hooks_mut().font_metrics = Some(font);
            if std::env::var_os("CMP_WIN").is_some() { doc.set_modal_viewport(320., 480., 0., 0., 0., 0.); }
            doc.set_environment(false, dpr, false, "en");
        }
        let mut text = String::new();
        let env = JsiEnvC { ctx: (&raw mut text).cast(), console_log: Some(log), root_window_origin: Some(origin), ..Default::default() };
        let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 320., 480., dpr) };
        rt.eval_bundle(format!("{geometry}\nglobalThis.readerOf=createGeometryReader;globalThis.TREE={tree};").as_bytes(), "a.js").unwrap();
        rt.eval_bundle(driver.as_bytes(), "driver.js").unwrap();
        drop(rt);
        out.push(text);
    }
    std::fs::write(std::env::var("CMP_OUT").unwrap(), format!("[{}]", out.join(",\n"))).unwrap();
}
