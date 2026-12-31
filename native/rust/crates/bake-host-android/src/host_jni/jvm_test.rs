//! Exercise the production sink against HotSpot on the Android build machine.
//! The crate does not ship a JVM invocation dependency in the device library.
use super::{AndroidDirectInstance, instance::create_instance};
use crate::batch::{PackedCommitBatch, decode_packed_batch};
use bake_core::{style::Transform2D, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::{FocusChange, HostCall, NativeHostConfig};
use jni::{
    JNIEnv, JavaVM,
    objects::{JByteArray, JFloatArray, JIntArray, JLongArray, JObject, JObjectArray, JString},
    sys,
};
use std::{env::consts::EXE_SUFFIX, ffi::c_void, path::PathBuf, process::Command, ptr::null_mut};

// Add the direct receiver to the array-recording fixture at compile time.
// Only this test copies the borrowed lanes to make a trace available after return.
const DIRECT_RECEIVER: &str = r#"
    final java.util.ArrayList<String> table = new java.util.ArrayList<>();
    java.lang.ref.WeakReference<java.nio.ByteBuffer> previous = new java.lang.ref.WeakReference<>(null);
    int replacements, deltas, frames;
    void requestFrame() { frames++; }
    final com.sun.management.ThreadMXBean allocations =
        (com.sun.management.ThreadMXBean) java.lang.management.ManagementFactory.getThreadMXBean();

    int samples;
    final long[] totals = new long[11000];

    void applyCommitBatch(java.nio.ByteBuffer b, int n, int ni, int nf, int ns, int base, String[] delta) {
        if (!b.isDirect()) throw new AssertionError("heap buffer");
        if (previous.get() != b) {
            previous = new java.lang.ref.WeakReference<>(b);
            replacements++;
        }
        if (base == 0) table.clear();
        if (base != table.size()) throw new AssertionError("bad string epoch");
        if (delta != null) {
            deltas++;
            java.util.Collections.addAll(table, delta);
        }
        b.order(java.nio.ByteOrder.nativeOrder());
        byte[] tags = ops != null && ops.length == n ? ops : new byte[n];
        int[] words = ints != null && ints.length == ni ? ints : new int[ni];
        float[] values = floats != null && floats.length == nf ? floats : new float[nf];
        String[] text = strings != null && strings.length == ns ? strings : new String[ns];
        for (int i = 0; i < n; i++) tags[i] = b.get(i);
        int p = (n + 3) & ~3;
        for (int i = 0; i < ni; i++, p += 4) words[i] = b.getInt(p);
        for (int i = 0; i < nf; i++, p += 4) values[i] = b.getFloat(p);
        for (int i = 0; i < ns; i++, p += 4) text[i] = table.get(b.getInt(p));
        applyCommitBatch(tags, words, values, text);
        // Sample inside the cached JNI call so reflective method lookup for a separate measurement call
        // cannot pollute the interval, and in every call: a branch taken for the first time when the
        // measurement starts makes HotSpot leave the compiled code, and that allocates.
        totals[samples++ % totals.length] = allocations.getCurrentThreadAllocatedBytes();
    }
"#;

fn vm() -> (JavaVM, Vec<u8>) {
    let jdk = PathBuf::from(std::env::var_os("JAVA_HOME").expect("Android build JDK"));
    let dest = std::env::temp_dir().join(format!("android-commit-{}", std::process::id()));
    std::fs::create_dir(&dest).unwrap();
    let source = dest.join("CommitReceiver.java");
    let fixture = include_str!("../../tests/CommitReceiver.java")
        .trim_end()
        .strip_suffix('}')
        .unwrap();
    std::fs::write(&source, format!("{fixture}{DIRECT_RECEIVER}}}")).unwrap();
    assert!(
        Command::new(jdk.join(format!("bin/javac{EXE_SUFFIX}")))
            .arg("-d")
            .arg(&dest)
            .arg(&source)
            .status()
            .unwrap()
            .success()
    );
    let class = dest.join("CommitReceiver.class");
    let bytes = std::fs::read(&class).unwrap();
    std::fs::remove_file(source).unwrap();
    std::fs::remove_file(class).unwrap();
    std::fs::remove_dir(dest).unwrap();
    type Create = unsafe extern "system" fn(
        *mut *mut sys::JavaVM,
        *mut *mut c_void,
        *mut sys::JavaVMInitArgs,
    ) -> i32;
    let server = if cfg!(windows) {
        "bin/server"
    } else {
        "lib/server"
    };
    let path = jdk.join(server).join(libloading::library_filename("jvm"));
    // SAFETY: load the build JDK's invocation API with its JNI signature. HotSpot
    // and its background threads need the library for the lifetime of the process.
    unsafe {
        let lib = libloading::Library::new(&path)
            .unwrap_or_else(|err| panic!("cannot load {}: {err}", path.display()));
        let create = *lib.get::<Create>(b"JNI_CreateJavaVM\0").unwrap();
        std::mem::forget(lib);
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
            trace: vec![],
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
                } => Some((view.0, node_id.bits())),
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
        for field in ["transforms", "opacities"] {
            assert_eq!(env.get_field(&host, field, "I").unwrap().i().unwrap(), 1);
        }
        assert_eq!(doc.layout_runs, layouts);
        assert!(!doc.host.has_pending_commit());
        #[cfg(feature = "hermes")]
        {
            let rt = bake_jsi::BakeRuntime::new(&mut **doc, &Default::default(), 320., 480., 1.);
            rt.eval_bundle(
                br#"
                const expected = __bn.key(__bn.takeHydrationTree().children[0].h);
                globalThis.__bnDispatch = (key, type) => {
                    if (type === 'pointerover' || type === 'closerequest') return key === 0 ? 1 : 0;
                    return key === expected && type === 'press' ? 3 : 0;
                };
            "#,
                "dispatch.js",
            )
            .unwrap();
            inst.runtime = Some(rt);
            for (target, kind, expected) in [
                (0, "pointerover", 1),
                (0, "closerequest", 1),
                (id ^ (1 << 32), "closerequest", 0),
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
        #[cfg(feature = "hermes")]
        {
            // A call of a bundle that still starts changes a global, and the same bundle reads it.
            inst.starting = inst.runtime.take();
            let name = env.new_string("__bnAllowedMethods").unwrap();
            let lists = env.new_string("late").unwrap();
            super::Java_com_bakenative_BakeNativeRootView_nativeSetGlobal(
                env.unsafe_clone(),
                JObject::null().into(),
                handle,
                name,
                lists.into(),
            );
            let page = inst.starting.as_ref().unwrap();
            page.eval_bundle(
                b"if (globalThis.__bnAllowedMethods !== 'late') throw new Error('the page has the old lists');",
                "late.js",
            )
            .unwrap();
            inst.runtime = inst.starting.take();
        }
        #[cfg(feature = "hermes")]
        {
            use bake_core::motion::{ActiveTransition, Easing, MotionProp};
            let ptr = &mut *inst as *mut AndroidDirectInstance;
            let js = super::jsi_bridge::build_jsi_env(ptr, null_mut(), c"android".as_ptr());
            let commit = js.on_commit.unwrap();
            commit(js.ctx, Default::default());
            assert_eq!(env.get_field(&host, "frames", "I").unwrap().i().unwrap(), 0);
            inst.doc.start_transition(ActiveTransition {
                node: child,
                prop: MotionProp::Opacity,
                prop_name: "opacity".into(),
                start_ms: 0.,
                duration_ms: 100.,
                delay_ms: 0.,
                easing: Easing::Linear,
                from: 0.25,
                to: 1.,
                from_color: 0,
                to_color: 0,
                is_animation: false,
                animation_name: String::new(),
            });
            commit(js.ctx, Default::default());
            assert_eq!(env.get_field(&host, "frames", "I").unwrap().i().unwrap(), 1);
            assert_eq!(inst.doc.tick_motion(100.)[0].name, "opacity");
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
            [HostCall::SetFocus { focused: FocusChange::Focus, .. }]
        ));
        doc.focus_node(null_mut(), false);
        assert!(matches!(
            &last(&mut env)[..],
            [HostCall::SetFocus { focused: FocusChange::Blur, .. }]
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
        check_direct_reuse(&mut env, &host, &mut inst);
        check_order_commit(&mut env, &host, &mut inst);
        check_page_height_after_a_reset(&mut env, &host, &mut inst);
    }
    check_holds(&mut env, &host);
    check_locale_of_a_closed_root(&mut env, &host);
    check_first_page_color(&mut env, &host);
}

/// The activity can already have a viewport and a launch background before the bundle arrives.
fn check_first_page_color(env: &mut JNIEnv, host: &JObject) {
    use super::Java_com_bakenative_BakeNativeRootView_nativePageBackgroundArgb as query;

    let handle = create_instance(env, host);
    assert_ne!(handle, 0);
    let color = |env: &JNIEnv, inst: &AndroidDirectInstance| unsafe {
        query(
            env.unsafe_clone(),
            JObject::null().into(),
            super::encode::handle_from_ptr(inst),
        ) as u32
    };
    unsafe {
        let mut inst = Box::from_raw(handle as usize as *mut AndroidDirectInstance);
        for phase in ["cold start", "reload"] {
            assert_eq!(color(env, &inst), 0, "{phase}: before layout");
            inst.commit(320., 480.);
            assert_eq!(color(env, &inst), 0, "{phase}: viewport only");
            let doc = &mut inst.doc;
            let page = doc.create_baked_node(Tag::View);
            doc.insert_node(doc.root, page, null_mut());
            doc.commit(320., 480.);
            assert_eq!(color(env, &inst), 0xffff_ffff, "{phase}: unstyled page");
            let outside = inst.doc.create_node(Tag::View);
            inst.doc.insert_node(outside, page, null_mut());
            inst.commit(320., 480.);
            assert_eq!(color(env, &inst), 0, "{phase}: last child parked");
            let root = inst.doc.root;
            inst.doc.insert_node(root, page, null_mut());
            inst.commit(320., 480.);
            assert_eq!(color(env, &inst), 0xffff_ffff, "{phase}: child back");
            inst.doc
                .load_stylesheet("body { background-color: transparent }");
            inst.commit(320., 480.);
            assert_eq!(color(env, &inst), 0xffff_ffff, "{phase}: transparent body");
            inst.doc.set_attr(
                page,
                "style",
                Some("width:320px;height:480px;background:#0a0a0a"),
            );
            inst.commit(320., 480.);
            assert_eq!(color(env, &inst), 0xff0a_0a0a, "{phase}: dark page");
            inst.reset_document(env).unwrap();
        }
    }
}

/// Kotlin closes the root while functions further out still use the instance. The last one that returns frees it, once,
/// whichever that is, and an exception of the closing code still reaches the caller.
fn check_holds(env: &mut JNIEnv, host: &JObject) {
    use super::instance::{hold, hold_mut};
    use super::{
        Java_com_bakenative_BakeNativeRootView_nativeDestroy as destroy,
        Java_com_bakenative_BakeNativeRootView_nativeReset as reset,
        Java_com_bakenative_BakeNativeRootView_nativeTrimMemory as trim,
    };
    let freed = |env: &mut JNIEnv| env.get_field(host, "freed", "I").unwrap().i().unwrap();
    let end = |env: &mut JNIEnv, handle| unsafe {
        destroy(env.unsafe_clone(), JObject::null().into(), handle) != 0
    };

    // A trim frees nodes that a function further out can still use, so it waits. The other root does not.
    let (used, other) = (create_instance(env, host), create_instance(env, host));
    unsafe {
        let trimmed = |handle| trim(env.unsafe_clone(), JObject::null().into(), handle, 0) != 0;
        let (outer, instance) = hold_mut(used);
        let node = instance.doc.create_node(Tag::View);
        bake_core::doc::Doc::release_node_async(node);
        let nodes = instance.doc.live_nodes;
        assert!(!trimmed(used));
        assert_eq!(instance.doc.live_nodes, nodes);
        assert!(trimmed(other));
        drop(outer);
        assert!(trimmed(used));
        assert_eq!(hold_mut(used).1.doc.live_nodes, nodes - 1);
        assert!(trimmed(0), "a closed root has nothing to wait for");
    }
    assert!(end(env, used) && end(env, other));

    let alone = create_instance(env, host);
    assert!(end(env, alone), "nothing uses it");
    assert_eq!(freed(env), 0, "Kotlin knows by the result");

    for (round, thrown) in [false, true].into_iter().enumerate() {
        let handle = create_instance(env, host);
        unsafe {
            let (outer, _) = hold(handle);
            let (inner, instance) = hold_mut(handle);
            reset(env.unsafe_clone(), JObject::null().into(), handle);
            assert!(env.exception_check().unwrap(), "a reset waits for the caller");
            env.exception_clear().unwrap();
            assert!(!end(env, handle));
            if thrown {
                env.throw_new("java/lang/IllegalStateException", "after").unwrap();
            }
            // JavaScript can return first, or the core: the holds do not nest.
            let (first, last) = if thrown { (outer, inner) } else { (inner, outer) };
            drop(first);
            instance.doc.commit(320., 480.);
            drop(last);
        }
        assert_eq!(env.exception_check().unwrap(), thrown);
        env.exception_clear().unwrap();
        assert_eq!(freed(env), round as i32 + 1, "once, after the last hold");
    }
}

/// The language set after the root was closed: with the handle of a closed root nothing is read or called, and while a
/// function further out still holds the instance, the call neither fails nor frees it.
fn check_locale_of_a_closed_root(env: &mut JNIEnv, host: &JObject) {
    use super::instance::hold;
    use super::{
        Java_com_bakenative_BakeNativeRootView_nativeDestroy as destroy,
        Java_com_bakenative_BakeNativeRootView_nativeSetLocale as set_locale,
    };
    fn text<'local>(env: &mut JNIEnv<'local>, value: &str) -> JString<'local> {
        env.new_string(value).unwrap()
    }
    let freed = |env: &mut JNIEnv| env.get_field(host, "freed", "I").unwrap().i().unwrap();
    let set = |env: &mut JNIEnv, handle| {
        let (tag, intl) = (text(env, "ar"), text(env, "ar-EG"));
        let (none, property) = (JString::from(JObject::null()), text(env, "root.language"));
        unsafe {
            let class = JObject::null().into();
            set_locale(env.unsafe_clone(), class, handle, tag, 1, intl, none, property, 1);
        }
        assert!(!env.exception_check().unwrap());
    };
    let before = freed(env);
    set(env, 0);

    let handle = create_instance(env, host);
    unsafe {
        let (outer, _) = hold(handle);
        assert_eq!(destroy(env.unsafe_clone(), JObject::null().into(), handle), 0);
        set(env, handle);
        assert_eq!(freed(env), before, "the function further out still uses it");
        drop(outer);
    }
    assert_eq!(freed(env), before + 1, "once, after the last hold");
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

/// The bytes the thread had allocated at the end of each of the last `flushes` calls, with the counter reset before.
fn allocation_totals(env: &mut JNIEnv, host: &JObject, flushes: usize, mut flush: impl FnMut(usize)) -> Vec<i64> {
    env.set_field(host, "samples", "I", jni::objects::JValue::Int(0))
        .unwrap();
    for n in 0..flushes {
        flush(n);
    }
    let samples = env.get_field(host, "samples", "I").unwrap().i().unwrap();
    assert_eq!(samples as usize, flushes, "one sample for each flush");
    let array: JLongArray = env.get_field(host, "totals", "[J").unwrap().l().unwrap().into();
    let mut totals = vec![0; flushes];
    env.get_long_array_region(&array, 0, &mut totals).unwrap();
    assert!(totals.iter().all(|&total| total > 0), "the JVM does not count allocated bytes");
    totals
}

fn check_direct_reuse(env: &mut JNIEnv, host: &JObject, inst: &mut AndroidDirectInstance) {
    use crate::batch::AndroidFlushSink;
    let sink = &mut inst.doc.host.sink;
    let mut input = PackedCommitBatch {
        trace: vec![],
        ops: vec![11],
        ints: vec![1, 0, 0, -1, 16384],
        floats: vec![1.25; 16384],
        strings: vec!["unique\0\u{1f370}".into()],
    };
    let count = |env: &mut JNIEnv, name| env.get_field(host, name, "I").unwrap().i().unwrap();
    let buffers = count(env, "replacements");
    let deltas = count(env, "deltas");
    sink.flush_batch(&input);
    assert_eq!(batch(env, host), input);
    assert_eq!(count(env, "replacements"), buffers + 1);
    input.ints[4] = 1;
    input.floats.truncate(1);
    // Warm the receiver and its reusable trace arrays before counting JNI allocations.
    let commits = count(env, "commits");
    let totals = allocation_totals(env, host, 11000, |n| {
        input.floats[0] = n as f32;
        sink.flush_batch(&input);
    });
    assert_eq!(count(env, "commits"), commits + 11000);
    let bytes = totals[10999] - totals[9999];
    println!("JNI allocation: {bytes} bytes over 1000 commits");
    assert_eq!(bytes, 0, "JVM bytes for 1000 JNI flushes");
    assert_eq!(batch(env, host), input);
    assert_eq!(count(env, "replacements"), buffers + 1);
    assert_eq!(count(env, "deltas"), deltas + 1);

    // One new `float[2]` in 1000 commits has to show, so a zero above is not a counter that stands still.
    let totals = allocation_totals(env, host, 1000, |n| {
        input.floats.resize(if n == 500 { 2 } else { 1 }, 0.0);
        sink.flush_batch(&input);
    });
    assert!(totals[500] - totals[499] >= 24, "the planted array was not counted");
}

/// A reload makes a new document, and the host forgets the old height. The same page has to tell it again.
unsafe fn check_page_height_after_a_reset(env: &mut JNIEnv, host: &JObject, inst: &mut AndroidDirectInstance) {
    unsafe {
        for time in ["first", "after a reset"] {
            inst.reset_document(env).unwrap();
            let doc = &mut inst.doc;
            let line = doc.create_baked_node(Tag::View);
            doc.set_attr(line, "style", Some("height:40px;flex-shrink:0"));
            doc.insert_node(doc.root, line, null_mut());
            doc.commit(320., 480.);
            let heights: Vec<_> = decode_packed_batch(&batch(env, host))
                .iter()
                .filter_map(|op| match op {
                    HostCall::SetPageHeight { height, .. } => Some(*height),
                    _ => None,
                })
                .collect();
            assert_eq!(heights, [40.], "{time}");
        }
        inst.reset_document(env).unwrap();
    }
}

/// A commit that changes the `order` of a wrapper moves the box painted out of it too. Both are moves
/// of views the host already has, so the JVM allocates nothing for the commit.
unsafe fn check_order_commit(env: &mut JNIEnv, host: &JObject, inst: &mut AndroidDirectInstance) {
    unsafe {
        inst.reset_document(env).unwrap();
        let doc = &mut inst.doc;
        doc.load_stylesheet(
            ".context { position: relative; z-index: 0; width: 300px }
            .box { width: 100px; height: 40px }
            .front { position: relative; z-index: 1 }
            .later { order: 1 }",
        );
        let root = doc.root;
        let mut add = |parent, class: &str| {
            let node = doc.create_baked_node(Tag::View);
            doc.set_class_list(node, class);
            doc.insert_node(parent, node, null_mut());
            node
        };
        let context = add(root, "context");
        let wrapper = add(context, "box");
        add(context, "box");
        let lifted = add(wrapper, "box front");
        doc.commit(320., 480.);

        let mut turn = |later: bool| {
            doc.set_class_list(wrapper, if later { "box later" } else { "box" });
            doc.commit(320., 480.);
        };
        // The receiver makes new trace arrays when a lane changes its length, so both turns must be equally long.
        let [there, back] = [true, false].map(|later| {
            turn(later);
            let sent = batch(env, host);
            let calls = decode_packed_batch(&sent);
            let moved: Vec<_> = calls
                .iter()
                .filter_map(|op| match op {
                    HostCall::InsertChild { parent, child, .. } => Some((parent.0, child.0)),
                    _ => None,
                })
                .collect();
            let context = (*context).view.addr();
            let expected = [wrapper, lifted].map(|node| (context, (*node).view.addr()));
            assert_eq!(moved, expected, "later: {later}");
            assert!(
                !calls.iter().any(|op| matches!(op, HostCall::RemoveChild { .. })),
                "later: {later}: a removed view loses its touches and focus"
            );
            [sent.ops.len(), sent.ints.len(), sent.floats.len(), sent.strings.len()]
        });
        assert_eq!(there, back);

        let totals = allocation_totals(env, host, 11000, |n| turn(n % 2 == 0));
        let bytes = totals[10999] - totals[9999];
        println!("order commit allocation: {bytes} bytes over 1000 commits");
        assert_eq!(bytes, 0, "JVM bytes for 1000 commits that change `order`");
        inst.reset_document(env).unwrap();
    }
}
