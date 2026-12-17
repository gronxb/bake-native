//! C ABI exports matching `native/rust/crates/bake-core/include/bake_core.h`.

use std::ffi::c_void;
use std::os::raw::c_char;

use crate::baked::{baked_error_cstr, compute_hbc_identity, load_baked_with_params, BakedError};
use crate::doc::{CommitStats, Doc, HostCallbacks};
use crate::node::Node;
use crate::style::{Frame, Transform2D};
use crate::style_keys::{style_key_name_cstr, StyleKey, STYLE_KEY_COUNT};
use crate::tags::{tag_name_cstr, Tag, TAG_COUNT};

unsafe fn c_str_slice<'a>(ptr: *const c_char, len: usize) -> Option<&'a str> {
    if ptr.is_null() || len == 0 {
        return Some("");
    }
    std::str::from_utf8(std::slice::from_raw_parts(ptr as *const u8, len)).ok()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_pre_hermes_input(
    name: *const c_char, len: usize, queued: usize, baked: u8, held: u8, pending: u8,
) -> i32 {
    crate::events::pre_hermes_input(
        c_str_slice(name, len).unwrap_or_default(), queued, baked != 0, held != 0, pending != 0,
    ) as i32
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_can_replay_pre_hermes(views_created: i32) -> u8 {
    crate::events::can_replay_pre_hermes(views_created) as u8
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_canvas_presenter(doc: *mut Doc, present: Option<crate::doc::CanvasPresenter>) {
    if let Some(doc) = doc.as_mut() {
        doc.present_canvas = present;
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_new(host: *const HostCallbacks, root_view: *mut c_void) -> *mut Doc {
    if host.is_null() {
        return std::ptr::null_mut();
    }
    Box::into_raw(Doc::new(*host, root_view))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_free(doc: *mut Doc) {
    if !doc.is_null() {
        drop(Box::from_raw(doc));
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_load_baked(doc: *mut Doc, bytes: *const u8, len: usize) -> i32 {
    bake_doc_load_baked_checked(doc, bytes, len, 0)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_load_baked_checked(
    doc: *mut Doc,
    bytes: *const u8,
    len: usize,
    expected_hbc_identity: u64,
) -> i32 {
    bake_doc_load_baked_checked_with_params(doc, bytes, len, expected_hbc_identity, std::ptr::null(), 0)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_load_baked_checked_with_params(
    doc: *mut Doc,
    bytes: *const u8,
    len: usize,
    expected_hbc_identity: u64,
    params_utf8: *const c_char,
    params_len: usize,
) -> i32 {
    if doc.is_null() || (bytes.is_null() && len > 0) {
        return BakedError::NullArg as i32;
    }
    let slice = if len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(bytes, len)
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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_compute_hbc_identity(hbc_bytes: *const u8, len: usize) -> u64 {
    if hbc_bytes.is_null() || len < 20 {
        return 0;
    }
    compute_hbc_identity(std::slice::from_raw_parts(hbc_bytes, len))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_baked_error_str(err: i32) -> *const c_char {
    baked_error_cstr(err)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_root(doc: *mut Doc) -> *mut Node {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).root
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_viewport(doc: *mut Doc, w: f32, h: f32) {
    if !doc.is_null() {
        (*doc).viewport_w = w;
        (*doc).viewport_h = h;
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_root_insets(
    doc: *mut Doc,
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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_environment(
    doc: *mut Doc,
    dark_mode: u8,
    dpr: f32,
    rtl: u8,
    locale: *const c_char,
    locale_len: usize,
) {
    if doc.is_null() {
        return;
    }
    let loc = c_str_slice(locale, locale_len).unwrap_or("en");
    (*doc).set_environment(dark_mode != 0, dpr, rtl != 0, loc);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_font_scale(doc: *mut Doc, font_scale: f32) {
    if doc.is_null() {
        return;
    }
    (*doc).set_font_scale(font_scale);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_font_scale(doc: *const Doc) -> f32 {
    if doc.is_null() {
        return 1.0;
    }
    (*doc).font_scale
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_register_custom_view(
    doc: *mut Doc,
    name: *const c_char,
    len: usize,
) -> u32 {
    if doc.is_null() {
        return 0;
    }
    let Some(s) = c_str_slice(name, len) else {
        return 0;
    };
    if s.is_empty() {
        return 0;
    }
    (*doc).register_custom_view(s)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_commit(
    doc: *mut Doc,
    w: f32,
    h: f32,
    out: *mut CommitStats,
) {
    if doc.is_null() {
        return;
    }
    let stats = (*doc).commit(w, h);
    if !out.is_null() {
        *out = stats;
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_commit_current(doc: *mut Doc, out: *mut CommitStats) {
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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_drain_release_queue(doc: *mut Doc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).drain_release_queue()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_live_node_count(doc: *const Doc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).live_nodes
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_view_by_id(
    doc: *const Doc,
    id_utf8: *const c_char,
    id_len: usize,
) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    let Some(id) = c_str_slice(id_utf8, id_len) else {
        return std::ptr::null_mut();
    };
    (*doc).view_by_id(id)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_external_chrome(
    doc: *mut Doc,
    external_header: u8,
    external_tabbar: u8,
) {
    if doc.is_null() {
        return;
    }
    (*doc).set_external_chrome(external_header != 0, external_tabbar != 0);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_load_stylesheet(
    doc: *mut Doc,
    css: *const c_char,
    len: usize,
) -> i32 {
    if doc.is_null() || (css.is_null() && len > 0) {
        return 1;
    }
    let Some(s) = c_str_slice(css, len) else {
        return 2;
    };
    (*doc).load_stylesheet(s);
    0
}

/// Set the stylesheet named `key`: a new key appends, a known key is replaced where it stands in
/// the cascade order, and empty `css` removes it (`Doc::set_stylesheet`). Returns 0, or 1 for a
/// null argument and 2 for text that is not UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_stylesheet(
    doc: *mut Doc,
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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_hit_test(doc: *const Doc, x: f32, y: f32) -> *mut Node {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).hit_test(x, y)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_tick_motion(doc: *mut Doc, now_ms: f64) -> u32 {
    if doc.is_null() {
        return 0;
    }
    let d = &mut *doc;
    let _ = d.tick_motion_and_flush(now_ms);
    (*doc).motion.active_count()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_measure_text(
    doc: *const Doc,
    utf8: *const c_char,
    len: usize,
    font_size: f32,
    weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let text = c_str_slice(utf8, len).unwrap_or("");
    let (w, h) = if doc.is_null() {
        let char_w = font_size * 0.6;
        let raw_w = (text.chars().count() as f32) * char_w;
        let line_h = (font_size * 1.25).ceil();
        (raw_w, line_h)
    } else {
        (*doc).measure_text_raw(text, font_size, weight, max_lines, max_w)
    };
    if !out_w.is_null() {
        *out_w = w;
    }
    if !out_h.is_null() {
        *out_h = h;
    }
}

/// One line of `utf8` in the CSS family list `families_utf8` at `font_size` / `weight` /
/// `italic` (non-zero): its width, as the core lays text in that font out
/// ([`Doc::measure_font_text`]). Canvas `measureText` (`__bakeMeasureText`) calls it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_measure_font_text(
    doc: *const Doc,
    families_utf8: *const c_char,
    families_len: usize,
    italic: u8,
    utf8: *const c_char,
    len: usize,
    font_size: f32,
    weight: u16,
    out_w: *mut f32,
) {
    let text = c_str_slice(utf8, len).unwrap_or("");
    let families = c_str_slice(families_utf8, families_len).unwrap_or("");
    let w = if doc.is_null() {
        (text.chars().count() as f32) * font_size * 0.6
    } else {
        (*doc).measure_font_text(families, italic != 0, text, font_size, weight)
    };
    if !out_w.is_null() {
        *out_w = w;
    }
}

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
    let val = (*(*node).doc).computed_style_prop(node, prop_str);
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
pub unsafe extern "C" fn bake_doc_has_active_motion(doc: *const Doc) -> u8 {
    if doc.is_null() || (*doc).motion.is_empty() {
        0
    } else {
        1
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_root_bg_argb(doc: *const Doc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).root_bg_argb()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_root_scroll_locked(doc: *const Doc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).root_scroll_locked())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_overlay_backdrop_argb(doc: *const Doc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).overlay_backdrop_argb()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_top_overlay_view(doc: *const Doc) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).top_overlay_view()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_has_modal(doc: *const Doc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).has_modal())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_top_modal_view(doc: *const Doc) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).top_modal_view()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_top_overlay_is_modal(doc: *const Doc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).top_overlay_is_modal())
}

/// The popover a press on `hit` (null: on nothing) light-dismisses, or null: the top auto
/// popover when no modal is open and `hit` is neither inside it nor inside the element that showed
/// it (`Doc::light_dismiss_target`). The host hides it and lets the press go on to `hit`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_light_dismiss_target(doc: *const Doc, hit: *const Node) -> *mut Node {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).light_dismiss_target(hit).unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_open_sheet_view(doc: *const Doc) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).open_sheet_view()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_modal_viewport(
    doc: *mut Doc,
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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_clear_modal_viewport(doc: *mut Doc) {
    if doc.is_null() {
        return;
    }
    (*doc).clear_modal_viewport();
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_dismiss_top_overlay(doc: *mut Doc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).dismiss_top_overlay())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_content_height(doc: *const Doc) -> f32 {
    if doc.is_null() {
        return 0.0;
    }
    (*doc).content_height()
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
    (*(*node).doc).set_style(node, sk, value, unit);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_try_style_translate(node: *mut Node, x: f64, y: f64) -> u8 {
    if node.is_null() || (*node).doc.is_null() {
        return 0;
    }
    u8::from((*(*node).doc).try_style_translate(node, x, y))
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
    let _ = (*(*node).doc).set_transform_direct(node, Transform2D { a, b, c, d, tx, ty });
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
    u8::from((*(*node).doc).set_transform_direct(node, Transform2D { a, b, c, d, tx, ty }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_opacity_direct(node: *mut Node, opacity: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).set_opacity_direct(node, opacity);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_text(node: *mut Node, utf8: *const c_char, len: usize) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(s) = c_str_slice(utf8, len) else {
        return;
    };
    (*(*node).doc).set_text(node, s);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_image(node: *mut Node, src: *const c_char, len: usize) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(s) = c_str_slice(src, len) else {
        return;
    };
    (*(*node).doc).set_image_source(node, s);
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
    u8::from((*(*node).doc).set_custom_floats(node, slice))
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
    (*(*node).doc).set_custom_payload(node, s);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_intrinsic_size(node: *mut Node, w: f32, h: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).set_intrinsic_size(node, w, h);
}

/// The row a `<List>`'s slot shows, as the host's recycler bound it; a negative `row` marks the
/// slot unbound/offscreen.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_list_slot_row(node: *mut Node, row: i32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).set_list_slot_row(node, u32::try_from(row).ok());
}

/// The row and exact content-space origin `(x, y)` a `<List>`'s slot occupies; a negative `row`
/// marks the slot unbound/offscreen.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_list_slot_layout(node: *mut Node, row: i32, x: f32, y: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).set_list_slot_layout(node, u32::try_from(row).ok(), x, y);
}

/// Virtualized content extent `(width, height)` reported by a `<List>` host recycler.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_list_content_size(node: *mut Node, width: f32, height: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).set_list_content_size(node, width, height);
}

/// The `BAKE_LIST_FLAG_*` bitmask configured on a `<List>` node.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_list_flags(node: *const Node) -> u32 {
    if node.is_null() || (*node).doc.is_null() {
        return 0;
    }
    (*(*node).doc).list_flags(node)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_class(node: *mut Node, classes: *const c_char, len: usize) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let Some(s) = c_str_slice(classes, len) else {
        return;
    };
    (*(*node).doc).set_class_list(node, s);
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
    (*(*node).doc).set_attr(node, k, val);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_handlers(node: *mut Node, mask: u32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).set_handlers(node, mask);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_set_scroll_offset(node: *mut Node, x: f32, y: f32) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).set_scroll_offset(node, x, y);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_scroll_to(node: *mut Node, x: f32, y: f32, animated: u8) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).scroll_to(node, x, y, animated != 0);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_focus(node: *mut Node, visible: u8) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).focus_node(node, visible != 0);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_blur(node: *mut Node) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    let doc = &mut *(*node).doc;
    if doc.input.focused == node {
        doc.focus_node(std::ptr::null_mut(), false);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_show_popover(node: *mut Node, light_dismiss: u8) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).show_popover(node, light_dismiss != 0);
}

/// `showPopover({ source })`: as `bake_node_show_popover`, and `source` (may be NULL) is the
/// element that showed the popover. A press inside it does not light-dismiss the popover.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_show_popover_from(node: *mut Node, light_dismiss: u8, source: *mut Node) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).show_popover_from(node, light_dismiss != 0, source);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_show_modal(node: *mut Node) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).show_modal(node);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_hide_overlay(node: *mut Node) {
    if node.is_null() || (*node).doc.is_null() {
        return;
    }
    (*(*node).doc).hide_overlay(node);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_get_rect(node: *const Node, out: *mut Frame) {
    if node.is_null() || out.is_null() || (*node).doc.is_null() {
        return;
    }
    *out = (*(*node).doc).node_rect(node);
}

/// `node`'s `scrollWidth` / `scrollHeight` (`out` w/h; x/y: its largest scroll offsets).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_get_scroll_size(node: *const Node, out: *mut Frame) {
    if node.is_null() || out.is_null() || (*node).doc.is_null() {
        return;
    }
    let ((w, h), (mx, my)) = (*(*node).doc).node_scroll_metrics(node);
    *out = Frame { x: mx, y: my, w, h };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_insert(parent: *mut Node, child: *mut Node, before: *mut Node) {
    if parent.is_null() || (*parent).doc.is_null() {
        return;
    }
    (*(*parent).doc).insert_node(parent, child, before);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_remove(parent: *mut Node, child: *mut Node) {
    if parent.is_null() || (*parent).doc.is_null() {
        return;
    }
    (*(*parent).doc).remove_node(parent, child);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_clear_children(parent: *mut Node) {
    if parent.is_null() || (*parent).doc.is_null() {
        return;
    }
    (*(*parent).doc).clear_children(parent);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_retain(node: *mut Node) {
    Doc::retain_node(node);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_release_async(node: *mut Node) {
    Doc::release_node_async(node);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_kind(node: *const Node) -> u32 {
    if node.is_null() {
        return 0;
    }
    (*node).kind as u32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_custom_type(node: *const Node) -> u32 {
    if node.is_null() {
        return 0;
    }
    (*node).custom_type_id()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_first_child(node: *const Node) -> *mut Node {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    (*node)
        .children
        .iter()
        .copied()
        .find(|&c| !(*c).is_generated())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_next_sibling(node: *const Node) -> *mut Node {
    if node.is_null() || (*node).parent.is_null() {
        return std::ptr::null_mut();
    }
    let parent = &*(*node).parent;
    let node_mut = node as *mut Node;
    let mut pos = parent.walk_index.get();
    if parent.children.get(pos) != Some(&node_mut) {
        // A new walk, an interleaved reader or an edit can invalidate the hint.
        let Some(found) = parent.children.iter().position(|&c| c == node_mut) else {
            return std::ptr::null_mut();
        };
        pos = found;
    }
    let mut next_pos = pos + 1;
    while let Some(&c) = parent.children.get(next_pos) {
        if !(*c).is_generated() {
            parent.walk_index.set(next_pos);
            return c;
        }
        next_pos += 1;
    }
    parent.walk_index.set(next_pos);
    std::ptr::null_mut()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_view(node: *const Node) -> *mut c_void {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    (*node).view
}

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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_layout_dump_json(doc: *mut Doc) -> *mut c_char {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    let json = (*doc).layout_dump_json();
    match std::ffi::CString::new(json) {
        Ok(cs) => cs.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// The accessibility tree the core gives assistive technology, as JSON (`Doc::a11y_json`).
/// Free with `bake_core_string_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_a11y_json(doc: *const Doc) -> *mut c_char {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    match std::ffi::CString::new((*doc).a11y_json()) {
        Ok(cs) => cs.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// The error message of an invalid field (`aria-errormessage` while `aria-invalid` is true): the
/// text of the elements it names, owned (free with `bake_core_string_free`), or null when it has
/// none. The same text ends the field's accessible description; a host that shows an error
/// apart from the description (UIKit, where an empty field's value speaks it) reads it here.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_a11y_error_message(node: *const Node) -> *mut c_char {
    let text = crate::a11y::name::error_message_text(node);
    if text.is_empty() {
        return std::ptr::null_mut();
    }
    std::ffi::CString::new(text).map_or(std::ptr::null_mut(), |cs| cs.into_raw())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_core_string_free(ptr: *mut c_char) {
    if !ptr.is_null() {
        drop(std::ffi::CString::from_raw(ptr));
    }
}

unsafe fn write_c_string_buf(s: &str, out_buf: *mut c_char, out_cap: usize) {
    if out_buf.is_null() || out_cap == 0 {
        return;
    }
    let bytes = s.as_bytes();
    let copy_len = bytes.len().min(out_cap - 1);
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), out_buf as *mut u8, copy_len);
    *out_buf.add(copy_len) = 0;
}

/// Resolve launch screen/route, active group, safe relative `.baked` frame path, and merged
/// `params.*`/`search.*` JSON fail-closed from `manifest.json`.
/// Returns `0` on success (including intentional `bake: false` screens where `out_frame_path` is `""`),
/// or non-zero when fail-closed (`out_screen`, `out_frame_path`, and `out_params_json` are set to `""`).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_resolve_screen(
    manifest_json: *const c_char,
    manifest_len: usize,
    explicit_screen: *const c_char,
    saved_group: *const c_char,
    explicit_params_json: *const c_char,
    out_screen: *mut c_char,
    out_screen_cap: usize,
    out_group: *mut c_char,
    out_group_cap: usize,
    out_frame_path: *mut c_char,
    out_frame_path_cap: usize,
    out_params_json: *mut c_char,
    out_params_json_cap: usize,
) -> i32 {
    write_c_string_buf("", out_screen, out_screen_cap);
    write_c_string_buf("", out_group, out_group_cap);
    write_c_string_buf("", out_frame_path, out_frame_path_cap);
    write_c_string_buf("", out_params_json, out_params_json_cap);

    let manifest_opt = if manifest_json.is_null() || manifest_len == 0 {
        None
    } else {
        let slice = std::slice::from_raw_parts(manifest_json as *const u8, manifest_len);
        match std::str::from_utf8(slice) {
            Ok(s) => Some(s),
            Err(_) => return 1,
        }
    };

    let explicit_opt = if explicit_screen.is_null() {
        None
    } else {
        std::ffi::CStr::from_ptr(explicit_screen).to_str().ok()
    };

    let saved_group_opt = if saved_group.is_null() {
        None
    } else {
        std::ffi::CStr::from_ptr(saved_group).to_str().ok()
    };

    let query_params = if explicit_params_json.is_null() {
        Vec::new()
    } else {
        std::ffi::CStr::from_ptr(explicit_params_json)
            .to_str()
            .ok()
            .map(crate::screen::parse_screen_params_json)
            .unwrap_or_default()
    };

    let resolved = crate::screen::resolve_screen(explicit_opt, saved_group_opt, manifest_opt);
    if let Some(ref s) = resolved.screen {
        write_c_string_buf(s, out_screen, out_screen_cap);
    }
    if let Some(ref g) = resolved.group {
        write_c_string_buf(g, out_group, out_group_cap);
    }
    if let Some(ref p) = resolved.frame_rel_path {
        write_c_string_buf(p, out_frame_path, out_frame_path_cap);
    }
    let merged = crate::screen::build_frame_params(&resolved, &query_params);
    if !merged.is_empty() {
        let json = crate::screen::params_to_json(&merged);
        write_c_string_buf(&json, out_params_json, out_params_json_cap);
    }
    match resolved.error {
        None => 0,
        Some(crate::screen::ScreenResolveError::InvalidManifest) => 1,
        Some(crate::screen::ScreenResolveError::UnknownScreen(_)) => 2,
        Some(crate::screen::ScreenResolveError::InvalidFramePath(_)) => 3,
        Some(crate::screen::ScreenResolveError::NoFrameDeclared) => 4,
        Some(crate::screen::ScreenResolveError::InactiveGroup(_)) => 5,
    }
}

/// Return the unique `prop:` and `storage:` keys referenced by `resolved_screen`'s prefetches
/// as JSON (`{"props":[...],"storage":[...]}`), or `NULL` if no prefetches are declared.
/// Free with `bake_core_string_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_input_keys_json(
    manifest_json: *const c_char,
    manifest_len: usize,
    resolved_screen: *const c_char,
) -> *mut c_char {
    if manifest_json.is_null() || manifest_len == 0 {
        return std::ptr::null_mut();
    }
    let slice = std::slice::from_raw_parts(manifest_json as *const u8, manifest_len);
    let Ok(manifest_str) = std::str::from_utf8(slice) else {
        return std::ptr::null_mut();
    };
    let screen_opt = if resolved_screen.is_null() {
        None
    } else {
        let Ok(s) = std::ffi::CStr::from_ptr(resolved_screen).to_str() else {
            return std::ptr::null_mut();
        };
        if s.is_empty() { None } else { Some(s) }
    };
    let Some(keys) = crate::prefetch::prefetch_input_keys(manifest_str, screen_opt) else {
        return std::ptr::null_mut();
    };
    let json = crate::prefetch::input_keys_to_json(&keys);
    std::ffi::CString::new(json).map_or(std::ptr::null_mut(), |cs| cs.into_raw())
}

/// Resolve Frame-0 HTTP prefetches for `resolved_screen` fail-closed from `manifest.json`,
/// returning a JSON array of validated requests (`[{"method","url","headers","credentials","ttlMs"}]`),
/// or `NULL` when none resolve. Free with `bake_core_string_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_resolve_prefetches_json(
    manifest_json: *const c_char,
    manifest_len: usize,
    resolved_screen: *const c_char,
    frame_params_json: *const c_char,
    initial_props_json: *const c_char,
    storage_json: *const c_char,
    allow_http: u8,
) -> *mut c_char {
    if manifest_json.is_null() || manifest_len == 0 {
        return std::ptr::null_mut();
    }
    let slice = std::slice::from_raw_parts(manifest_json as *const u8, manifest_len);
    let Ok(manifest_str) = std::str::from_utf8(slice) else {
        return std::ptr::null_mut();
    };
    let screen_opt = if resolved_screen.is_null() {
        None
    } else {
        let Ok(s) = std::ffi::CStr::from_ptr(resolved_screen).to_str() else {
            return std::ptr::null_mut();
        };
        if s.is_empty() { None } else { Some(s) }
    };
    let cstr_opt = |ptr: *const c_char| -> Option<&str> {
        if ptr.is_null() {
            None
        } else {
            std::ffi::CStr::from_ptr(ptr)
                .to_str()
                .ok()
                .filter(|s| !s.is_empty())
        }
    };
    let items = crate::prefetch::resolve_prefetches(
        manifest_str,
        screen_opt,
        cstr_opt(frame_params_json),
        cstr_opt(initial_props_json),
        cstr_opt(storage_json),
        allow_http != 0,
    );
    if items.is_empty() {
        return std::ptr::null_mut();
    }
    let json = crate::prefetch::resolved_prefetches_to_json(&items);
    std::ffi::CString::new(json).map_or(std::ptr::null_mut(), |cs| cs.into_raw())
}
