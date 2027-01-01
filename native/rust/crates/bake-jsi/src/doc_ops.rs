//! Hermes calls the offset-zero DocCore directly. The table only dispatches work
//! requiring a concrete host, including immediate updates to already mounted views.

use crate::{BakeJsiRuntimeRaw, JsiEnvC};
use bake_core::doc::{CommitStats, Doc, DocCore, FloatUpdate, ReleaseWake, StartsAtAnEnd, Trim, TrimScreen};
use bake_core::node::Node;
use bake_core::style::Transform2D;
use bake_core::style_keys::StyleKey;
use bake_core::tags::Tag;
use bake_host::NativeHostConfig;
use std::ffi::c_void;
use std::ptr::null_mut;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct JsiDocHandle {
    pub ctx: *mut c_void,
    pub ops: *const JsiDocOps,
}

impl JsiDocHandle {
    pub fn new<H: NativeHostConfig>(doc: *mut Doc<H>) -> Self {
        Self {
            ctx: doc.cast(),
            ops: ops_for::<H>(),
        }
    }
}

type Ctx = *mut c_void;

/// Mirrors bake_jsi_doc.h. Callers must pair ctx with its original table, serialize
/// access without reentry, and supply valid, aligned borrowed buffers for each call.
#[repr(C)]
pub struct JsiDocOps {
    pub commit_current: unsafe extern "C" fn(Ctx, *mut CommitStats, *mut *mut Node) -> u8,
    pub try_translate: unsafe extern "C" fn(Ctx, *mut Node, f64, f64) -> u8,
    pub transform_direct: unsafe extern "C" fn(Ctx, *mut Node, *const Transform2D) -> u8,
    pub opacity_direct: unsafe extern "C" fn(Ctx, *mut Node, f32),
    pub set_string: unsafe extern "C" fn(Ctx, *mut Node, u8, *const u8, usize),
    pub focus: unsafe extern "C" fn(Ctx, *mut Node, u8, u8),
    /// Returns 1 when the scroll waits for the next commit.
    pub scroll_to: unsafe extern "C" fn(Ctx, *mut Node, f32, f32, u8) -> u8,
    pub publish_background: unsafe extern "C" fn(Ctx, *mut Node),
    pub publish_custom_floats: unsafe extern "C" fn(Ctx, *mut Node),
    pub reparent: unsafe extern "C" fn(Ctx, *mut Node, *mut Node, *mut Node),
    pub remove_child: unsafe extern "C" fn(Ctx, *mut Node, *mut Node),
    pub clear_children: unsafe extern "C" fn(Ctx, *mut Node),
    pub hide_overlay: unsafe extern "C" fn(Ctx, *mut Node),
    pub bind_keyboard: unsafe extern "C" fn(Ctx, *mut Node, u8, f32, f32),
}

pub const fn ops_for<H: NativeHostConfig>() -> &'static JsiDocOps {
    &JsiDocOps {
        commit_current: commit_current::<H>,
        try_translate: try_translate::<H>,
        transform_direct: transform_direct::<H>,
        opacity_direct: opacity_direct::<H>,
        set_string: set_string::<H>,
        focus: focus::<H>,
        scroll_to: scroll_to::<H>,
        publish_background: publish_background::<H>,
        publish_custom_floats: publish_custom_floats::<H>,
        reparent: reparent::<H>,
        remove_child: remove_child::<H>,
        clear_children: clear_children::<H>,
        hide_overlay: hide_overlay::<H>,
        bind_keyboard: bind_keyboard::<H>,
    }
}

unsafe extern "C" {
    pub fn bake_jsi_runtime_new_with_ops(
        handle: JsiDocHandle,
        env: *const JsiEnvC,
        w: f32,
        h: f32,
        dpr: f32,
    ) -> *mut BakeJsiRuntimeRaw;
}

/// Legacy C constructor. Only this entry point assumes HostCallbacks.
///
/// # Safety
/// Pass a live legacy document or null. Keep the document, callbacks and context
/// valid through runtime destruction. A non-null environment must be readable.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_runtime_new(
    doc: *mut c_void,
    env: *const JsiEnvC,
    w: f32,
    h: f32,
    dpr: f32,
) -> *mut BakeJsiRuntimeRaw {
    bake_jsi_runtime_new_with_ops(JsiDocHandle::new(doc.cast::<Doc>()), env, w, h, dpr)
}

unsafe fn utf8<'a>(ptr: *const u8, len: usize) -> Option<&'a str> {
    if len == 0 {
        return Some("");
    }
    if ptr.is_null() || len > isize::MAX as usize {
        return None;
    }
    std::str::from_utf8(std::slice::from_raw_parts(ptr, len)).ok()
}

unsafe fn live(doc: &DocCore, node: *mut Node) -> bool {
    !node.is_null() && doc.owns_node(node) && !(*node).removed
}

unsafe fn core_owner<'a>(ctx: Ctx, node: *mut Node) -> Option<&'a mut DocCore> {
    let doc = ctx.cast::<DocCore>().as_mut()?;
    live(doc, node).then_some(doc)
}

unsafe fn owner<'a, H: NativeHostConfig>(ctx: Ctx, node: *mut Node) -> Option<&'a mut Doc<H>> {
    let doc = ctx.cast::<Doc<H>>().as_mut()?;
    live(doc, node).then_some(doc)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_init_viewport(ctx: Ctx, w: f32, h: f32) {
    if let Some(doc) = ctx.cast::<DocCore>().as_mut()
        && doc.viewport_w == 0.
        && doc.viewport_h == 0.
        && w.is_finite()
        && h.is_finite()
        && w > 0.
        && h > 0.
    {
        doc.viewport_w = w;
        doc.viewport_h = h;
    }
}

/// `DocCore::begin_trim`: 0 wait, 1 nothing to collect, 2 collect.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_begin_trim(
    ctx: Ctx,
    screen: u8,
    wake: Option<unsafe extern "C" fn(*mut c_void)>,
    wake_ctx: *mut c_void,
) -> u8 {
    let Some(doc) = ctx.cast::<DocCore>().as_mut() else {
        return 1;
    };
    let wake = wake.map(|call| ReleaseWake { call, ctx: wake_ctx });
    match doc.begin_trim(TrimScreen::from_u8(screen), wake) {
        Trim::Wait => 0,
        Trim::Nothing => 1,
        Trim::Collect => 2,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_end_trim(ctx: Ctx) {
    if let Some(doc) = ctx.cast::<DocCore>().as_mut() {
        doc.end_trim();
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_is_live(ctx: Ctx, node: *mut Node) -> u8 {
    u8::from(
        ctx.cast::<DocCore>()
            .as_ref()
            .is_some_and(|doc| live(doc, node)),
    )
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_root(ctx: Ctx) -> *mut Node {
    ctx.cast::<DocCore>()
        .as_ref()
        .map_or(null_mut(), |d| d.root)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_font_scale(ctx: Ctx) -> f32 {
    ctx.cast::<DocCore>().as_ref().map_or(1., |d| d.font_scale)
}

/// `Call` of `bake_jsi_c.cpp` asks before every entry into JavaScript. Debug and test builds only.
#[cfg(debug_assertions)]
#[unsafe(no_mangle)]
pub extern "C" fn bake_jsi_core_check_entry(ctx: Ctx) {
    assert!(
        !bake_core::doc::is_committing(ctx.cast_const().cast()),
        "JavaScript was entered while its document commits. The host has to hold the event back until the commit returns."
    );
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_create(ctx: Ctx, kind: u8) -> *mut Node {
    let (Some(doc), Some(tag)) = (ctx.cast::<DocCore>().as_mut(), Tag::from_u32(kind.into()))
    else {
        return null_mut();
    };
    doc.create_node(tag)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_create_custom(ctx: Ctx, id: u32) -> *mut Node {
    ctx.cast::<DocCore>()
        .as_mut()
        .map_or(null_mut(), |d| d.create_custom_node(id))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_register_custom(
    ctx: Ctx,
    name: *const u8,
    len: usize,
) -> u32 {
    let Some(doc) = ctx.cast::<DocCore>().as_mut() else {
        return 0;
    };
    utf8(name, len)
        .filter(|s| !s.is_empty())
        .map_or(0, |s| doc.register_custom_view(s))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_stylesheet(
    ctx: Ctx,
    key: *const u8,
    key_len: usize,
    css: *const u8,
    len: usize,
) -> i32 {
    let Some(doc) = ctx.cast::<DocCore>().as_mut() else {
        return 1;
    };
    let (Some(key), Some(css)) = (utf8(key, key_len), utf8(css, len)) else {
        return 2;
    };
    if key.is_empty() {
        doc.load_stylesheet(css);
    } else {
        doc.set_stylesheet(key, css);
    }
    0
}

unsafe extern "C" fn commit_current<H: NativeHostConfig>(
    ctx: Ctx,
    out: *mut CommitStats,
    focus: *mut *mut Node,
) -> u8 {
    let Some(doc) = ctx.cast::<Doc<H>>().as_mut() else {
        return 0;
    };
    let before = doc.input.focused;
    let stats = doc.commit(doc.viewport_w, doc.viewport_h);
    // JS reads its observed boxes after its own commit, also those a host commit changed before.
    doc.take_layout_report();
    if before != doc.input.focused {
        focus.write(doc.input.focused);
    }
    if !out.is_null() {
        out.write(stats);
    }
    u8::from(!doc.motion.is_empty())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_measure_font_text(
    ctx: Ctx,
    families: *const u8,
    families_len: usize,
    italic: u8,
    text: *const u8,
    len: usize,
    size: f32,
    weight: u16,
    out: *mut f32,
) {
    let (Some(doc), Some(out)) = (ctx.cast::<DocCore>().as_mut(), out.as_mut()) else {
        return;
    };
    *out = doc.measure_font_text(
        utf8(families, families_len).unwrap_or_default(),
        italic != 0,
        utf8(text, len).unwrap_or_default(),
        size,
        weight,
    );
}

/// Returns one when a live view needs an immediate background update.
///
/// # Safety
/// The runtime must own ctx and keep the node handle alive through the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_set_style(
    ctx: Ctx,
    node: *mut Node,
    key: u16,
    value: f64,
    unit: u8,
) -> u8 {
    // A BakeNodeState retains this allocation through the call. Unlike arbitrary
    // pointers passed to is_live, it can be checked without a registry lookup.
    if node.is_null() || (*node).doc != ctx {
        return 0;
    }
    let (Some(doc), Some(key)) = (ctx.cast::<DocCore>().as_mut(), StyleKey::from_u16(key)) else {
        return 0;
    };
    u8::from(doc.update_style(node, key, value, unit))
}

unsafe extern "C" fn try_translate<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    x: f64,
    y: f64,
) -> u8 {
    u8::from(owner::<H>(ctx, node).is_some_and(|d| d.try_style_translate(node, x, y)))
}

unsafe extern "C" fn transform_direct<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    matrix: *const Transform2D,
) -> u8 {
    let (Some(doc), Some(&t)) = (owner::<H>(ctx, node), matrix.as_ref()) else {
        return 0;
    };
    u8::from(doc.set_transform_direct(node, t))
}

unsafe extern "C" fn opacity_direct<H: NativeHostConfig>(ctx: Ctx, node: *mut Node, value: f32) {
    if let Some(doc) = owner::<H>(ctx, node) {
        doc.set_opacity_direct(node, value);
    }
}

unsafe extern "C" fn set_string<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    field: u8,
    ptr: *const u8,
    len: usize,
) {
    let (Some(doc), Some(s)) = (owner::<H>(ctx, node), utf8(ptr, len)) else {
        return;
    };
    match field {
        0 => doc.set_text(node, s),
        1 => doc.set_image_source(node, s),
        2 => doc.set_class_list(node, s),
        3 => doc.set_custom_payload(node, s),
        _ => {}
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_set_custom_floats(
    handle: JsiDocHandle,
    node: *mut Node,
    ptr: *const f32,
    len: usize,
) -> u8 {
    let Some(doc) = core_owner(handle.ctx, node) else {
        return 0;
    };
    let data = if len == 0 {
        &[]
    } else if ptr.is_null() || !ptr.is_aligned() || len > isize::MAX as usize / size_of::<f32>() {
        return 0;
    } else {
        std::slice::from_raw_parts(ptr, len)
    };
    match doc.update_custom_floats(node, data) {
        FloatUpdate::Deferred => 0,
        FloatUpdate::Unchanged => 1,
        FloatUpdate::Publish => {
            ((*handle.ops).publish_custom_floats)(handle.ctx, node);
            1
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_set_attr(
    ctx: Ctx,
    node: *mut Node,
    name: *const u8,
    name_len: usize,
    value: *const u8,
    value_len: usize,
    is_null: u8,
) {
    let Some(doc) = core_owner(ctx, node) else {
        return;
    };
    let Some(key) = utf8(name, name_len).filter(|s| !s.is_empty()) else {
        return;
    };
    let value = if is_null != 0 {
        None
    } else {
        let Some(s) = utf8(value, value_len) else {
            return;
        };
        Some(s)
    };
    doc.set_attr(node, key, value);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_lint_inline_style(
    ctx: Ctx,
    css: *const u8,
    len: usize,
    buf: *mut u8,
    cap: usize,
) -> usize {
    let Some(doc) = ctx.cast::<DocCore>().as_ref() else {
        return 0;
    };
    let Some(style_attr) = utf8(css, len) else {
        return 0;
    };
    let Some(err) = doc.lint_inline_style(style_attr) else {
        return 0;
    };
    if !buf.is_null() && cap > 0 {
        let count = err.len().min(cap - 1);
        std::ptr::copy_nonoverlapping(err.as_ptr(), buf, count);
        buf.add(count).write(0);
    }
    err.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_set_handlers(ctx: Ctx, node: *mut Node, mask: u32) {
    if let Some(doc) = core_owner(ctx, node) {
        doc.set_handlers(node, mask);
    }
}

/// Returns 0, or why nothing changed: 1 no such parent, 2 no such child, 3 `before` is not in the
/// parent, 4 the parent is in the child. `packages/core/src/signal/host-tree.js` names them.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_insert(
    handle: JsiDocHandle,
    parent: *mut Node,
    child: *mut Node,
    before: *mut Node,
) -> u8 {
    let Some(doc) = core_owner(handle.ctx, parent) else {
        return 1;
    };
    if !live(doc, child) || child == doc.root {
        return 2;
    }
    if !before.is_null() && (before == child || !live(doc, before) || (*before).parent != parent) {
        return 3;
    }
    // A move must not make an ancestor its own descendant.
    if !(*child).children.is_empty() || child == parent {
        let mut ancestor = parent;
        while !ancestor.is_null() {
            if ancestor == child {
                return 4;
            }
            ancestor = (*ancestor).parent;
        }
    }
    if (*child).parent.is_null() {
        doc.link_child(parent, child, before);
    } else {
        ((*handle.ops).reparent)(handle.ctx, parent, child, before);
    }
    0
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_remove(
    handle: JsiDocHandle,
    parent: *mut Node,
    child: *mut Node,
) {
    if let Some(doc) = core_owner(handle.ctx, parent)
        && live(doc, child)
        && (*child).parent == parent
    {
        ((*handle.ops).remove_child)(handle.ctx, parent, child);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_clear(handle: JsiDocHandle, parent: *mut Node) {
    if core_owner(handle.ctx, parent).is_some() {
        ((*handle.ops).clear_children)(handle.ctx, parent);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_geometry(
    ctx: Ctx,
    node: *mut Node,
    query: u8,
    out: *mut f32,
) {
    if out.is_null() {
        return;
    }
    let Some(doc) = core_owner(ctx, node) else {
        return;
    };
    let values = match query {
        0 => {
            let f = doc.node_rect(node);
            [f.x, f.y, f.w, f.h]
        }
        1 => {
            let f = doc.node_layout_frame(node);
            [f.x, f.y, f.w, f.h]
        }
        2 => [f32::from(u8::from(doc.is_in_modal_overlay(node))), 0.0, 0.0, 0.0],
        _ => return,
    };
    out.cast::<[f32; 4]>().write(values);
}

/// `scrollWidth`, `scrollHeight`, `scrollLeft`, `scrollTop`, and `scrollLeft` and `scrollTop` at the far end.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_scroll_state(ctx: Ctx, node: *mut Node, out: *mut f32) {
    let Some(doc) = core_owner(ctx, node) else { return };
    let ((w, h), range) = doc.node_scroll_metrics(node);
    let ((left, top), end) = (doc.scroll_offset(node), doc.scroll_end(node, range));
    out.cast::<[f32; 6]>().write([w, h, left, top, end.0, end.1]);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_layout_changes(ctx: Ctx) -> u32 {
    ctx.cast::<DocCore>().as_ref().map_or(0, |d| d.layout_changes())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_measure_in_window(
    ctx: Ctx,
    node: *mut Node,
    root_x: f32,
    root_y: f32,
    out: *mut f32,
) {
    if out.is_null() {
        return;
    }
    let Some(doc) = core_owner(ctx, node) else {
        out.cast::<[f32; 4]>().write([0.0; 4]);
        return;
    };
    let f = doc.measure_in_window(node, root_x, root_y);
    out.cast::<[f32; 4]>().write([f.x, f.y, f.w, f.h]);
}

/// Everything that an element says of its geometry, in the order of `readElementGeometry` in
/// packages/core/src/signal/geometry.js. Gives back `offsetParent`, null when there is none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_element_geometry(
    ctx: Ctx,
    node: *mut Node,
    root_x: f32,
    root_y: f32,
    out: *mut f32,
) -> *mut Node {
    let Some(doc) = core_owner(ctx, node) else { return null_mut() };
    let (rect, own) = (doc.measure_in_window(node, root_x, root_y), doc.offset_box(node));
    let ((left, top), (size, _)) = (doc.scroll_offset(node), doc.node_scroll_metrics(node));
    out.cast::<[[f32; 4]; 4]>().write([
        [rect.x, rect.y, rect.w, rect.h],
        [own.offset.x, own.offset.y, own.offset.w, own.offset.h],
        [own.client.x, own.client.y, own.client.w, own.client.h],
        [left, top, size.0, size.1],
    ]);
    own.parent
}

/// `MediaQueryList.media` for a query. As for a computed style: the length, and as much of the text as fits.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_media_text(query: *const u8, len: usize, buf: *mut u8, cap: usize) -> usize {
    write_text(&utf8(query, len).map_or_else(String::new, DocCore::media_text), buf, cap)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_media_matches(ctx: Ctx, query: *const u8, len: usize) -> u8 {
    let doc = ctx.cast::<DocCore>().as_ref();
    u8::from(doc.zip(utf8(query, len)).is_some_and(|(doc, query)| doc.media_matches(query)))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_watch_media(ctx: Ctx, on: u8) {
    if let Some(doc) = ctx.cast::<DocCore>().as_mut() {
        doc.watch_media(on != 0);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_take_media_report(ctx: Ctx) -> u8 {
    u8::from(ctx.cast::<DocCore>().as_mut().is_some_and(|doc| doc.take_media_report()))
}

unsafe fn write_text(value: &str, buf: *mut u8, cap: usize) -> usize {
    if !buf.is_null() && cap > 0 {
        let count = value.len().min(cap - 1);
        std::ptr::copy_nonoverlapping(value.as_ptr(), buf, count);
        buf.add(count).write(0);
    }
    value.len()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_computed_style(
    ctx: Ctx,
    node: *mut Node,
    prop: *const u8,
    len: usize,
    buf: *mut u8,
    cap: usize,
) -> usize {
    let value = match (core_owner(ctx, node), utf8(prop, len)) {
        (Some(doc), Some(key)) => doc.computed_style_prop(node, key),
        _ => String::new(),
    };
    write_text(&value, buf, cap)
}

unsafe extern "C" fn focus<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    action: u8,
    flag: u8,
) {
    let Some(doc) = owner::<H>(ctx, node) else {
        return;
    };
    if !doc.is_connected(node) {
        return;
    }
    match action {
        0 if flag != 0 => _ = doc.give_focus_back(node),
        0 => _ = doc.focus_node_from_script(node),
        1 if doc.input.focused == node => _ = doc.focus_node(null_mut(), false),
        2 => doc.focus_reported(node, flag != 0),
        _ => {}
    }
}

unsafe extern "C" fn scroll_to<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    x: f32,
    y: f32,
    animated: u8,
) -> u8 {
    owner::<H>(ctx, node).is_some_and(|doc| doc.scroll_to(node, x, y, animated != 0)).into()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_overlay(
    handle: JsiDocHandle,
    node: *mut Node,
    action: u8,
    opener: *mut Node,
) {
    let Some(doc) = core_owner(handle.ctx, node) else {
        return;
    };
    if !doc.is_connected(node) {
        return;
    }
    match action {
        1 => doc.show_modal_from(node, opener),
        2 => ((*handle.ops).hide_overlay)(handle.ctx, node),
        _ => {}
    }
}

unsafe extern "C" fn publish_background<H: NativeHostConfig>(ctx: Ctx, node: *mut Node) {
    (*ctx.cast::<Doc<H>>()).publish_background(node);
}

unsafe extern "C" fn publish_custom_floats<H: NativeHostConfig>(ctx: Ctx, node: *mut Node) {
    (*ctx.cast::<Doc<H>>()).publish_custom_floats(node);
}

unsafe extern "C" fn reparent<H: NativeHostConfig>(
    ctx: Ctx,
    parent: *mut Node,
    child: *mut Node,
    before: *mut Node,
) {
    (*ctx.cast::<Doc<H>>()).insert_node(parent, child, before);
}

unsafe extern "C" fn remove_child<H: NativeHostConfig>(
    ctx: Ctx,
    parent: *mut Node,
    child: *mut Node,
) {
    (*ctx.cast::<Doc<H>>()).remove_node(parent, child);
}

unsafe extern "C" fn clear_children<H: NativeHostConfig>(ctx: Ctx, node: *mut Node) {
    (*ctx.cast::<Doc<H>>()).clear_children(node);
}

unsafe extern "C" fn hide_overlay<H: NativeHostConfig>(ctx: Ctx, node: *mut Node) {
    (*ctx.cast::<Doc<H>>()).hide_overlay(node);
}

/// A key press, reported before the page hears of it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_note_key_down(ctx: Ctx, shortcut: u8) {
    if let Some(doc) = ctx.cast::<DocCore>().as_mut() {
        doc.note_key_down(shortcut != 0);
    }
}

/// Where C++ reads whether `bake_jsi_core_scroll_from_start` can change a number. The place stays as long as the document.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_starts_at_an_end(ctx: Ctx) -> *const StartsAtAnEnd {
    if ctx.is_null() { std::ptr::null() } else { &raw const (*ctx.cast::<DocCore>()).starts_at_an_end }
}

#[cfg(debug_assertions)]
thread_local! {
    /// How often C++ asked for the way from the start. An event of what starts at its upper left corner asks nothing.
    pub static SCROLL_START_CALLS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// Makes `scrollLeft` and `scrollTop` of an offset that a host reports.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_scroll_from_start(ctx: Ctx, node: *mut Node, offset: *mut f64) {
    #[cfg(debug_assertions)]
    SCROLL_START_CALLS.set(SCROLL_START_CALLS.get() + 1);
    let Some(doc) = core_owner(ctx, node) else { return };
    let offset = &mut *offset.cast::<[f64; 2]>();
    let (left, top) = doc.scroll_from_start(node, (offset[0] as f32, offset[1] as f32));
    *offset = [left.into(), top.into()];
}

unsafe extern "C" fn bind_keyboard<H: NativeHostConfig>(ctx: Ctx, node: *mut Node, kind: u8, offset: f32, closed: f32) {
    if let Some(doc) = owner::<H>(ctx, node) {
        if kind == bake_core::doc::SCROLL_FOCUS {
            doc.scroll_to_focus(node, offset, closed);
        } else {
            doc.bind_keyboard(node, kind, offset, closed);
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_observe_keyboard(ctx: Ctx, bit: u8, enabled: u8) {
    let Some(doc) = ctx.cast::<DocCore>().as_mut() else { return };
    if enabled != 0 { doc.keyboard.observers |= bit; } else { doc.keyboard.observers &= !bit; }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_jsi_core_read_keyboard(ctx: Ctx, out: *mut f64) -> u8 {
    let Some(doc) = ctx.cast::<DocCore>().as_ref() else { return 0 };
    let f = doc.keyboard.frame;
    let values = [f.uncovered(f.height), f.uncovered(f.target), f.inset, f.progress, f.duration, f.phase.into(), u8::from(f.visible).into()];
    out.copy_from_nonoverlapping(values.as_ptr(), 7);
    1
}
