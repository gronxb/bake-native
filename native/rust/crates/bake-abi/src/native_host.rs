//! C entry points for the native host. All calls are serialized on the document thread.
//! The caller owns the root view and context through free. Nodes are borrowed from this
//! document and must never be used with legacy document/node entry points.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "native_host_nodes.rs"]
mod nodes;
pub use nodes::*;
#[cfg(any(target_vendor = "apple", test))]
#[path = "native_host_ops.rs"]
mod ops;
#[path = "native_host_query.rs"]
mod query;
#[cfg(any(target_vendor = "apple", test))]
pub use ops::*;
pub use query::*;

use bake_core::baked::{BakedError, load_baked, load_baked_with_params};
use bake_core::doc::{CommitStats, DocHooks, NativeDoc};
use bake_core::style::AppliedBgImageSpec;
use bake_core::node::Node;
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_SCROLL};
use bake_host::{CHostVTable, Transform2D};
use std::ffi::{c_char, c_void};
use std::ptr::null_mut;

#[cfg(feature = "hermes")]
use bake_jsi::{BakeJsiRuntimeRaw, JsiDocHandle, JsiEnvC, bake_jsi_runtime_new_with_ops};

/// # Safety
/// Pass a live native document or null and a readable environment or null. Serialize
/// calls on the document thread. Keep the document and callback contexts alive
/// until bake_jsi_runtime_free returns. Callbacks must not unwind or reenter.
#[cfg(feature = "hermes")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_jsi_runtime_new(
    doc: *mut NativeDoc,
    env: *const JsiEnvC,
    w: f32,
    h: f32,
    dpr: f32,
) -> *mut BakeJsiRuntimeRaw {
    bake_jsi_runtime_new_with_ops(JsiDocHandle::new(doc), env, w, h, dpr)
}

/// # Safety
/// A non-null table must be aligned and readable. Keep callbacks, context and root valid
/// through doc_free. Serialize calls on the document thread. Callbacks must not unwind,
/// reenter or retain borrowed payloads. Created views must remain valid until released.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_new(
    table: *const CHostVTable,
    root_view: *mut c_void,
) -> *mut NativeDoc {
    let Some(&host) = table.as_ref() else {
        return null_mut();
    };
    Box::into_raw(NativeDoc::new_with_host(host, root_view))
}

/// # Safety
/// Pass null or a live owned doc exactly once, after all other calls and node uses.
/// Keep the context, root and callbacks alive during synchronous view releases. Do not reenter.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_free(doc: *mut NativeDoc) {
    if !doc.is_null() {
        drop(Box::from_raw(doc));
    }
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
/// The result is borrowed until document teardown.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_root(doc: *mut NativeDoc) -> *mut Node {
    doc.as_ref().map_or(null_mut(), |doc| doc.root)
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
/// The result is borrowed until node removal or document teardown.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_node_by_id(doc: *mut NativeDoc, id: u64) -> *mut Node {
    doc.as_ref().map_or(null_mut(), |d| d.node_by_id(id))
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_commit(doc: *mut NativeDoc, w: f32, h: f32) -> CommitStats {
    doc.as_mut()
        .map_or_else(CommitStats::default, |doc| doc.commit(w, h))
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
/// Nonempty bytes must be readable and immutable for len bytes during this call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_load_baked(
    doc: *mut NativeDoc,
    bytes: *const u8,
    len: usize,
) -> i32 {
    let Some(doc) = doc.as_mut() else {
        return BakedError::NullArg as i32;
    };
    let Some(bytes) = borrowed(bytes, len) else {
        return BakedError::NullArg as i32;
    };
    load_baked(doc, bytes, None).err().unwrap_or(BakedError::Ok) as i32
}

/// # Safety
/// Use a live document or null on its thread, without reentry.
/// Nonempty input slices must be readable for their declared lengths.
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

pub(crate) unsafe fn borrowed<'a, T>(ptr: *const T, len: usize) -> Option<&'a [T]> {
    if len == 0 {
        Some(&[])
    } else if ptr.is_null() || len > isize::MAX as usize / size_of::<T>() {
        None
    } else {
        Some(std::slice::from_raw_parts(ptr, len))
    }
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
/// A nonempty locale must be readable and immutable for locale_len bytes during this call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_environment(
    doc: *mut NativeDoc,
    dark_mode: u8,
    dpr: f32,
    rtl: u8,
    locale: *const c_char,
    locale_len: usize,
) {
    let Some(doc) = doc.as_mut() else { return };
    let Some(locale) =
        borrowed(locale.cast(), locale_len).and_then(|s| std::str::from_utf8(s).ok())
    else {
        return;
    };
    doc.set_environment(dark_mode != 0, dpr, rtl != 0, locale);
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
/// `bits` is that of [`bake_css::DeviceMedia::from_bits`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_device_media(doc: *mut NativeDoc, bits: u8) {
    let Some(doc) = doc.as_mut() else { return };
    doc.set_device_media(bake_css::DeviceMedia::from_bits(bits));
}

/// # Safety
/// Use a live doc or null. Serialize calls without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_invalidate_font_metrics(doc: *mut NativeDoc) {
    if let Some(doc) = doc.as_mut() {
        doc.invalidate_font_metrics();
    }
}

unsafe fn belongs_to(doc: *mut NativeDoc, node: *mut Node) -> bool {
    !node.is_null() && doc.as_ref().is_some_and(|d| d.owns_node(node)) && !(*node).removed
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
/// A non-null matrix must be aligned and readable for the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_set_transform_direct(
    doc: *mut NativeDoc,
    node: *mut Node,
    t: *const Transform2D,
    ox: f32,
    oy: f32,
) {
    let Some(&t) = t.as_ref() else { return };
    if belongs_to(doc, node) {
        (*doc).set_transform_direct_with_origin(node, t.into(), ox, oy);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_set_opacity_direct(
    doc: *mut NativeDoc,
    node: *mut Node,
    opacity: f32,
) {
    if belongs_to(doc, node) && opacity.is_finite() {
        (*doc).set_opacity_direct(node, opacity);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_list_scroll_to(
    doc: *mut NativeDoc,
    node: *mut Node,
    offset: f32,
    animated: u8,
) {
    if belongs_to(doc, node) && offset.is_finite() {
        (*doc).list_scroll_to(node, offset, animated != 0);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_scroll_offset(
    doc: *mut NativeDoc,
    node: *mut Node,
    x: f32,
    y: f32,
) {
    if belongs_to(doc, node)
        && x.is_finite()
        && y.is_finite()
        && ((*node).is_root
            || matches!(
                (*node).effective_view_kind(),
                VIEW_KIND_SCROLL | VIEW_KIND_LIST
            ))
    {
        (*doc).set_scroll_offset(node, x, y);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_list_content_size(
    doc: *mut NativeDoc,
    list: *mut Node,
    width: f32,
    height: f32,
) {
    if belongs_to(doc, list) && (*list).effective_view_kind() == VIEW_KIND_LIST {
        (*doc).set_list_content_size(list, width, height);
    }
}

/// # Safety
/// Use a live doc and borrowed node or null. Serialize without reentry and keep the host alive through free.
/// Pass the slot view handle supplied by this host. It is compared by identity only.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_list_slot_layout(
    doc: *mut NativeDoc,
    list: *mut Node,
    slot_view: *mut c_void,
    row: i32,
    x: f32,
    y: f32,
) {
    if slot_view.is_null()
        || !belongs_to(doc, list)
        || (*list).effective_view_kind() != VIEW_KIND_LIST
    {
        return;
    }
    // The recycler reports a view, including for slots without a handler ID.
    for &slot in &(*list).children {
        if (*slot).view == slot_view {
            (*doc).set_list_slot_layout(slot, row.try_into().ok(), x, y);
            break;
        }
    }
}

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
        doc.styled_measure = None;
        doc.styled_font_metrics = None;
        doc.char_advances = None;
        doc.word_advances = None;
        doc.ellipsis_width = None;
        doc.set_switch_size_hook(None);
        doc.set_hooks(DocHooks {
            ctx,
            font_metrics,
            on_motion_end,
            set_background_image,
            measure_text: None,
        });
    }
}

/// The core asks for the size of the platform's switch once, at the first switch it lays out. Without
/// a hook a switch keeps the size that the web gives it.
/// # Safety
/// Pass a live, idle document or null on its thread, after set_hooks. The callback must not unwind
/// or reenter the document.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_switch_size_hook(
    doc: *mut NativeDoc,
    size: Option<bake_core::doc::SwitchSizeFn>,
) {
    if let Some(doc) = doc.as_mut() {
        doc.set_switch_size_hook(size);
    }
}

unsafe fn c_str_slice<'a>(ptr: *const c_char, len: usize) -> Option<&'a str> {
    std::str::from_utf8(borrowed(ptr.cast(), len)?).ok()
}

/// # Safety
/// Use a live document or null on its thread, without reentry.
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
/// Use a live document or null on its thread, without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_viewport(doc: *mut NativeDoc, w: f32, h: f32) {
    if !doc.is_null() {
        (*doc).core.viewport_w = w;
        (*doc).core.viewport_h = h;
    }
}

/// # Safety
/// Use a live document or null on its thread, without reentry.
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
/// Use a live document or null on its thread, without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_font_scale(doc: *mut NativeDoc, font_scale: f32) {
    if doc.is_null() {
        return;
    }
    (*doc).set_font_scale(font_scale);
}

/// # Safety
/// Use a live document or null on its thread, without reentry.
/// A non-null output must be aligned and writable.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_commit_current(
    doc: *mut NativeDoc,
    out: *mut CommitStats,
) {
    if doc.is_null() {
        return;
    }
    let w = (*doc).core.viewport_w;
    let h = (*doc).core.viewport_h;
    let stats = (*doc).commit(w, h);
    if !out.is_null() {
        *out = stats;
    }
}

/// # Safety
/// Use a live document or null on its thread, without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_drain_release_queue(doc: *mut NativeDoc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).drain_release_queue()
}

/// # Safety
/// Use a live document or null on its thread, without reentry.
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
/// Use a live document or null on its thread, without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_wraps_content(doc: *mut NativeDoc, wraps: u8) {
    if doc.is_null() {
        return;
    }
    (*doc).set_wraps_content(wraps != 0);
}

/// # Safety
/// Use a live document or null on its thread, without reentry.
/// Nonempty input slices must be readable for their declared lengths.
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

/// One step of the primary touch, see `DocCore::touch_step`. Returns its flags, with the delay of the
/// next wake-up in milliseconds from bit 8. `target` gets the id of the node for the events, or 0.
///
/// # Safety
/// Use a live document or null on its thread, without reentry. `target` must be writable.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_touch(
    doc: *mut NativeDoc,
    x: f32,
    y: f32,
    step: u8,
    facts: u8,
    now_ms: u64,
    target: *mut u64,
) -> u32 {
    let Some(doc) = doc.as_mut() else {
        return 0;
    };
    let report = doc.touch_step(x, y, step, facts, now_ms);
    *target = report.node.as_ref().map_or(0, |node| u64::from(node.layout_id));
    u32::from(report.flags) | (u32::from(report.wake_ms) << 8)
}

/// A hardware key went down. `shortcut`: Control, Alt or Command is held.
///
/// # Safety
/// Use a live document or null on its thread, without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_note_key_down(doc: *mut NativeDoc, shortcut: u8) {
    if let Some(doc) = doc.as_mut() {
        doc.note_key_down(shortcut != 0);
    }
}

/// `BAKE_MOTION_LAYOUT_REPORT` in the C header: `bake_native_doc_take_layout_report` has something to give.
pub const MOTION_LAYOUT_REPORT: u32 = 1 << 31;

/// Returns the number of running animations, with `MOTION_LAYOUT_REPORT` set when a box JS observes changed.
/// So a host asks for the report only then, and not on each frame of an animation that moves no box.
/// `BAKE_MOTION_GLASS_REFRESH` is set when something behind a `backdrop-filter` changed.
///
/// # Safety
/// Use a live document or null on its thread, without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_tick_motion(doc: *mut NativeDoc, now_ms: f64) -> u32 {
    if doc.is_null() {
        return 0;
    }
    let d = &mut *doc;
    let _ = d.tick_motion_and_flush(now_ms);
    let report = if d.has_layout_report() { MOTION_LAYOUT_REPORT } else { 0 };
    let glass = if d.take_glass_refresh() { bake_core::doc::MOTION_GLASS_REFRESH } else { 0 };
    d.motion.active_count() | report | glass
}

/// # Safety
/// Use a live document or null on its thread, without reentry.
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
/// Use a live document or null on its thread, without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_clear_modal_viewport(doc: *mut NativeDoc) {
    if doc.is_null() {
        return;
    }
    (*doc).clear_modal_viewport();
}

/// # Safety
/// Use a live document or null on its thread, without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_dismiss_top_overlay(doc: *mut NativeDoc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).dismiss_top_overlay())
}

#[cfg(test)]
#[path = "native_host_tests.rs"]
mod tests;

/// # Safety
/// Serialize keyboard frames with all other document mutations.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_keyboard(
    doc: *mut NativeDoc, height: f64, target: f64, inset: f64, progress: f64,
    duration: f64, phase: u8, visible: bool,
) -> bool {
    doc.as_mut().is_some_and(|doc| doc.keyboard_frame(bake_core::doc::KeyboardFrame {
        height, target, pan: 0., inset, progress, duration, phase, visible,
    }))
}
