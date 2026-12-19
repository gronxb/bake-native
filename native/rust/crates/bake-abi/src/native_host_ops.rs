//! UIKit document ops entry points. Node handles must come from the native API.
#![allow(unsafe_op_in_unsafe_fn)]
use super::borrowed;
use bake_core::{
    baked::{BakedError, load_baked_with_params},
    doc::{CommitStats, DocHooks, NativeDoc},
    node::Node,
    style::AppliedBgImageSpec,
    style_keys::StyleKey,
    tags::Tag,
};
use std::ffi::{c_char, c_void};

type FontMetrics = unsafe extern "C" fn(*mut c_void, f32, u16, *mut f32, *mut f32, *mut f32) -> u8;
type MotionEnd = unsafe extern "C" fn(*mut c_void, *mut Node, u8, *const u8, usize, f64);
type BackgroundImage =
    unsafe extern "C" fn(*mut c_void, *mut c_void, *const u8, usize, *const AppliedBgImageSpec);

/// Install the context shared by styled text, baseline metrics and lifecycle hooks.
/// The native vtable keeps its own context for ordinary shaping and view operations.
/// # Safety
/// Pass a live document or null. Serialize on its thread. Keep callbacks and ctx
/// alive through replacement or free. Callbacks must not unwind, retain borrowed
/// slices or reenter the document. Queue motion events until the tick returns.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_hooks(
    doc: *mut NativeDoc,
    ctx: *mut c_void,
    font_metrics: Option<FontMetrics>,
    on_motion_end: Option<MotionEnd>,
    set_background_image: Option<BackgroundImage>,
) {
    if let Some(doc) = doc.as_mut() {
        doc.set_hooks(DocHooks {
            ctx,
            font_metrics,
            on_motion_end,
            set_background_image,
            measure_text: None,
        });
    }
}

/// # Safety
/// Pass a live native node or null and readable UTF-8 for len bytes.
/// Serialize on the document thread without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_set_text(
    node: *mut Node,
    text: *const c_char,
    len: usize,
) {
    if !node.is_null()
        && !(*node).doc.is_null()
        && let Some(value) = c_str_slice(text, len)
    {
        (*(*node).doc.cast::<NativeDoc>()).set_text(node, value);
    }
}

/// # Safety
/// Pass a live native node or null, serialized without reentry. Name and value
/// must be readable UTF-8 for the given lengths. A null value clears the attribute.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_set_attr(
    node: *mut Node,
    name: *const c_char,
    name_len: usize,
    value: *const c_char,
    len: usize,
) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(name) = c_str_slice(name, name_len) else {
        return;
    };
    let value = if value.is_null() {
        None
    } else {
        let Some(text) = c_str_slice(value, len) else {
            return;
        };
        Some(text)
    };
    (*(*node).doc.cast::<NativeDoc>()).set_attr(node, name, value);
}

/// # Safety
/// Pass a live native parent and its child or null, serialized without reentry.
/// Do not use borrowed handles after removal.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_remove(parent: *mut Node, child: *mut Node) {
    if !parent.is_null()
        && !child.is_null()
        && !(*parent).doc.is_null()
        && (*child).parent == parent
    {
        (*(*parent).doc.cast::<NativeDoc>()).remove_node(parent, child);
    }
}

pub(super) unsafe fn c_str_slice<'a>(ptr: *const c_char, len: usize) -> Option<&'a str> {
    std::str::from_utf8(borrowed(ptr.cast(), len)?).ok()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_canvas_presenter(
    doc: *mut NativeDoc,
    present: Option<bake_core::doc::CanvasPresenter>,
) {
    if let Some(doc) = doc.as_mut() {
        doc.present_canvas = present;
    }
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_load_baked_with_params(
    doc: *mut NativeDoc,
    bytes: *const u8,
    len: usize,
    expected_hbc_identity: u64,
    params_utf8: *const c_char,
    params_len: usize,
) -> i32 {
    if doc.is_null() || (bytes.is_null() && len > 0) {
        return BakedError::NullArg as i32;
    }
    let Some(slice) = borrowed(bytes, len) else {
        return BakedError::NullArg as i32;
    };
    let expected = if expected_hbc_identity == 0 {
        None
    } else {
        Some(expected_hbc_identity)
    };
    let params_opt = if params_utf8.is_null() || params_len == 0 {
        None
    } else {
        c_str_slice(params_utf8, params_len)
    };
    match load_baked_with_params(&mut *doc, slice, expected, params_opt) {
        Ok(_) => BakedError::Ok as i32,
        Err(e) => e as i32,
    }
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_viewport(doc: *mut NativeDoc, w: f32, h: f32) {
    if !doc.is_null() {
        (*doc).viewport_w = w;
        (*doc).viewport_h = h;
    }
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_root_insets(
    doc: *mut NativeDoc,
    top: f32,
    right: f32,
    bottom: f32,
    left: f32,
) {
    if doc.is_null() {
        return;
    }
    (*doc).set_root_insets(top, right, bottom, left);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_font_scale(doc: *mut NativeDoc, font_scale: f32) {
    if doc.is_null() {
        return;
    }
    (*doc).set_font_scale(font_scale);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_commit_current(doc: *mut NativeDoc, out: *mut CommitStats) {
    if doc.is_null() {
        return;
    }
    let w = (*doc).viewport_w;
    let h = (*doc).viewport_h;
    let stats = (*doc).commit(w, h);
    if !out.is_null() {
        *out = stats;
    }
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_drain_release_queue(doc: *mut NativeDoc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).drain_release_queue()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_external_chrome(
    doc: *mut NativeDoc,
    external_header: u8,
    external_tabbar: u8,
) {
    if doc.is_null() {
        return;
    }
    (*doc).set_external_chrome(external_header != 0, external_tabbar != 0);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_stylesheet(
    doc: *mut NativeDoc,
    key: *const c_char,
    key_len: usize,
    css: *const c_char,
    css_len: usize,
) -> i32 {
    if doc.is_null() || (key.is_null() && key_len > 0) || (css.is_null() && css_len > 0) {
        return 1;
    }
    let (Some(key), Some(css)) = (c_str_slice(key, key_len), c_str_slice(css, css_len)) else {
        return 2;
    };
    (*doc).set_stylesheet(key, css);
    0
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_touch_active(
    doc: *mut NativeDoc,
    x: f32,
    y: f32,
    surface: u8,
) -> u8 {
    u8::from(
        doc.as_mut()
            .is_some_and(|d| d.set_host_touch_active(x, y, surface)),
    )
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_tick_motion(doc: *mut NativeDoc, now_ms: f64) -> u32 {
    if doc.is_null() {
        return 0;
    }
    let d = &mut *doc;
    let _ = d.tick_motion_and_flush(now_ms);
    (*doc).motion.active_count()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_modal_viewport(
    doc: *mut NativeDoc,
    w: f32,
    h: f32,
    top: f32,
    right: f32,
    bottom: f32,
    left: f32,
) {
    if doc.is_null() {
        return;
    }
    (*doc).set_modal_viewport(w, h, top, right, bottom, left);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_clear_modal_viewport(doc: *mut NativeDoc) {
    if doc.is_null() {
        return;
    }
    (*doc).clear_modal_viewport();
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_dismiss_top_overlay(doc: *mut NativeDoc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).dismiss_top_overlay())
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_create(doc: *mut NativeDoc, kind: u32) -> *mut Node {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    let Some(tag) = Tag::from_u32(kind) else {
        return std::ptr::null_mut();
    };
    (*doc).create_node(tag)
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_set_style(
    node: *mut Node,
    key: u16,
    value: f64,
    unit: u8,
) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(sk) = StyleKey::from_u16(key) else {
        return;
    };
    (*(*node).doc.cast::<NativeDoc>()).set_style(node, sk, value, unit);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_set_intrinsic_size(node: *mut Node, w: f32, h: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<NativeDoc>()).set_intrinsic_size(node, w, h);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_set_handlers(node: *mut Node, mask: u32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<NativeDoc>()).set_handlers(node, mask);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_hide_overlay(node: *mut Node) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<NativeDoc>()).hide_overlay(node);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_insert(
    parent: *mut Node,
    child: *mut Node,
    before: *mut Node,
) {
    if parent.is_null() || (*parent).doc.is_null() {
        return;
    }
    (*(*parent).doc.cast::<NativeDoc>()).insert_node(parent, child, before);
}
