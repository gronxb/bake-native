//! Node mutation, geometry, computed style and tag/key lookup for C callers.
use super::c_str_slice;
use crate::doc::Doc;
use crate::node::Node;
use crate::style::{Frame, Transform2D};
use crate::style_keys::{style_key_name_cstr, StyleKey, STYLE_KEY_COUNT};
use crate::tags::{tag_name_cstr, Tag, TAG_COUNT};
use std::os::raw::c_char;

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_computed_style(
    node: *const Node,
    prop: *const c_char,
    prop_len: usize,
    out_buf: *mut c_char,
    out_cap: usize,
) -> usize {
    if node.is_null() || (*node).doc.is_null() {
        if !out_buf.is_null() && out_cap > 0 {
            *out_buf = 0;
        }
        return 0;
    }
    let Some(prop_str) = c_str_slice(prop, prop_len) else {
        if !out_buf.is_null() && out_cap > 0 {
            *out_buf = 0;
        }
        return 0;
    };
    let val = (*(*node).doc.cast::<Doc>()).computed_style_prop(node, prop_str);
    let bytes = val.as_bytes();
    if !out_buf.is_null() && out_cap > 0 {
        let copy_len = bytes.len().min(out_cap - 1);
        if copy_len > 0 {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), out_buf as *mut u8, copy_len);
        }
        *(out_buf.add(copy_len)) = 0;
    }
    bytes.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_create(doc: *mut Doc, kind: u32) -> *mut Node {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    let Some(tag) = Tag::from_u32(kind) else {
        return std::ptr::null_mut();
    };
    (*doc).create_node(tag)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_create_custom(doc: *mut Doc, custom_type_id: u32) -> *mut Node {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).create_custom_node(custom_type_id)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_style(node: *mut Node, key: u16, value: f64, unit: u8) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(sk) = StyleKey::from_u16(key) else {
        return;
    };
    (*(*node).doc.cast::<Doc>()).set_style(node, sk, value, unit);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_try_style_translate(node: *mut Node, x: f64, y: f64) -> u8 {
    if node.is_null() || (*node).doc.is_null() {
        return 0;
    }
    u8::from((*(*node).doc.cast::<Doc>()).try_style_translate(node, x, y))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_transform_direct(
    node: *mut Node,
    a: f32,
    b: f32,
    c: f32,
    d: f32,
    tx: f32,
    ty: f32,
) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let _ = (*(*node).doc.cast::<Doc>()).set_transform_direct(node, Transform2D { a, b, c, d, tx, ty });
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_transform_direct_fast(
    node: *mut Node,
    a: f32,
    b: f32,
    c: f32,
    d: f32,
    tx: f32,
    ty: f32,
) -> u8 {
    if node.is_null() || (*node).doc.is_null() {
        return 0;
    }
    u8::from((*(*node).doc.cast::<Doc>()).set_transform_direct(node, Transform2D { a, b, c, d, tx, ty }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_opacity_direct(node: *mut Node, opacity: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).set_opacity_direct(node, opacity);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_text(node: *mut Node, utf8: *const c_char, len: usize) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(s) = c_str_slice(utf8, len) else {
        return;
    };
    (*(*node).doc.cast::<Doc>()).set_text(node, s);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_image(node: *mut Node, src: *const c_char, len: usize) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(s) = c_str_slice(src, len) else {
        return;
    };
    (*(*node).doc.cast::<Doc>()).set_image_source(node, s);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_custom_floats(node: *mut Node, data: *const f32, n: usize) {
    let _ = bake_node_set_custom_floats_fast(node, data, n);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_custom_floats_fast(
    node: *mut Node,
    data: *const f32,
    n: usize,
) -> u8 {
    if node.is_null() || (*node).doc.is_null() {
        return 0;
    }
    let slice = if data.is_null() || n == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(data, n)
    };
    u8::from((*(*node).doc.cast::<Doc>()).set_custom_floats(node, slice))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_custom_payload(
    node: *mut Node,
    utf8: *const c_char,
    len: usize,
) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(s) = c_str_slice(utf8, len) else {
        return;
    };
    (*(*node).doc.cast::<Doc>()).set_custom_payload(node, s);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_intrinsic_size(node: *mut Node, w: f32, h: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).set_intrinsic_size(node, w, h);
}

/// The row a `<List>`'s slot shows, as the host's recycler bound it; a negative `row` marks the
/// slot unbound/offscreen.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_list_slot_row(node: *mut Node, row: i32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).set_list_slot_row(node, u32::try_from(row).ok());
}

/// Null for a click that no one may get. Only a relayed touch supplies a token.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_take_click_target(node: *mut Node, token: f64) -> *mut Node {
    if node.is_null() || (*node).doc.is_null() { return node; }
    let doc = (*node).doc.cast::<crate::doc::DocCore>();
    if !(*doc).takes_click(node) { return std::ptr::null_mut(); }
    if token == 0. { return node; }
    (*doc).take_relay_target(node, token)
}

/// The row and exact content-space origin `(x, y)` a `<List>`'s slot occupies; a negative `row`
/// marks the slot unbound/offscreen.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_list_slot_layout(node: *mut Node, row: i32, x: f32, y: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).set_list_slot_layout(node, u32::try_from(row).ok(), x, y);
}

/// Virtualized content extent `(width, height)` reported by a `<List>` host recycler.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_list_content_size(node: *mut Node, width: f32, height: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).set_list_content_size(node, width, height);
}

/// The `BAKE_LIST_FLAG_*` bitmask configured on a `<List>` node.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_list_flags(node: *const Node) -> u32 {
    if node.is_null() || (*node).doc.is_null() {
        return 0;
    }
    (*(*node).doc.cast::<Doc>()).list_flags(node)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_class(node: *mut Node, classes: *const c_char, len: usize) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(s) = c_str_slice(classes, len) else {
        return;
    };
    (*(*node).doc.cast::<Doc>()).set_class_list(node, s);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_attr(
    node: *mut Node,
    name: *const c_char,
    name_len: usize,
    value: *const c_char,
    value_len: usize,
) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(k) = c_str_slice(name, name_len) else {
        return;
    };
    if k.is_empty() {
        return;
    }
    let val = if value.is_null() {
        None
    } else {
        c_str_slice(value, value_len)
    };
    (*(*node).doc.cast::<Doc>()).set_attr(node, k, val);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_handlers(node: *mut Node, mask: u32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).set_handlers(node, mask);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_scroll_offset(node: *mut Node, x: f32, y: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).set_scroll_offset(node, x, y);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_scroll_to(node: *mut Node, x: f32, y: f32, animated: u8) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).scroll_to(node, x, y, animated != 0);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_focus(node: *mut Node, visible: u8) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).focus_node(node, visible != 0);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_blur(node: *mut Node) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let doc = &mut *(*node).doc.cast::<Doc>();
    if doc.input.focused == node {
        doc.focus_node(std::ptr::null_mut(), false);
    }
}

// Retained ABI slots. Removed HTML entry points cannot mutate the layer stack.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_show_popover(_node: *mut Node, _light_dismiss: u8) {}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_show_popover_from(_node: *mut Node, _light_dismiss: u8, _source: *mut Node) {}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_show_modal(node: *mut Node) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).show_modal(node);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_hide_overlay(node: *mut Node) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc.cast::<Doc>()).hide_overlay(node);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_get_rect(node: *const Node, out: *mut Frame) {
    if node.is_null() || out.is_null() || (*node).doc.is_null() {
        return;
    }
    *out = (*(*node).doc.cast::<Doc>()).node_rect(node);
}

/// `node`'s `scrollWidth` / `scrollHeight` (`out` w/h; x/y: its largest scroll offsets).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_get_scroll_size(node: *const Node, out: *mut Frame) {
    if node.is_null() || out.is_null() || (*node).doc.is_null() {
        return;
    }
    let ((w, h), (mx, my)) = (*(*node).doc.cast::<Doc>()).node_scroll_metrics(node);
    *out = Frame { x: mx, y: my, w, h };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_insert(parent: *mut Node, child: *mut Node, before: *mut Node) {
    if parent.is_null() || (*parent).doc.is_null() {
        return;
    }
    (*(*parent).doc.cast::<Doc>()).insert_node(parent, child, before);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_remove(parent: *mut Node, child: *mut Node) {
    if parent.is_null() || (*parent).doc.is_null() {
        return;
    }
    (*(*parent).doc.cast::<Doc>()).remove_node(parent, child);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_clear_children(parent: *mut Node) {
    if parent.is_null() || (*parent).doc.is_null() {
        return;
    }
    (*(*parent).doc.cast::<Doc>()).clear_children(parent);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_retain(node: *mut Node) {
    Doc::retain_node(node);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_release_async(node: *mut Node) {
    Doc::release_node_async(node);
}

pub use crate::ffi_node_inspect::{
    bake_node_custom_type, bake_node_first_child, bake_node_get_text, bake_node_kind,
    bake_node_next_sibling, bake_node_view,
};

#[unsafe(no_mangle)]
pub extern "C" fn bake_style_key_name(key: u16) -> *const c_char {
    style_key_name_cstr(key)
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_style_key_count() -> u16 {
    STYLE_KEY_COUNT
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_tag_name(tag: u32) -> *const c_char {
    tag_name_cstr(tag)
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_tag_count() -> u32 {
    TAG_COUNT
}
