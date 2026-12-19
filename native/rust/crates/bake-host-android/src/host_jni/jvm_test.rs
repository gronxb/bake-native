//! Exercise the production sink against HotSpot on the Android build machine.
//! The crate does not ship a JVM invocation dependency in the device library.
use super::{AndroidDirectInstance, instance::create_instance};
use crate::batch::{PackedCommitBatch, decode_packed_batch};
use bake_core::{style::Transform2D, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::{HostCall, NativeHostConfig};
use jni::{
    JNIEnv, JavaVM,
    objects::{JByteArray, JFloatArray, JIntArray, JObject, JObjectArray, JString},
    sys,
};
use std::{
    ffi::c_void, os::windows::ffi::OsStrExt, path::PathBuf, process::Command, ptr::null_mut,
};

fn vm() -> (JavaVM, Vec<u8>) {
    let jdk = PathBuf::from(std::env::var_os("JAVA_HOME").expect("Android build JDK"));
    let dest = std::env::temp_dir().join(format!("android-commit-{}", std::process::id()));
    std::fs::create_dir(&dest).unwrap();
    assert!(
        Command::new(jdk.join("bin/javac.exe"))
            .arg("-d")
            .arg(&dest)
            .arg("tests/CommitReceiver.java")
            .status()
            .unwrap()
            .success()
    );
    let class = dest.join("CommitReceiver.class");
    let bytes = std::fs::read(&class).unwrap();
    std::fs::remove_file(class).unwrap();
    std::fs::remove_dir(dest).unwrap();
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryW(path: *const u16) -> *mut c_void;
        fn GetProcAddress(module: *mut c_void, name: *const i8) -> *mut c_void;
    }
    type Create = unsafe extern "system" fn(
        *mut *mut sys::JavaVM,
        *mut *mut c_void,
        *mut sys::JavaVMInitArgs,
    ) -> i32;
    let path: Vec<_> = jdk
        .join("bin/server/jvm.dll")
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect();
    // SAFETY: the JDK exports this invocation API for the process lifetime.
    unsafe {
        let lib = LoadLibraryW(path.as_ptr());
        assert!(!lib.is_null(), "{}", std::io::Error::last_os_error());
        let create = GetProcAddress(lib, c"JNI_CreateJavaVM".as_ptr());
        assert!(!create.is_null());
        let create: Create = std::mem::transmute(create);
        let mut check = sys::JavaVMOption {
            optionString: c"-Xcheck:jni".as_ptr().cast_mut(),
            extraInfo: null_mut(),
        };
        let mut args = sys::JavaVMInitArgs {
            version: sys::JNI_VERSION_1_8,
            nOptions: 1,
            options: &mut check,
            ignoreUnrecognized: 0,
        };
        let mut vm = null_mut();
        let mut env = null_mut();
        assert_eq!(create(&mut vm, &mut env, &mut args), 0);
        (JavaVM::from_raw(vm).unwrap(), bytes)
    }
}

fn batch(env: &mut JNIEnv, host: &JObject) -> PackedCommitBatch {
    env.with_local_frame(16, |env| -> jni::errors::Result<_> {
        let ops = JByteArray::from(env.get_field(host, "ops", "[B")?.l()?);
        let ints = JIntArray::from(env.get_field(host, "ints", "[I")?.l()?);
        let floats = JFloatArray::from(env.get_field(host, "floats", "[F")?.l()?);
        let strings =
            JObjectArray::from(env.get_field(host, "strings", "[Ljava/lang/String;")?.l()?);
        let mut out = PackedCommitBatch {
            ops: env.convert_byte_array(ops)?,
            ints: vec![0; env.get_array_length(&ints)? as usize],
            floats: vec![0.; env.get_array_length(&floats)? as usize],
            strings: vec![],
        };
        env.get_int_array_region(ints, 0, &mut out.ints)?;
        env.get_float_array_region(floats, 0, &mut out.floats)?;
        for i in 0..env.get_array_length(&strings)? {
            // get_string also creates temporary class refs during type checking.
            out.strings.push(
                env.with_local_frame(4, |env| -> jni::errors::Result<String> {
                    let s = JString::from(env.get_object_array_element(&strings, i)?);
                    Ok(env.get_string(&s)?.into())
                })?,
            );
        }
        Ok(out)
    })
    .unwrap()
}

#[test]
fn live_document_commit_direct_writes_and_generational_event_round_trip() {
    let (vm, bytes) = vm();
    let mut env = vm.get_env().unwrap();
    let class = env
        .define_class("CommitReceiver", &JObject::null(), &bytes)
        .unwrap();
    let host = env.new_object(class, "()V", &[]).unwrap();
    #[cfg(feature = "hermes")]
    {
        for test in [check_throwing_collections, check_callback_frames] {
            env.with_local_frame(32, |env| -> jni::errors::Result<()> {
                test(env, &host);
                Ok(())
            })
            .unwrap();
        }
    }
    let handle = create_instance(&mut env, &host);
    assert_ne!(handle, 0);
    unsafe {
        let mut inst = Box::from_raw(handle as usize as *mut AndroidDirectInstance);
        let doc = &mut inst.doc;
        let child = doc.create_baked_node(Tag::View);
        doc.set_handlers(child, HANDLER_PRESS);
        doc.insert_node(doc.root, child, null_mut());
        doc.commit(320., 480.);
        let calls = decode_packed_batch(&batch(&mut env, &host));
        let (target, id) = calls
            .iter()
            .find_map(|op| match op {
                HostCall::SetHandlers {
                    view,
                    node_id,
                    mask: HANDLER_PRESS,
                } => Some((view.0, node_id.0 as u64)),
                _ => None,
            })
            .expect("bound handler");
        assert_eq!(id, u64::from((*child).layout_id));
        assert_eq!(doc.node_by_id(id), child);
        assert!(doc.node_by_id(id ^ (1 << 32)).is_null());
        let layouts = doc.layout_runs;
        doc.set_opacity_direct(child, 0.375);
        assert!(doc.set_transform_direct(
            child,
            Transform2D {
                tx: 8.,
                ..Default::default()
            }
        ));
        assert_eq!(
            env.get_field(&host, "target", "J").unwrap().j().unwrap(),
            target as i64
        );
        assert_eq!(
            env.get_field(&host, "opacity", "F").unwrap().f().unwrap(),
            0.375
        );
        assert_eq!(env.get_field(&host, "tx", "F").unwrap().f().unwrap(), 8.);
        assert_eq!(
            env.get_field(&host, "commits", "I").unwrap().i().unwrap(),
            1
        );
        assert_eq!(doc.layout_runs, layouts);
        assert!(!doc.host.has_pending_commit());
        #[cfg(feature = "hermes")]
        {
            let rt = bake_jsi::BakeRuntime::new(&mut **doc, &Default::default(), 320., 480., 1.);
            rt.eval_bundle(
                br#"
                const expected = __bn.key(__bn.takeHydrationTree().children[0].h);
                globalThis.__bnDispatch = (key, type) => {
                    if (type === 'pointerover') return key === 0 ? 1 : 0;
                    return key === expected && type === 'press' ? 3 : 0;
                };
            "#,
                "dispatch.js",
            )
            .unwrap();
            inst.runtime = Some(rt);
            for (target, kind, expected) in [
                (0, "pointerover", 1),
                (0, "press", 0),
                (id ^ (1 << 32), "pointerover", 0),
            ] {
                let ty = env.new_string(kind).unwrap();
                assert_eq!(
                    super::Java_com_bakenative_BakeNativeRootView_nativeDispatchEvent(
                        env.unsafe_clone(),
                        JObject::null().into(),
                        handle,
                        target as i64,
                        ty,
                        0.,
                        JObject::null()
                    ),
                    expected
                );
            }
            for (event_id, flags) in [(id, 3), (id ^ (1 << 32), 0)] {
                let name = env.new_string("press").unwrap();
                assert_eq!(
                    super::Java_com_bakenative_BakeNativeRootView_nativeDispatchEventFlags(
                        env.unsafe_clone(),
                        JObject::null().into(),
                        handle,
                        event_id as i64,
                        name,
                        0.,
                        JObject::null()
                    ),
                    flags
                );
            }
        }
        inst.reset_document(&mut env).unwrap();
        assert!(
            decode_packed_batch(&batch(&mut env, &host))
                .iter()
                .any(|op| matches!(op, HostCall::ReleaseView{view} if view.0==target))
        );
        assert!(inst.doc.node_by_id(id).is_null());
        // Every command must be observable on the live receiver without a renderer commit.
        let doc = &mut inst.doc;
        let next = doc.create_baked_node(Tag::ScrollView);
        let input = doc.create_baked_node(Tag::View);
        let list = doc.create_baked_node(Tag::List);
        doc.insert_node(doc.root, next, null_mut());
        doc.insert_node(doc.root, input, null_mut());
        doc.insert_node(doc.root, list, null_mut());
        doc.commit(320., 480.);
        doc.host.begin_commit();
        doc.commit(320., 480.); // idle commit must close the transaction, too
        let last = |env: &mut JNIEnv| decode_packed_batch(&batch(env, &host));
        doc.scroll_to(next, 0., 0., true);
        assert!(matches!(
            &last(&mut env)[..],
            [HostCall::SetScrollTo { animated: true, .. }]
        ));
        doc.focus_node(input, true);
        assert!(matches!(
            &last(&mut env)[..],
            [HostCall::SetFocus { focused: true, .. }]
        ));
        doc.focus_node(null_mut(), false);
        assert!(matches!(
            &last(&mut env)[..],
            [HostCall::SetFocus { focused: false, .. }]
        ));
        doc.list_scroll_to(list, 44., false);
        assert!(matches!(
            &last(&mut env)[..],
            [HostCall::ListScrollTo { offset: 44., .. }]
        ));
        assert!(!doc.host.has_pending_commit());
        assert_eq!((*next).view.addr(), target as usize);

        // A pending exception latches the whole receiver. Clearing the Java
        // exception alone must not reactivate font or view calls.
        env.throw_new("java/lang/IllegalStateException", "poison")
            .unwrap();
        inst.doc.host.request_frame();
        assert!(inst.doc.host.sink.failure().is_some());
        assert!(env.exception_check().unwrap());
        env.exception_clear().unwrap();
        let _scope = inst.services.enter();
        assert!(crate::batch::services::font_metrics(null_mut(), &[], 16., 400, false).is_none());
        inst.doc.set_opacity_direct(next, 0.125);
        assert_eq!(
            env.get_field(&host, "opacity", "F").unwrap().f().unwrap(),
            0.375
        );
        inst.reset_document(&mut env).unwrap();
        assert!(inst.doc.host.sink.failure().is_none());
        let batches =
            crate::batch::tests::builtins::commits(&mut inst.doc, |_| batch(&mut env, &host));
        crate::batch::tests::builtins::check(&batches);
    }
}

#[cfg(feature = "hermes")]
fn check_throwing_collections(env: &mut JNIEnv, host: &JObject) {
    use jni::objects::JValue;
    for operation in ["get", "getKey", "getValue"] {
        let name = env.new_string(operation).unwrap();
        let value = env
            .call_method(
                host,
                "throwingCollection",
                "(Ljava/lang/String;)Ljava/lang/Object;",
                &[JValue::Object(&name)],
            )
            .unwrap()
            .l()
            .unwrap();
        assert!(matches!(
            super::jsi_values::jobject_to_jsi_value(env, &value, 0),
            Err(jni::errors::Error::JavaException)
        ));
        let exception = env.exception_occurred().unwrap();
        env.exception_clear().unwrap();
        assert!(!exception.is_null());
        let message = JString::from(
            env.call_method(exception, "getMessage", "()Ljava/lang/String;", &[])
                .unwrap()
                .l()
                .unwrap(),
        );
        assert_eq!(String::from(env.get_string(&message).unwrap()), operation);
        assert_eq!(
            env.get_field(host, "callsAfterFailure", "I")
                .unwrap()
                .i()
                .unwrap(),
            0,
            "{operation}"
        );
    }
}

#[cfg(feature = "hermes")]
fn check_callback_frames(env: &mut JNIEnv, host: &JObject) {
    use super::jsi_values::{jobject_to_jsi_value, jsi_value_to_jobject};
    use bake_jsi::JsiValue;
    use jni::objects::JValue;
    let row = JsiValue::Object(vec![
        ("label".into(), JsiValue::String("row".into())),
        ("blob".into(), JsiValue::Bytes(vec![0, 255])),
    ]);
    let rows = JsiValue::Array(vec![row; 1024]);
    let list = jsi_value_to_jobject(env, &rows, 0).unwrap();
    let array = env
        .call_method(list, "toArray", "()[Ljava/lang/Object;", &[])
        .unwrap()
        .l()
        .unwrap();
    assert_eq!(jobject_to_jsi_value(env, &array, 0).unwrap(), rows);

    let mut result = null_mut();
    let mut error = [0; 64];
    for i in 0..=1024 {
        let fail = i == 1024;
        let status = unsafe {
            super::jsi_bridge::invoke_jsi(
                env,
                &mut result,
                error.as_mut_ptr(),
                error.len(),
                b"callback failed",
                |env| {
                    env.call_method(
                        host,
                        "callback",
                        "(Z)[Ljava/lang/Object;",
                        &[JValue::Bool(fail.into())],
                    )?
                    .l()
                },
            )
        };
        assert_eq!(status, if fail { -1 } else { 2 });
        assert_eq!(env.exception_check().unwrap(), fail);
        assert!(result.is_null());
    }
    let thrown = env.exception_occurred().unwrap();
    env.exception_clear().unwrap();
    assert!(
        env.is_instance_of(thrown, "java/lang/IllegalStateException")
            .unwrap()
    );
    assert_eq!(
        unsafe { std::ffi::CStr::from_ptr(error.as_ptr()) }.to_bytes(),
        b"callback failed"
    );
}
