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

#[test]
fn the_app_language_and_its_choice() {
    use bake_core::locale::AppLocale;

    let run = |host: Option<&CStr>, can_save: bool| {
        let mut env = ScreenTestEnv::default();
        let jsi_env = JsiEnvC {
            ctx: &mut env as *mut ScreenTestEnv as *mut c_void,
            console_log: Some(log_cb),
            // The same callback shape as the screen group's.
            save_locale: Some(set_group_cb),
            platform_os: c"macos".as_ptr(),
            ..Default::default()
        };
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
        let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };
        let locale = AppLocale {
            tag: "ar".to_owned(),
            dir: "rtl",
            intl: "de-AT".to_owned(),
            ..AppLocale::default()
        };
        rt.set_locale(&locale, host, can_save);
        let js = br#"
            console.log(JSON.stringify(globalThis.__bakeAppLocale) + globalThis.__bnIntlLocale);
            var save = globalThis.__bakeSetLocale;
            if (save) { save("ko"); save(""); }
        "#;
        rt.eval_bundle(js, "locale_test.js").expect("eval locale_test.js");
        drop(rt);
        (env.logs.join(""), env.saved_groups)
    };
    let (seen, saved) = run(None, true);
    assert_eq!(seen, r#"{"tag":"ar","dir":"rtl"}de-AT"#);
    assert_eq!(saved, ["ko", ""]);
    // Nothing to save under: no function, so that JS can say so.
    let (seen, saved) = run(Some(c"Root.language"), false);
    assert_eq!(seen, r#"{"tag":"ar","dir":"rtl","host":"Root.language"}de-AT"#);
    assert!(saved.is_empty());
}
