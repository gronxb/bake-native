//! Document tree, atomic refcount + thread-safe release queue, CSS cascade + direct numeric
//! inline style resolution, Taffy 0.16 layout with fixed-box `<Text>` skip, CustomView registry,
//! controls, overlays/popovers, sticky constraints, a11y, motion, and direct host commits.

mod animation;
mod attributes;
mod commit;
mod computed_style;
mod host_apply;
mod host_lift;
mod inline_ifc;
mod interaction;
mod layout_dump;
mod layout_queries;
mod layout_state;
pub(crate) mod line_clamp;
pub(crate) mod list_marker;
mod overlays;
mod paint;
#[cfg(test)]
mod perf;
mod presentation;
mod pseudo;
mod properties;
mod strut;
mod stylesheets;
mod text;
pub(crate) mod text_breaks;
mod picker;
mod text_measure;
mod transitions;
mod tree;

use layout_state::LayoutState;
use paint::{build_applied_text_meta, build_applied_visual, painted_background};
pub use text::apply_text_transform;
pub use text_breaks::strip_display_trailing_hard_break;
use text::{
    apply_word_break_opportunities, balance_text_lines, expand_tabs, min_content_token_weight,
    min_content_tokens,
};

use std::ffi::c_void;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use bake_css::ComputedStyle as CssComputed;

use crate::a11y::{
    build_a11y_snapshot, compute_applied_a11y, AxNodeSnapshot, AxRole, BakeA11yProps, TriState,
};
use crate::controls::{ControlKind, ControlState};
use crate::css_bridge::{extract_background_image, merge_css_and_inline, CssEngine, StyleContext, STYLE_SCOPE_ATTR};
use crate::custom_view::{
    CustomViewData, CustomViewRegistry, CustomViewTypeId, CUSTOM_TYPE_AUTHOR_CONTROL, CUSTOM_TYPE_CHART,
    CUSTOM_TYPE_CONTROL,
    CUSTOM_TYPE_SVG, CUSTOM_TYPE_SWIFTUI, CUSTOM_TYPE_VIDEO,
};
use crate::events::{bounding_client_rect, hit_test, move_focus_next, InputState};
use crate::layout::{LayoutEngine, LayoutNodeId, MeasureWidth, TaffyLayout};
use crate::motion::{
    ActiveTransformTransition, ActiveTransition, Easing, MotionCompletion, MotionEngine, MotionProp,
};
use crate::node::{
    mark_dirty, Node, DIRTY_A11Y, DIRTY_CHILDREN, DIRTY_CONTROL, DIRTY_CUSTOM, DIRTY_HANDLERS,
    DIRTY_IMAGE, DIRTY_INHERIT, DIRTY_INITIAL, DIRTY_LAYOUT, DIRTY_RESTYLE_SUBTREE, DIRTY_STYLE, DIRTY_SUBTREE, DIRTY_TEXT,
    DIRTY_TRANSFORM, DIRTY_VISUAL,
};
use crate::overlay::{CloseAction, ModalViewport, OverlayStack};
use crate::sticky::{
    StickyConstraint, POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC,
    POSITION_STICKY,
};
use crate::style::{
    Applied, AppliedBgImageSpec, AppliedImageSpec, AppliedTextMeta, AppliedVisual, Dim, Frame,
    InheritedStyle, StyleComputed, Transform2D,
};
use crate::style_keys::{StyleKey, HANDLER_PRESS, UNIT_POINT};
use crate::tags::{
    Tag, DISPLAY_BLOCK, DISPLAY_CONTENTS, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE,
    DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX, DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_CUSTOM,
    VIEW_KIND_IMAGE, VIEW_KIND_INPUT, VIEW_KIND_LIST, VIEW_KIND_SCROLL, VIEW_KIND_SVG,
    VIEW_KIND_TEXT, VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO,
};

#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct CommitStats {
    pub nodes_visited: u32,
    pub host_calls: u32,
    pub layout_ms: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct HostCallbacks {
    pub ctx: *mut c_void,
    pub create_view: Option<unsafe extern "C" fn(ctx: *mut c_void, view_kind: u32) -> *mut c_void>,
    pub create_custom_view: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view_kind: u32, custom_type_id: u32) -> *mut c_void,
    >,
    pub release_view: Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void)>,
    pub insert_child: Option<
        unsafe extern "C" fn(ctx: *mut c_void, parent: *mut c_void, child: *mut c_void, index: i32),
    >,
    pub remove_child:
        Option<unsafe extern "C" fn(ctx: *mut c_void, parent: *mut c_void, child: *mut c_void)>,
    pub set_frame: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, x: f32, y: f32, w: f32, h: f32),
    >,
    pub set_visual: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, visual: *const AppliedVisual),
    >,
    pub set_transform: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            transform: *const Transform2D,
            origin_x: f32,
            origin_y: f32,
        ),
    >,
    pub set_text: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            utf8: *const u8,
            len: usize,
            meta: *const AppliedTextMeta,
        ),
    >,
    pub set_image: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            src_utf8: *const u8,
            src_len: usize,
            spec: *const AppliedImageSpec,
        ),
    >,
    pub set_custom_floats: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            custom_type_id: u32,
            data: *const f32,
            n: usize,
            accent_argb: u32,
        ),
    >,
    pub set_custom_payload: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            custom_type_id: u32,
            utf8: *const u8,
            len: usize,
        ),
    >,
    pub set_control: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            control_kind: u8,
            value_utf8: *const u8,
            value_len: usize,
            checked: u8,
            disabled: u8,
            numeric_value: f64,
        ),
    >,
    pub set_list_config: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            item_count: u32,
            item_height: f32,
            horizontal: u8,
        ),
    >,
    pub set_sticky: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            constraint: *const StickyConstraint,
        ),
    >,
    pub set_scroll_to:
        Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, x: f32, y: f32, animated: u8)>,
    pub set_handlers:
        Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, node: *mut Node, mask: u32)>,
    pub measure_text: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            utf8: *const u8,
            len: usize,
            font_size: f32,
            weight: u16,
            max_lines: u8,
            max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ),
    >,
    pub set_a11y: Option<
        unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, a11y: *const BakeA11yProps),
    >,
    pub set_focus: Option<unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, focused: u8)>,
    pub set_background_image: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            view: *mut c_void,
            url: *const u8,
            url_len: usize,
            spec: *const AppliedBgImageSpec,
        ),
    >,
    pub on_motion_end: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            node: *mut Node,
            is_animation: u8,
            name: *const u8,
            name_len: usize,
            elapsed_ms: f64,
        ),
    >,
    /// Optional: the font `measure_text` lays text out in at `font_size` / `weight`: its ascent
    /// and descent (positive, below the baseline), rounded to device px as Blink rounds them, and
    /// its `line-height: normal`. Returns 1 when it wrote them. With it the core places inline
    /// text as Chromium does (an inline box's rect is its content area, text sits on its baseline,
    /// a line includes its block's strut); without it, by the line height alone.
    pub font_metrics: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            font_size: f32,
            weight: u16,
            out_ascent: *mut f32,
            out_descent: *mut f32,
            out_normal_line_height: *mut f32,
        ) -> u8,
    >,
}

/// A font's vertical metrics as the host lays it out ([`HostCallbacks::font_metrics`]), in px.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HostFontMetrics {
    pub ascent: f32,
    pub descent: f32,
    pub normal_line_height: f32,
}

/// Half-leading above a line box's content area: Blink's `CalculateLeadingSpace` floors it to a
/// whole device px at `dpr` (rounded to 1/64 device-px LayoutUnits first so thirds of a CSS px at
/// 3x do not lose a pixel to float rounding).
#[inline]
pub fn half_leading_above(leading: f32, dpr: f32) -> f32 {
    let s = if dpr > 0.0 && dpr.is_finite() { dpr as f64 } else { 1.0 };
    let device = ((leading as f64) * s * 64.0).round() / 64.0;
    ((device / 2.0).floor() / s) as f32
}

/// Blink's `SnapBorderWidth` (`StyleBuilderConverter::ConvertLineWidth`): positive border widths
/// floor to whole device pixels, clamping sub-1px values up to 1 device pixel (`1 / dpr`).
/// Thus `StyleSheet.hairlineWidth` baked at 2x (`0.5px`) snaps to `1 / dpr` at 1x (`1px`),
/// 2x (`0.5px`), 2.625x (`0.38095px`), and 3x (`0.33333px`), matching Chromium and eliminating
/// snapshot-vs-hydrated flicker across every DPI.
#[inline]
pub fn snap_border_width(w: f32, dpr: f32) -> f32 {
    if w <= 0.0 || !w.is_finite() {
        return 0.0;
    }
    let s = if dpr > 0.0 && dpr.is_finite() { dpr as f64 } else { 1.0 };
    let device = ((w as f64) * s + 1e-6).floor().max(1.0);
    (device / s) as f32
}

impl HostFontMetrics {
    /// The content area of an inline box in this font: ascent + descent.
    pub fn content_area(&self) -> f32 {
        self.ascent + self.descent
    }

    /// The baseline's distance below the top of a line box `line_h` tall: Blink floors the
    /// half-leading above the content area to a whole device px at `dpr`.
    pub fn baseline_in(&self, line_h: f32, dpr: f32) -> f32 {
        self.ascent + half_leading_above(line_h - self.content_area(), dpr)
    }
}

/// Wrapper so `*mut Node` can be pushed onto the thread-safe release queue from any finalizer thread.
pub(crate) struct ReleasePtr(*mut Node);
// SAFETY: Finalizer threads only push the raw pointer; only the main thread dereferences and frees it.
unsafe impl Send for ReleasePtr {}

pub(crate) type ReleaseQueue = Arc<Mutex<Vec<ReleasePtr>>>;

pub type CanvasPresenter = unsafe extern "C" fn(*mut c_void, *mut c_void, u32, u32, *const u8);

/// Optional Rust-host text measurer receiving the node's CSS `font-family` list, `italic`,
/// `word_break`, and `font_variant_numeric` bitmask (kept outside `#[repr(C)] HostCallbacks` so the C ABI stays frozen).
pub type StyledMeasureFn =
    unsafe fn(*mut c_void, &[String], &str, f32, u16, bool, u8, f32, u8, u8) -> Option<(f32, f32)>;

/// Optional Rust-host font metrics callback receiving CSS `font-family` and `italic`.
pub type StyledFontMetricsFn =
    unsafe fn(*mut c_void, &[String], f32, u16, bool) -> Option<HostFontMetrics>;

pub struct Doc {
    pub present_canvas: Option<CanvasPresenter>,
    pub host: HostCallbacks,
    pub styled_measure: Option<StyledMeasureFn>,
    pub styled_font_metrics: Option<StyledFontMetricsFn>,
    pub layout: TaffyLayout,
    pub root: *mut Node,
    pub viewport_w: f32,
    pub viewport_h: f32,
    layout_state: LayoutState,
    pub dpr: f32,
    pub dark_mode: bool,
    pub locale: String,
    pub rtl: bool,
    /// Horizontal offset applied to non-fixed root children when a `direction: rtl` root
    /// overflows to the left, shifting document coordinates to start at `x = 0` while `root.scroll_x`
    /// starts at `root_rtl_shift` so the viewport initially shows the right edge (matching Chromium).
    pub root_rtl_shift: f32,
    pub font_scale: f32,
    pub root_font_size: f32,
    pub safe_insets: [f32; 4], // top, right, bottom, left
    /// A `<label>`, its text, its `for` or an id changed: the next commit names every labelable
    /// element again (a label names a control elsewhere in the tree).
    labels_dirty: bool,
    pub external_header: bool,
    pub external_tabbar: bool,
    /// Opt-in flag for hosts that render `Node::inline_fragments` (multi-run CSS IFC).
    pub supports_inline_fragments: bool,
    pub live_nodes: u32,
    pub css: CssEngine,
    pub custom_views: CustomViewRegistry,
    pub overlays: OverlayStack,
    pub input: InputState,
    pub motion: MotionEngine,
    release_queue: ReleaseQueue,
}

#[inline]
pub fn snap_edge(v: f32, scale: f32) -> f32 {
    if scale <= 0.0 || !scale.is_finite() {
        return v;
    }
    let s = scale as f64;
    ((((v as f64) * s * 64.0).round() / 64.0) + 0.5).floor() as f32 / scale
}

impl Doc {
    pub fn new(host: HostCallbacks, root_view: *mut c_void) -> Box<Doc> {
        let mut doc = Box::new(Doc {
            host,
            styled_measure: None,
            styled_font_metrics: None,
            present_canvas: None,
            layout: TaffyLayout::new(),
            root: std::ptr::null_mut(),
            viewport_w: 0.0,
            viewport_h: 0.0,
            layout_state: LayoutState::new(),
            dpr: 1.0,
            dark_mode: false,
            locale: "en".to_owned(),
            rtl: false,
            root_rtl_shift: 0.0,
            font_scale: 1.0,
            root_font_size: 16.0,
            safe_insets: [0.0; 4],
            labels_dirty: false,
            external_header: false,
            external_tabbar: false,
            supports_inline_fragments: false,
            live_nodes: 0,
            css: CssEngine::new(),
            custom_views: CustomViewRegistry::new(),
            overlays: OverlayStack::default(),
            input: InputState::default(),
            motion: MotionEngine::default(),
            release_queue: ReleaseQueue::default(),
        });
        let doc_ptr: *mut Doc = &mut *doc;
        let layout_id = doc.layout.create(std::ptr::null_mut());
        let mut root_node = Box::new(Node::new(doc_ptr, doc.release_queue.clone(), Tag::View, true, layout_id, 1, true));
        root_node.view = root_view;
        root_node.view_attached = true;
        let root_ptr = Box::into_raw(root_node);
        doc.root = root_ptr;
        doc.live_nodes = 1;
        doc
    }

    pub fn layout_dirty(&self) -> bool {
        self.layout_state.is_dirty()
    }

    /// The `1rem` size in CSS px: `html`'s resolved `font-size` when stylesheets are active,
    /// otherwise the document's `root_font_size` (`16.0 * font_scale`).
    pub fn effective_root_font_size(&self) -> f32 {
        self.css.html_font_size().unwrap_or(self.root_font_size)
    }

    pub fn register_custom_view(&mut self, name: &str) -> CustomViewTypeId {
        self.custom_views.register(name)
    }

    pub unsafe fn content_height(&self) -> f32 {
        if self.root.is_null() {
            return 0.0;
        }
        let root = &*self.root;
        let pad_b = match root.computed.padding_bottom {
            Dim::Point(v) => v,
            _ => 0.0,
        };
        let mut max_bottom = 0.0f32;
        for &c in &root.children {
            if !c.is_null()
                && !(*c).removed
                && !(*c).computed.is_hidden()
                && (*c).computed.position != POSITION_FIXED
            {
                let f = (*c)
                    .applied
                    .frame
                    .unwrap_or_else(|| self.layout.frame((*c).layout_id));
                max_bottom = max_bottom.max(f.y + f.h);
            }
        }
        if max_bottom > 0.0 {
            max_bottom + pad_b
        } else {
            self.layout.content_height(root.layout_id)
        }
    }
}

/// Whether `n` is a flex container whose content is its own text (one anonymous flex item).
fn is_flex_text(n: &Node) -> bool {
    matches!(n.computed.display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX)
        && n.text.is_some()
        && n.children.is_empty()
        && n.control.is_none()
        && !n.line_box
        && n.effective_view_kind() == VIEW_KIND_TEXT
}

/// The containing block of an absolutely or fixed positioned box (the root when none is nearer).
pub(crate) unsafe fn containing_block_of(node: *const Node, pos: u8) -> *mut Node {
    if (*node).generated == Some(crate::node::GeneratedKind::Marker) {
        return (*node).parent;
    }
    let mut cur = (*node).parent;
    while !cur.is_null() {
        let c = &*cur;
        if c.is_root
            || c.computed.establishes_fixed_cb()
            || (pos == POSITION_ABSOLUTE && c.computed.position != POSITION_STATIC)
        {
            return cur;
        }
        cur = c.parent;
    }
    cur
}

/// True when `maybe` is `node` or inside it.
unsafe fn contains_node(node: *const Node, maybe: *const Node) -> bool {
    let mut cur = maybe;
    while !cur.is_null() {
        if cur == node {
            return true;
        }
        cur = (*cur).parent;
    }
    false
}

/// True when any non-root ancestor establishes a containing block for `position: fixed` descendants.
pub(crate) unsafe fn has_fixed_cb_ancestor(node: *const Node) -> bool {
    if node.is_null()
        || (*node)
            .element_state
            .intersects(bake_css::ElementState::POPOVER_OPEN.union(bake_css::ElementState::MODAL))
    {
        return false;
    }
    let mut cur = (*node).parent;
    while !cur.is_null() && !(*cur).is_root {
        if (*cur).computed.establishes_fixed_cb() {
            return true;
        }
        cur = (*cur).parent;
    }
    false
}

/// Convert Taffy's containing-block-relative frame for out-of-flow (`absolute`/`fixed`/`viewport`) boxes
/// into immediate-DOM-parent-relative coordinates so native subviews land at exact layout positions.
unsafe fn taffy_frame_relative_to_parent(
    node: *const Node,
    taffy_frame: Frame,
    is_top_layer: bool,
) -> Frame {
    if node.is_null()
        || (*node).is_root
        || (*node).parent.is_null()
        || (*node).generated == Some(crate::node::GeneratedKind::Marker)
    {
        return taffy_frame;
    }
    let pos = (*node).computed.position;
    if !is_top_layer && pos != POSITION_ABSOLUTE && pos != POSITION_FIXED {
        return taffy_frame;
    }
    let mut ox = 0.0f32;
    let mut oy = 0.0f32;
    let mut cur = (*node).parent;
    while !cur.is_null() {
        let c = &*cur;
        let is_cb = c.is_root
            || (!is_top_layer
                && (c.computed.establishes_fixed_cb()
                    || (pos == POSITION_ABSOLUTE && c.computed.position != POSITION_STATIC)));
        if is_cb {
            break;
        }
        let f = c.applied.frame.unwrap_or_default();
        ox += f.x;
        oy += f.y;
        cur = c.parent;
    }
    Frame {
        x: taffy_frame.x - ox,
        y: taffy_frame.y - oy,
        w: taffy_frame.w,
        h: taffy_frame.h,
    }
}

/// CSS Flexbox §4 / CSS Text §4.1.2: an anonymous text run inside a flex or grid container is
/// its own inline formatting context, so collapsible leading/trailing whitespace is removed (and
/// a whitespace-only run is not rendered as a flex/grid item).
pub unsafe fn flex_trimmed_text<'a>(node: &Node, text: &'a str) -> &'a str {
    if !is_text_run(node) || node.parent.is_null() {
        return text;
    }
    if !matches!(
        (*node.parent).computed.display,
        DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID
    ) {
        if node.collapsed_leading_ws {
            return match node.computed.inherited.white_space {
                0 | 1 => text.trim_start_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0c')),
                4 => text.trim_start_matches(|c: char| matches!(c, ' ' | '\t')),
                _ => text,
            };
        }
        return text;
    }
    match node.computed.inherited.white_space {
        0 | 1 => text.trim_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0c')),
        4 => text.trim_matches(|c: char| matches!(c, ' ' | '\t')),
        _ => text,
    }
}

unsafe fn ordered_child_lids(node: *const Node) -> Vec<LayoutNodeId> {
    let n = &*node;
    let is_ordered = matches!(
        n.computed.display,
        DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID
    );
    let skip_child = |c: *mut Node| -> bool {
        if c.is_null() {
            return true;
        }
        let cn = &*c;
        if cn.generated == Some(crate::node::GeneratedKind::Marker) {
            return true;
        }
        is_ordered
            && is_text_run(cn)
            && flex_trimmed_text(cn, cn.text.as_deref().unwrap_or("")).is_empty()
    };
    if is_ordered && n.children.iter().any(|&c| (*c).computed.order != 0) {
        let mut sorted: Vec<*mut Node> =
            n.children.iter().copied().filter(|&c| !skip_child(c)).collect();
        sorted.sort_by_key(|&c| (*c).computed.order);
        sorted.into_iter().map(|c| (*c).layout_id).collect()
    } else {
        n.children
            .iter()
            .copied()
            .filter(|&c| !skip_child(c))
            .map(|c| (*c).layout_id)
            .collect()
    }
}

unsafe fn resolve_inline_percent_transform(
    node: *const Node,
    w: f32,
    h: f32,
    root_font_size: f32,
) -> Option<Transform2D> {
    let spec = &(*node).style;
    let tx_e = spec.get(StyleKey::TranslateX);
    let ty_e = spec.get(StyleKey::TranslateY);
    if !tx_e.is_some_and(|e| e.unit == crate::style_keys::UNIT_PERCENT)
        && !ty_e.is_some_and(|e| e.unit == crate::style_keys::UNIT_PERCENT)
    {
        return None;
    }
    let font_size = (*node).computed.inherited.font_size;
    let num_px = |e: Option<crate::style::StyleEntry>, basis: f32, default: f32| -> f32 {
        let Some(e) = e else { return default };
        match e.unit {
            crate::style_keys::UNIT_PERCENT => (e.value as f32) * basis / 100.0,
            crate::style_keys::UNIT_EM => (e.value as f32) * font_size,
            crate::style_keys::UNIT_REM => (e.value as f32) * root_font_size,
            _ => e.value as f32,
        }
    };
    let angle_rad = |k: StyleKey| -> f32 {
        spec.get(k).map_or(0.0, |e| {
            if e.unit == crate::style_keys::UNIT_DEG {
                (e.value as f32).to_radians()
            } else {
                e.value as f32
            }
        })
    };
    let tx = num_px(tx_e, w, 0.0);
    let ty = num_px(ty_e, h, 0.0);
    let sx = num_px(spec.get(StyleKey::ScaleX), 1.0, 1.0);
    let sy = num_px(spec.get(StyleKey::ScaleY), 1.0, 1.0);
    let rot = angle_rad(StyleKey::Rotate);
    let skx = angle_rad(StyleKey::SkewX);
    let sky = angle_rad(StyleKey::SkewY);
    Some(Transform2D::compose(tx, ty, sx, sy, rot, skx, sky))
}

pub(crate) fn json_escape(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                use std::fmt::Write;
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// A string child of an element (the signal driver's text run, `data-bake-text`), not a `<Text>`.
pub(crate) fn is_text_run(node: &Node) -> bool {
    node.kind == Tag::Text
        && (node.generated == Some(crate::node::GeneratedKind::AnonymousText)
            || node.get_attr("data-bake-text").is_some())
}

/// A pointer as the layout dump writes it: the signed 64-bit integer with its bits, so a host reads
/// it back exactly as a Java `long` (Android's tagged heap pointers, 0xb4… in the top byte, are
/// beyond `Long.MAX_VALUE` as unsigned numbers and come back from `JSONObject.optLong` as garbage).
pub fn dump_ptr(p: usize) -> i64 {
    p as u64 as i64
}

/// Whether inserting or removing `child` under `parent` can change what a `<label>` or a
/// `<legend>` names: the child is one (`deep`: or holds one), or it is inside one. React builds a
/// subtree bottom-up, so a label deep in an inserted subtree was seen when it was inserted into its
/// own parent.
unsafe fn touches_label(parent: *const Node, child: *const Node, deep: bool) -> bool {
    use crate::a11y::names_another;
    unsafe fn holds_label(n: *const Node) -> bool {
        names_another(&*n) || (*n).children.iter().any(|&c| !c.is_null() && holds_label(c))
    }
    let mut cur = parent;
    while !cur.is_null() {
        if names_another(&*cur) {
            return true;
        }
        cur = (*cur).parent;
    }
    if deep { holds_label(child) } else { names_another(&*child) }
}

/// Marks every element another can name (`a11y::named_by_another`) for a new accessible name.
unsafe fn mark_labelable_dirty(n: *mut Node) {
    if n.is_null() || (*n).removed {
        return;
    }
    if crate::a11y::named_by_another(&*n) {
        mark_dirty(n, DIRTY_A11Y);
    }
    for &c in &(*n).children {
        mark_labelable_dirty(c);
    }
}

/// Whether `n` is a `<select>` whose box is the author's (`appearance: none` or author paint):
/// the core lays it out from its option labels and the host draws its label as text.
pub fn author_select(n: &Node) -> bool {
    n.control.as_ref().is_some_and(|c| c.kind == crate::controls::ControlKind::Select && c.measured_size.is_none())
        && n.css_computed.as_ref().is_some_and(|c| !c.native_appearance)
}

/// The options of an [`author_select`]; `None` for any other node.
pub fn author_select_options(n: &Node) -> Option<crate::controls::SelectOptions> {
    if !author_select(n) {
        return None;
    }
    crate::controls::SelectOptions::parse(n.custom.as_ref()?.payload.as_deref()?)
}
