//! C entry points for the native host. All calls are serialized on the document thread.
//! The caller owns the root view and context through free. Nodes are borrowed from this
//! document and must never be used with legacy document/node entry points.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "native_host_ops.rs"]
mod ops;
#[path = "native_host_query.rs"]
mod query;
pub use ops::*;
pub use query::*;

use bake_core::baked::{BakedError, load_baked};
use bake_core::doc::{CommitStats, NativeDoc};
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

#[cfg(test)]
#[path = "native_host_tests.rs"]
mod tests;
