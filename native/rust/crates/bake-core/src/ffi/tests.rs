//! Exercise the frozen C surface with documents constructed through that same surface.
use super::*;
use crate::baked::{BakedError, encode_baked_from_doc};
use crate::style_keys::HANDLER_PRESS;
use crate::tags::{Tag, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_TABBAR, VIEW_KIND_VIDEO};
use std::ffi::CStr;
use std::ptr::{null, null_mut};

#[derive(Default)]
struct Calls {
    kinds: Vec<u32>,
    custom: Vec<(u32, u32)>,
    handlers: Vec<(*mut c_void, *mut Node, u32)>,
}

unsafe extern "C" fn create(ctx: *mut c_void, kind: u32) -> *mut c_void {
    let calls = &mut *ctx.cast::<Calls>();
    calls.kinds.push(kind);
    (calls.kinds.len() + 1) as *mut c_void
}

unsafe extern "C" fn create_custom(ctx: *mut c_void, kind: u32, id: u32) -> *mut c_void {
    (*ctx.cast::<Calls>()).custom.push((kind, id));
    100 as *mut c_void
}

unsafe extern "C" fn bind(ctx: *mut c_void, view: *mut c_void, node: *mut Node, mask: u32) {
    (*ctx.cast::<Calls>()).handlers.push((view, node, mask));
}

#[test]
fn c_host_preserves_platform_kinds_custom_ids_and_node_pointers() {
    let mut calls = Calls::default();
    let host = HostCallbacks {
        ctx: std::ptr::from_mut(&mut calls).cast(),
        create_view: Some(create),
        create_custom_view: Some(create_custom),
        set_handlers: Some(bind),
        ..Default::default()
    };
    unsafe {
        assert!(bake_doc_new(null(), null_mut()).is_null());
        let doc = bake_doc_new(&host, std::ptr::dangling_mut());
        let root = bake_doc_root(doc);
        use crate::custom_view::*;
        for id in [CUSTOM_TYPE_HEADER, CUSTOM_TYPE_TABBAR, CUSTOM_TYPE_VIDEO] {
            let node = bake_node_create_custom(doc, id);
            bake_node_insert(root, node, null_mut());
            bake_node_release_async(node);
        }
        let id = bake_doc_register_custom_view(doc, c"Meter".as_ptr(), 5);
        let meter = bake_node_create_custom(doc, id);
        bake_node_set_handlers(meter, HANDLER_PRESS);
        bake_node_insert(root, meter, null_mut());
        bake_node_release_async(meter);
        bake_doc_commit(doc, 320., 480., null_mut());
        for kind in [VIEW_KIND_HEADER, VIEW_KIND_TABBAR, VIEW_KIND_VIDEO] {
            assert!(calls.kinds.contains(&kind));
        }
        assert_eq!(calls.custom, [(VIEW_KIND_CUSTOM, id)]);
        assert!(
            calls
                .handlers
                .contains(&(bake_node_view(meter), meter, HANDLER_PRESS))
        );
        for json in [bake_doc_layout_dump_json(doc), bake_doc_a11y_json(doc)] {
            assert!(!json.is_null());
            let text = CStr::from_ptr(json).to_str().unwrap();
            serde_json::from_str::<serde_json::Value>(text).unwrap();
            bake_core_string_free(json);
        }
        bake_doc_free(doc);
    }
}

#[test]
fn checked_snapshot_rejects_wrong_bytecode_before_adopting_nodes() {
    use bake_host::MockHostConfig;
    let mut source = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        let node = source.create_node(Tag::View);
        source.insert_node(source.root, node, null_mut());
        Doc::release_node_async(node);
        let bytes = encode_baked_from_doc(&source, "", 0, 42, 320., 480.);
        let doc = bake_doc_new(&Default::default(), null_mut());
        let load = |id| bake_doc_load_baked_checked(doc, bytes.as_ptr(), bytes.len(), id);
        assert_eq!(load(41), BakedError::HbcMismatch as i32);
        assert!(bake_node_first_child(bake_doc_root(doc)).is_null());
        assert_eq!(load(42), BakedError::Ok as i32);
        assert!(!bake_node_first_child(bake_doc_root(doc)).is_null());
        bake_doc_free(doc);
    }
}

#[test]
fn invalid_manifest_clears_every_output_without_overwriting_canaries() {
    let mut buffers = [[7; 2]; 4];
    let [screen, group, frame, params] = &mut buffers;
    unsafe {
        let result = bake_resolve_screen(
            [0xffu8].as_ptr().cast(),
            1,
            null(),
            null(),
            null(),
            null(),
            screen.as_mut_ptr(),
            1,
            group.as_mut_ptr(),
            1,
            frame.as_mut_ptr(),
            1,
            params.as_mut_ptr(),
            1,
            null_mut(),
        );
        assert_eq!(result, 1);
    }
    assert_eq!(buffers, [[0, 7]; 4]);
}

#[test]
fn the_languages_of_the_host_choose_the_app_language() {
    use std::ffi::CStr;
    let manifest =
        r#"{"app":"shop","locales":["en","ar"],"screens":{"home":{"file":"home.baked"}}}"#;
    let mut frame = [0; 64];
    let mut out = std::mem::MaybeUninit::<BakeAppLocale>::uninit();
    let system = [c"fr-FR".as_ptr(), c"ar-EG".as_ptr()];
    let languages = BakeLanguages {
        host: c"de".as_ptr(),
        saved: null(),
        system: system.as_ptr(),
        system_count: system.len(),
    };
    unsafe {
        let result = bake_resolve_screen(
            manifest.as_ptr().cast(),
            manifest.len(),
            null(),
            null(),
            null(),
            &languages,
            null_mut(),
            0,
            null_mut(),
            0,
            frame.as_mut_ptr(),
            frame.len(),
            null_mut(),
            0,
            out.as_mut_ptr(),
        );
        assert_eq!(
            (result, frame[0]),
            (0, 0),
            "Arabic has no baked screen, without an error"
        );
        let out = out.assume_init();
        let text = |field: &[std::ffi::c_char]| {
            CStr::from_ptr(field.as_ptr()).to_str().unwrap().to_owned()
        };
        assert_eq!(
            (text(&out.tag), text(&out.dir)),
            ("ar".to_owned(), "rtl".to_owned())
        );
        assert_eq!(text(&out.intl), "ar-EG");
        assert!(text(&out.host_unmatched).contains("\"de\""));

        let key = bake_saved_locale_key(manifest.as_ptr().cast(), manifest.len());
        assert_eq!(CStr::from_ptr(key), c"BakeNativeAppLocale.shop");
        bake_core_string_free(key);
        assert!(bake_saved_locale_key(null(), 0).is_null());
    }
}

#[test]
fn a_long_message_is_cut_between_two_characters() {
    // 511 bytes fit: 170 characters of 3 bytes and one byte of the next.
    let locale = BakeAppLocale::from(&crate::locale::AppLocale {
        host_unmatched: Some("한".repeat(200)),
        ..Default::default()
    });
    let text = unsafe { CStr::from_ptr(locale.host_unmatched.as_ptr()) };
    assert_eq!(text.to_str(), Ok("한".repeat(170).as_str()));
}

#[test]
fn saved_language_is_the_first_read_for_each_app_in_this_launch() {
    fn resolve(app: &str, saved: Option<&CStr>, host: Option<&CStr>) -> String {
        let manifest = format!(r#"{{"app":"{app}","locales":["en","ko"]}}"#);
        let system = [c"ko".as_ptr()];
        let languages = BakeLanguages {
            host: host.map_or(null(), CStr::as_ptr),
            saved: saved.map_or(null(), CStr::as_ptr),
            system: system.as_ptr(),
            system_count: system.len(),
        };
        let mut out = std::mem::MaybeUninit::<BakeAppLocale>::uninit();
        unsafe {
            assert_eq!(
                bake_resolve_screen(
                    manifest.as_ptr().cast(),
                    manifest.len(),
                    null(),
                    null(),
                    null(),
                    &languages,
                    null_mut(),
                    0,
                    null_mut(),
                    0,
                    null_mut(),
                    0,
                    null_mut(),
                    0,
                    out.as_mut_ptr(),
                ),
                0
            );
            CStr::from_ptr(out.assume_init().tag.as_ptr())
                .to_str()
                .unwrap()
                .to_owned()
        }
    }

    let first = resolve("ffi-shop", Some(c"ko"), None);
    let next = resolve("ffi-shop", Some(c"en"), None);
    let absent = resolve("ffi-bank", None, None);
    let later = resolve("ffi-bank", Some(c"en"), None);
    assert_eq!([first, next, absent, later], ["ko", "ko", "ko", "ko"]);
    assert_eq!(resolve("ffi-books", Some(c"en"), None), "en");
    assert_eq!(resolve("ffi-shop", None, Some(c"en")), "en");
    assert_eq!(resolve("", Some(c"ko"), None), "ko");
    assert_eq!(resolve("", Some(c"en"), None), "en");
    crate::locale::forget_saved_locale("BakeNativeAppLocale.ffi-shop");
    assert_eq!(resolve("ffi-shop", Some(c"en"), None), "en");
    assert_eq!(resolve("ffi-bank", Some(c"en"), None), "ko");
}
