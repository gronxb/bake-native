//! Synchronous document operations for Hermes. Only the context is erased. Each table
//! dispatches directly into one concrete Doc<H> on the document thread.

use crate::{BakeJsiRuntimeRaw, JsiEnvC};
use bake_core::doc::{CommitStats, Doc};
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
    pub init_viewport: unsafe extern "C" fn(Ctx, f32, f32),
    pub is_live: unsafe extern "C" fn(Ctx, *mut Node) -> u8,
    pub root: unsafe extern "C" fn(Ctx) -> *mut Node,
    pub font_scale: unsafe extern "C" fn(Ctx) -> f32,
    pub create: unsafe extern "C" fn(Ctx, u8) -> *mut Node,
    pub create_custom: unsafe extern "C" fn(Ctx, u32) -> *mut Node,
    pub register_custom: unsafe extern "C" fn(Ctx, *const u8, usize) -> u32,
    pub stylesheet: unsafe extern "C" fn(Ctx, *const u8, usize, *const u8, usize) -> i32,
    pub commit_current: unsafe extern "C" fn(Ctx, *mut CommitStats) -> u8,
    pub measure_font_text:
        unsafe extern "C" fn(Ctx, *const u8, usize, u8, *const u8, usize, f32, u16, *mut f32),
    pub set_style: unsafe extern "C" fn(Ctx, *mut Node, u16, f64, u8),
    pub try_translate: unsafe extern "C" fn(Ctx, *mut Node, f64, f64) -> u8,
    pub transform_direct: unsafe extern "C" fn(Ctx, *mut Node, *const Transform2D) -> u8,
    pub opacity_direct: unsafe extern "C" fn(Ctx, *mut Node, f32),
    pub set_string: unsafe extern "C" fn(Ctx, *mut Node, u8, *const u8, usize),
    pub set_custom_floats: unsafe extern "C" fn(Ctx, *mut Node, *const f32, usize) -> u8,
    pub set_attr: unsafe extern "C" fn(Ctx, *mut Node, *const u8, usize, *const u8, usize, u8),
    pub set_handlers: unsafe extern "C" fn(Ctx, *mut Node, u32),
    pub insert: unsafe extern "C" fn(Ctx, *mut Node, *mut Node, *mut Node),
    pub remove: unsafe extern "C" fn(Ctx, *mut Node, *mut Node),
    pub clear: unsafe extern "C" fn(Ctx, *mut Node),
    pub geometry: unsafe extern "C" fn(Ctx, *mut Node, u8, *mut f32),
    pub computed_style:
        unsafe extern "C" fn(Ctx, *mut Node, *const u8, usize, *mut u8, usize) -> usize,
    pub focus: unsafe extern "C" fn(Ctx, *mut Node, u8, u8),
    pub scroll_to: unsafe extern "C" fn(Ctx, *mut Node, f32, f32, u8),
    pub overlay: unsafe extern "C" fn(Ctx, *mut Node, u8, u8, *mut Node),
}

pub const fn ops_for<H: NativeHostConfig>() -> &'static JsiDocOps {
    &JsiDocOps {
        init_viewport: init_viewport::<H>,
        is_live: is_live::<H>,
        root: root::<H>,
        font_scale: font_scale::<H>,
        create: create::<H>,
        create_custom: create_custom::<H>,
        register_custom: register_custom::<H>,
        stylesheet: stylesheet::<H>,
        commit_current: commit_current::<H>,
        measure_font_text: measure_font_text::<H>,
        set_style: set_style::<H>,
        try_translate: try_translate::<H>,
        transform_direct: transform_direct::<H>,
        opacity_direct: opacity_direct::<H>,
        set_string: set_string::<H>,
        set_custom_floats: set_custom_floats::<H>,
        set_attr: set_attr::<H>,
        set_handlers: set_handlers::<H>,
        insert: insert::<H>,
        remove: remove::<H>,
        clear: clear::<H>,
        geometry: geometry::<H>,
        computed_style: computed_style::<H>,
        focus: focus::<H>,
        scroll_to: scroll_to::<H>,
        overlay: overlay::<H>,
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

unsafe fn live<H: NativeHostConfig>(doc: &Doc<H>, node: *mut Node) -> bool {
    !node.is_null() && doc.owns_node(node) && !(*node).removed
}

unsafe fn owner<'a, H: NativeHostConfig>(ctx: Ctx, node: *mut Node) -> Option<&'a mut Doc<H>> {
    let doc = ctx.cast::<Doc<H>>().as_mut()?;
    live(doc, node).then_some(doc)
}

unsafe extern "C" fn init_viewport<H: NativeHostConfig>(ctx: Ctx, w: f32, h: f32) {
    if let Some(doc) = ctx.cast::<Doc<H>>().as_mut()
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

unsafe extern "C" fn is_live<H: NativeHostConfig>(ctx: Ctx, node: *mut Node) -> u8 {
    u8::from(
        ctx.cast::<Doc<H>>()
            .as_ref()
            .is_some_and(|doc| live(doc, node)),
    )
}

unsafe extern "C" fn root<H: NativeHostConfig>(ctx: Ctx) -> *mut Node {
    ctx.cast::<Doc<H>>().as_ref().map_or(null_mut(), |d| d.root)
}

unsafe extern "C" fn font_scale<H: NativeHostConfig>(ctx: Ctx) -> f32 {
    ctx.cast::<Doc<H>>().as_ref().map_or(1., |d| d.font_scale)
}

unsafe extern "C" fn create<H: NativeHostConfig>(ctx: Ctx, kind: u8) -> *mut Node {
    let (Some(doc), Some(tag)) = (ctx.cast::<Doc<H>>().as_mut(), Tag::from_u32(kind.into())) else {
        return null_mut();
    };
    doc.create_node(tag)
}

unsafe extern "C" fn create_custom<H: NativeHostConfig>(ctx: Ctx, id: u32) -> *mut Node {
    ctx.cast::<Doc<H>>()
        .as_mut()
        .map_or(null_mut(), |d| d.create_custom_node(id))
}

unsafe extern "C" fn register_custom<H: NativeHostConfig>(
    ctx: Ctx,
    name: *const u8,
    len: usize,
) -> u32 {
    let Some(doc) = ctx.cast::<Doc<H>>().as_mut() else {
        return 0;
    };
    utf8(name, len)
        .filter(|s| !s.is_empty())
        .map_or(0, |s| doc.register_custom_view(s))
}

unsafe extern "C" fn stylesheet<H: NativeHostConfig>(
    ctx: Ctx,
    key: *const u8,
    key_len: usize,
    css: *const u8,
    len: usize,
) -> i32 {
    let Some(doc) = ctx.cast::<Doc<H>>().as_mut() else {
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

unsafe extern "C" fn commit_current<H: NativeHostConfig>(ctx: Ctx, out: *mut CommitStats) -> u8 {
    let Some(doc) = ctx.cast::<Doc<H>>().as_mut() else {
        return 0;
    };
    let stats = doc.commit(doc.viewport_w, doc.viewport_h);
    if !out.is_null() {
        out.write(stats);
    }
    u8::from(!doc.motion.is_empty())
}

unsafe extern "C" fn measure_font_text<H: NativeHostConfig>(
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
    let (Some(doc), Some(out)) = (ctx.cast::<Doc<H>>().as_mut(), out.as_mut()) else {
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

unsafe extern "C" fn set_style<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    key: u16,
    value: f64,
    unit: u8,
) {
    if let (Some(doc), Some(key)) = (owner::<H>(ctx, node), StyleKey::from_u16(key)) {
        doc.set_style(node, key, value, unit);
    }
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

unsafe extern "C" fn set_custom_floats<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    ptr: *const f32,
    len: usize,
) -> u8 {
    let Some(doc) = owner::<H>(ctx, node) else {
        return 0;
    };
    let data = if len == 0 {
        &[]
    } else if ptr.is_null() || !ptr.is_aligned() || len > isize::MAX as usize / size_of::<f32>() {
        return 0;
    } else {
        std::slice::from_raw_parts(ptr, len)
    };
    u8::from(doc.set_custom_floats(node, data))
}

unsafe extern "C" fn set_attr<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    name: *const u8,
    name_len: usize,
    value: *const u8,
    value_len: usize,
    is_null: u8,
) {
    let Some(doc) = owner::<H>(ctx, node) else {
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

unsafe extern "C" fn set_handlers<H: NativeHostConfig>(ctx: Ctx, node: *mut Node, mask: u32) {
    if let Some(doc) = owner::<H>(ctx, node) {
        doc.set_handlers(node, mask);
    }
}

unsafe extern "C" fn insert<H: NativeHostConfig>(
    ctx: Ctx,
    parent: *mut Node,
    child: *mut Node,
    before: *mut Node,
) {
    let Some(doc) = owner::<H>(ctx, parent) else {
        return;
    };
    if !live(doc, child)
        || child == doc.root
        || before == child
        || (!before.is_null() && (!live(doc, before) || (*before).parent != parent))
    {
        return;
    }
    // A move must not make an ancestor its own descendant.
    if !(*child).children.is_empty() || child == parent {
        let mut ancestor = parent;
        while !ancestor.is_null() {
            if ancestor == child {
                return;
            }
            ancestor = (*ancestor).parent;
        }
    }
    doc.insert_node(parent, child, before);
}

unsafe extern "C" fn remove<H: NativeHostConfig>(ctx: Ctx, parent: *mut Node, child: *mut Node) {
    if let Some(doc) = owner::<H>(ctx, parent)
        && live(doc, child)
        && (*child).parent == parent
    {
        doc.remove_node(parent, child);
    }
}

unsafe extern "C" fn clear<H: NativeHostConfig>(ctx: Ctx, parent: *mut Node) {
    if let Some(doc) = owner::<H>(ctx, parent) {
        doc.clear_children(parent);
    }
}

unsafe extern "C" fn geometry<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    query: u8,
    out: *mut f32,
) {
    if out.is_null() {
        return;
    }
    let Some(doc) = owner::<H>(ctx, node) else {
        return;
    };
    let values = match query {
        0 => {
            let f = doc.node_rect(node);
            [f.x, f.y, f.w, f.h]
        }
        1 => {
            let ((w, h), (mx, my)) = doc.node_scroll_metrics(node);
            [mx, my, w, h]
        }
        _ => return,
    };
    out.cast::<[f32; 4]>().write(values);
}

unsafe extern "C" fn computed_style<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    prop: *const u8,
    len: usize,
    buf: *mut u8,
    cap: usize,
) -> usize {
    let value = match (owner::<H>(ctx, node), utf8(prop, len)) {
        (Some(doc), Some(key)) => doc.computed_style_prop(node, key),
        _ => String::new(),
    };
    if !buf.is_null() && cap > 0 {
        let count = value.len().min(cap - 1);
        std::ptr::copy_nonoverlapping(value.as_ptr(), buf, count);
        buf.add(count).write(0);
    }
    value.len()
}

unsafe extern "C" fn focus<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    action: u8,
    visible: u8,
) {
    let Some(doc) = owner::<H>(ctx, node) else {
        return;
    };
    if !doc.is_connected(node) {
        return;
    }
    match action {
        0 => doc.focus_node(node, visible != 0),
        1 if doc.input.focused == node => doc.focus_node(null_mut(), false),
        _ => return,
    };
}

unsafe extern "C" fn scroll_to<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    x: f32,
    y: f32,
    animated: u8,
) {
    if let Some(doc) = owner::<H>(ctx, node) {
        doc.scroll_to(node, x, y, animated != 0);
    }
}

unsafe extern "C" fn overlay<H: NativeHostConfig>(
    ctx: Ctx,
    node: *mut Node,
    action: u8,
    light_dismiss: u8,
    source: *mut Node,
) {
    let Some(doc) = owner::<H>(ctx, node) else {
        return;
    };
    if !doc.is_connected(node) || (!source.is_null() && !doc.is_connected(source)) {
        return;
    }
    match action {
        0 => doc.show_popover_from(node, light_dismiss != 0, source),
        1 => doc.show_modal(node),
        2 => doc.hide_overlay(node),
        _ => {}
    }
}
