//! Mutations of borrowed nodes on the native document thread.
#![allow(unsafe_op_in_unsafe_fn)]
use super::c_str_slice;
use bake_core::{doc::NativeDoc, node::Node, style_keys::StyleKey, tags::Tag};
use std::ffi::c_char;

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
pub unsafe extern "C" fn bake_native_node_set_on_own_screen(node: *mut Node) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<NativeDoc>()).set_on_own_screen(node);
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
