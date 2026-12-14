//! WebAssembly bridge for BakeNative Studio (`bake-wasm`).
//!
//! Runs the real `bake-core` document tree, `bake-css` cascade, `Taffy 0.16` layout engine,
//! and binary `.baked` (`BN2B`) fail-closed loader inside the browser via `wasm32-unknown-unknown`.
//!
//! Browser hosts provide proportional text measurement via the imported `env.env_measure_text`
//! function (backed by Canvas 2D `measureText` + line wrapping) so Taffy computes accurate
//! geometry for arbitrary fonts and scripts.

#![allow(unsafe_op_in_unsafe_fn)]

mod compat;
mod dto;
mod format;
mod host;
mod inspector;
mod paint;
mod session;

use bake_core::baked::BakedError;

pub use dto::DetectedParam;
pub use session::StudioSession;

// ---------------------------------------------------------------------------
// Raw C / WebAssembly ABI
// ---------------------------------------------------------------------------

#[unsafe(no_mangle)]
pub extern "C" fn wasm_alloc(size: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(size.max(1));
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wasm_dealloc(ptr: *mut u8, size: usize) {
    if !ptr.is_null() {
        let _ = Vec::from_raw_parts(ptr, 0, size.max(1));
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn studio_create() -> *mut StudioSession {
    Box::into_raw(Box::new(StudioSession::new()))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn studio_destroy(session: *mut StudioSession) {
    if !session.is_null() {
        drop(Box::from_raw(session));
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn studio_load_baked(
    session: *mut StudioSession,
    bytes_ptr: *const u8,
    bytes_len: usize,
    params_ptr: *const u8,
    params_len: usize,
) -> i32 {
    if session.is_null() || bytes_ptr.is_null() {
        return BakedError::NullArg as i32;
    }
    let s = &mut *session;
    let bytes = std::slice::from_raw_parts(bytes_ptr, bytes_len);
    let params = if !params_ptr.is_null() && params_len > 0 {
        std::str::from_utf8(std::slice::from_raw_parts(params_ptr, params_len)).ok()
    } else {
        None
    };
    match s.load_baked(bytes, params) {
        Ok(_) => 0,
        Err(err) => {
            s.set_last_error(err.as_cstr().to_bytes().to_vec());
            err as i32
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn studio_set_params(
    session: *mut StudioSession,
    params_ptr: *const u8,
    params_len: usize,
) -> i32 {
    if session.is_null() {
        return BakedError::NullArg as i32;
    }
    let s = &mut *session;
    if !s.has_raw_bytes() {
        return BakedError::TooShort as i32;
    }
    let params = if !params_ptr.is_null() && params_len > 0 {
        std::str::from_utf8(std::slice::from_raw_parts(params_ptr, params_len)).ok()
    } else {
        None
    };
    match s.reload_with_params(params) {
        Ok(_) => 0,
        Err(err) => {
            s.set_last_error(err.as_cstr().to_bytes().to_vec());
            err as i32
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn studio_commit(
    session: *mut StudioSession,
    width: f32,
    height: f32,
    dpr: f32,
    dark_mode: u32,
    rtl: u32,
    safe_top: f32,
    safe_right: f32,
    safe_bottom: f32,
    safe_left: f32,
) -> i32 {
    if session.is_null() {
        return -1;
    }
    let s = &mut *session;
    match s.commit_and_snapshot(
        width,
        height,
        dpr,
        dark_mode != 0,
        rtl != 0,
        [safe_top, safe_right, safe_bottom, safe_left],
    ) {
        Ok(()) => 0,
        Err(msg) => {
            s.set_last_error(msg.into_bytes());
            -2
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn studio_set_scroll(
    session: *mut StudioSession,
    node_id: u32,
    sx: f32,
    sy: f32,
) -> i32 {
    if session.is_null() {
        return -1;
    }
    let s = &mut *session;
    match s.set_scroll(node_id, sx, sy) {
        Ok(()) => 0,
        Err(msg) => {
            s.set_last_error(msg.into_bytes());
            -2
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn studio_get_snapshot_ptr(session: *const StudioSession) -> *const u8 {
    if session.is_null() {
        return std::ptr::null();
    }
    (*session).snapshot_bytes().as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn studio_get_snapshot_len(session: *const StudioSession) -> usize {
    if session.is_null() {
        return 0;
    }
    (*session).snapshot_bytes().len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn studio_get_error_ptr(session: *const StudioSession) -> *const u8 {
    if session.is_null() {
        return std::ptr::null();
    }
    (*session).last_error_bytes().as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn studio_get_error_len(session: *const StudioSession) -> usize {
    if session.is_null() {
        return 0;
    }
    (*session).last_error_bytes().len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::baked::{encode_baked_from_doc, load_baked_with_params};
    use bake_core::doc::{Doc, HostCallbacks};
    use bake_core::style_keys::{StyleKey, UNIT_POINT};
    use bake_core::tags::Tag;

    #[test]
    fn loads_baked_runs_layout_and_serializes_paint_scene() {
        let mut src = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            let root = src.root;
            let card = src.create_baked_node(Tag::Div);
            src.set_class_list(card, "card");
            src.set_style(card, StyleKey::Width, 300.0, UNIT_POINT);
            src.set_style(card, StyleKey::PaddingTop, 16.0, UNIT_POINT);
            src.set_style(card, StyleKey::PaddingBottom, 16.0, UNIT_POINT);
            src.set_style(card, StyleKey::PaddingLeft, 16.0, UNIT_POINT);
            src.set_style(card, StyleKey::PaddingRight, 16.0, UNIT_POINT);
            src.set_style(card, StyleKey::BackgroundColor, 0xFF1E293Bu32 as f64, UNIT_POINT);
            src.insert_node(root, card, std::ptr::null_mut());

            let txt = src.create_baked_node(Tag::Text);
            src.set_text(txt, "Hello \u{001E}bn:param:name\u{001F}World\u{001E}");
            src.set_style(txt, StyleKey::Color, 0xFFFFFFFFu32 as f64, UNIT_POINT);
            src.set_style(txt, StyleKey::FontSize, 18.0, UNIT_POINT);
            src.insert_node(card, txt, std::ptr::null_mut());
        }
        let css = ".card { border-radius: 12px; } @media (prefers-color-scheme: dark) { .card { background-color: #09090b; } }";
        let bytes = encode_baked_from_doc(&src, css, 0, 0xABCD_1234, 390.0, 844.0);

        let mut session = StudioSession::new();
        let header = session
            .load_baked(&bytes, Some(r#"{"name":"Studio"}"#))
            .expect("load_baked succeeds");
        assert_eq!(header.node_count, 2);
        assert_eq!(header.ref_width, 390.0);

        session
            .commit_and_snapshot(390.0, 844.0, 2.0, false, false, [47.0, 0.0, 34.0, 0.0])
            .expect("commit succeeds");

        let val: serde_json::Value =
            serde_json::from_slice(session.snapshot_bytes()).expect("valid json");
        assert_eq!(val["header"]["nodeCount"], 2);
        assert_eq!(val["header"]["detectedParams"][0]["key"], "name");
        assert_eq!(val["header"]["detectedParams"][0]["fallback"], "World");
        assert_eq!(val["paint"].as_array().unwrap().len(), 2);
        // `div` uses CSS default `box-sizing: content-box`, so width 300 + 16*2 padding = 332
        assert_eq!(val["paint"][0]["bounds"]["w"], 332.0);
        assert_eq!(val["paint"][1]["content"]["kind"], "text");
        assert_eq!(val["paint"][1]["content"]["text"], "Hello Studio");

        // Re-commit in dark mode: CSS media query updates .card background (inline style still wins on inline bg,
        // verify darkMode flag updates cleanly).
        session
            .commit_and_snapshot(390.0, 844.0, 2.0, true, false, [0.0; 4])
            .expect("dark commit succeeds");
        let dark_val: serde_json::Value =
            serde_json::from_slice(session.snapshot_bytes()).expect("valid dark json");
        assert_eq!(dark_val["viewport"]["darkMode"], true);
    }

    #[test]
    fn rejects_invalid_baked_buffer_fail_closed() {
        let mut session = StudioSession::new();
        let err = session.load_baked(b"not a baked file", None).unwrap_err();
        assert_eq!(err, BakedError::TooShort);
    }

    #[test]
    fn upgrades_append_only_v2_kind_table_and_rejects_v3_tags_in_v2() {
        let mut src = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            let card = src.create_baked_node(Tag::Div);
            src.insert_node(src.root, card, std::ptr::null_mut());
        }
        let mut v2_bytes = encode_baked_from_doc(&src, "", 0, 0, 390.0, 844.0);
        // Simulate a v2 kind-table .baked file (e.g. built before Tag::Legend = 70 was appended).
        v2_bytes[14..16].copy_from_slice(&2u16.to_le_bytes());

        // Strict bake-core still fails closed on kind table mismatch.
        let mut strict_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        assert_eq!(
            load_baked_with_params(&mut strict_doc, &v2_bytes, None, None).unwrap_err(),
            BakedError::BadKindTable
        );

        // Studio upgrades append-only v2 files cleanly when all tags are < 70.
        let mut session = StudioSession::new();
        let header = session
            .load_baked(&v2_bytes, None)
            .expect("Studio loads append-only v2 .baked cleanly");
        assert_eq!(header.node_count, 1);

        // Forged v2 buffer carrying v3 tag Legend (70) must still be rejected.
        let mut src_legend = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            let legend = src_legend.create_baked_node(Tag::Legend);
            src_legend.insert_node(src_legend.root, legend, std::ptr::null_mut());
        }
        let mut bad_v2 = encode_baked_from_doc(&src_legend, "", 0, 0, 390.0, 844.0);
        bad_v2[14..16].copy_from_slice(&2u16.to_le_bytes());
        assert_eq!(
            session.load_baked(&bad_v2, None).unwrap_err(),
            BakedError::BadKindTable
        );
    }

    #[test]
    fn wasm_c_abi_handles_null_and_roundtrip() {
        unsafe {
            assert_eq!(
                studio_load_baked(std::ptr::null_mut(), std::ptr::null(), 0, std::ptr::null(), 0),
                BakedError::NullArg as i32
            );
            assert_eq!(studio_commit(std::ptr::null_mut(), 390.0, 844.0, 2.0, 0, 0, 0.0, 0.0, 0.0, 0.0), -1);
            assert_eq!(studio_set_scroll(std::ptr::null_mut(), 0, 0.0, 0.0), -1);
            assert!(studio_get_snapshot_ptr(std::ptr::null()).is_null());
            assert_eq!(studio_get_snapshot_len(std::ptr::null()), 0);
            assert!(studio_get_error_ptr(std::ptr::null()).is_null());
            assert_eq!(studio_get_error_len(std::ptr::null()), 0);

            let session = studio_create();
            assert!(!session.is_null());
            let bad = b"short";
            let rc = studio_load_baked(session, bad.as_ptr(), bad.len(), std::ptr::null(), 0);
            assert_eq!(rc, BakedError::TooShort as i32);
            assert!(studio_get_error_len(session) > 0);
            assert!(!studio_get_error_ptr(session).is_null());

            let buf = wasm_alloc(32);
            assert!(!buf.is_null());
            wasm_dealloc(buf, 32);
            studio_destroy(session);
        }
    }

    #[test]
    fn all_committed_studio_samples_load_strictly_with_current_core() {
        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let samples_dir = manifest_dir.join("../../../../docs/public/studio/samples");
        for rel in [
            "norrow/frame.baked",
            "market-ticker.baked",
            "ios-swiftui-connect.baked",
        ] {
            let path = samples_dir.join(rel);
            let bytes = std::fs::read(&path)
                .unwrap_or_else(|e| panic!("missing studio sample {}: {e}", path.display()));
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            let header = load_baked_with_params(&mut doc, &bytes, None, None).unwrap_or_else(|e| {
                panic!(
                    "committed studio sample {} failed strict bake-core load ({e:?}); regenerate with `node docs/scripts/build-studio-wasm.ts`",
                    path.display()
                )
            });
            assert!(header.node_count > 0, "sample {rel} has no nodes");
        }
    }
}
