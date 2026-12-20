#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{c_char, c_int, c_void, CStr};

use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC, JsiValue};

#[derive(Default)]
struct ScreenTestEnv {
    logs: Vec<String>,
    saved_groups: Vec<String>,
}

unsafe extern "C" fn log_cb(ctx: *mut c_void, _lvl: c_int, msg: *const c_char) {
    let e = &mut *(ctx as *mut ScreenTestEnv);
    e.logs.push(CStr::from_ptr(msg).to_string_lossy().into_owned());
}

unsafe extern "C" fn set_group_cb(ctx: *mut c_void, group: *const c_char) {
    let e = &mut *(ctx as *mut ScreenTestEnv);
    let val = if group.is_null() {
        String::new()
    } else {
        CStr::from_ptr(group).to_string_lossy().into_owned()
    };
    e.saved_groups.push(val);
}

#[test]
fn jsi_set_screen_group_and_params() {
    let mut env = ScreenTestEnv::default();
    let env_ptr = &mut env as *mut ScreenTestEnv as *mut c_void;
    let jsi_env = JsiEnvC {
        ctx: env_ptr,
        console_log: Some(log_cb),
        set_screen_group: Some(set_group_cb),
        platform_os: c"macos".as_ptr(),
        ..Default::default()
    };

    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };
    rt.set_screen(Some("photo"));
    rt.set_screen_group(Some("guest"));
    rt.set_screen_params(Some(&JsiValue::Object(vec![
        ("title".to_owned(), JsiValue::String("Kyoto Sunset".to_owned())),
        ("imageUrl".to_owned(), JsiValue::String("https://cdn.test/k.png".to_owned())),
    ])));

    let js = br#"
        console.log("active=" + globalThis.__bnScreen);
        console.log("group=" + globalThis.__bnScreenGroup);
        console.log("title=" + globalThis.__bnScreenParams.title);
        console.log("imageUrl=" + globalThis.__bnScreenParams.imageUrl);
        globalThis.__bnSetScreenGroup("auth");
        globalThis.__bnSetScreenGroup("");
    "#;
    rt.eval_bundle(js, "screen_test.js").expect("eval screen_test.js");
    drop(rt);

    assert_eq!(
        env.logs,
        vec![
            "active=photo",
            "group=guest",
            "title=Kyoto Sunset",
            "imageUrl=https://cdn.test/k.png",
        ]
    );
    assert_eq!(env.saved_groups, vec!["auth", ""]);
}
