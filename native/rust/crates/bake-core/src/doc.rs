//! Document tree, atomic refcount + thread-safe release queue, CSS cascade + direct numeric
//! inline style resolution, Taffy layout with fixed-box `<Text>` skip, CustomView registry,
//! controls, overlays, sticky constraints, a11y, motion, and direct host commits.

mod animation;
mod attributes;
mod callbacks;
mod char_widths;
mod commit;
mod committing;
#[cfg(debug_assertions)]
pub use committing::is_committing;
mod refresh;
mod restyle;
mod scale_change;
mod scroll_limit;
mod scroll_start;
pub use scroll_start::StartsAtAnEnd;
mod scroll_wish;
mod computed_style;
mod dump_paints;
mod fixed_text;
mod font_cache;
mod font_metrics;
mod glass;
pub use glass::MOTION_GLASS_REFRESH;
mod host_apply;
mod host_content;
mod child_order;
mod child_positions;
mod host_lift;
mod interaction;
pub(crate) mod inline_text;
pub use inline_text::{PROBE_SLACK, PaintFragment, RunDirection, fit_piece};
mod kept_text;
mod keyboard;
pub use keyboard::{KeyboardFrame, SCROLL_FOCUS};
mod layout_dump;
mod letter_spacing;
mod media;
mod line_count;
mod layout_queries;
mod layout_pass;
mod layout_state;
pub(crate) mod line_clamp;
mod names;
mod overlays;
mod parked_views;
pub use overlays::HostOverlayEntry;
mod page_appearance;
pub use page_appearance::PageLook;
mod page_background;
mod page_flow;
mod page_hold;
mod page_style;
pub use page_style::PageExtent;
mod paint;
mod display_list;
mod pseudo;
#[cfg(test)]
mod perf;
mod presentation;
mod properties;
mod snap;
pub use snap::snap_edge;
pub use properties::FloatUpdate;
mod stylesheets;
mod switch_size;
pub use switch_size::SwitchSizeFn;
mod text;
pub(crate) mod text_breaks;
mod text_measure;
mod text_sign;
mod measurement;
mod narrow_text;
mod touch;
pub use touch::*;
mod transitions;
mod tree;
mod trim;
mod unbroken;

pub use callbacks::{
    CanvasPresenter, CharAdvancesFn, DocHooks, EllipsisWidthFn, HostCallbacks, StyledFontMetricsFn, StyledMeasureFn,
    WordAdvancesFn,
};
pub(crate) use font_cache::FontCache;
pub use font_metrics::{HostFontMetrics, half_leading_above, snap_border_width};
use layout_state::LayoutState;
use paint::{build_applied_text_meta, build_applied_visual, painted_background};
pub use text::apply_text_transform;
pub use trim::{ReleaseWake, TRIM_MOTION_FRAMES, Trim, TrimScreen};
pub use text_breaks::strip_display_trailing_hard_break;
use text::{
    apply_word_break_opportunities, balance_text_lines, expand_tabs, min_content_token_weight,
    min_content_tokens,
};

use std::ffi::c_void;
// Allow document consumers to implement the same host contract as the engine.
pub use bake_host;
use bake_host::NativeHostConfig;
use crate::host_compat::HostExtras;
use crate::host_values;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use bake_css::ComputedStyle as CssComputed;

use crate::a11y::{
    build_a11y_snapshot, compute_applied_a11y, AxNodeSnapshot, AxRole, TriState,
};
use crate::controls::{ControlKind, ControlState};
use crate::css_bridge::{extract_background_image, merge_css_and_inline, CssEngine, StyleContext, STYLE_SCOPE_ATTR};
use crate::custom_view::{
    CustomViewData, CustomViewRegistry, CustomViewTypeId, CUSTOM_TYPE_CHART,
    CUSTOM_TYPE_CONTROL,
    CUSTOM_TYPE_SVG,
};
use crate::events::{bounding_client_rect, hit_test, move_focus_next, InputState};
use crate::layout::{DeviceGrid, LayoutEngine, LayoutNodeId, MeasureWidth, TaffyLayout};
use crate::motion::{
    ActiveTransformTransition, ActiveTransition, Easing, MotionCompletion, MotionEngine, MotionProp,
};
use crate::node::{
    mark_dirty, Node, DIRTY_A11Y, DIRTY_CHILDREN, DIRTY_CONTROL, DIRTY_CUSTOM, DIRTY_HANDLERS,
    DIRTY_IMAGE, DIRTY_INHERIT, DIRTY_INITIAL, DIRTY_LAYOUT, DIRTY_RESTYLE_SUBTREE, DIRTY_STYLE, DIRTY_SUBTREE, DIRTY_TEXT,
    DIRTY_TRANSFORM, DIRTY_VISUAL,
};
use crate::overlay::{CloseAction, ModalViewport, OverlayStack};
use crate::place::PagePlace;
use crate::sticky::{
    StickyConstraint, POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC,
    POSITION_STICKY,
};
use crate::style::{
    Applied, AppliedImageSpec, AspectRatio, Dim, Frame,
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

/// Wrapper so `*mut Node` can be pushed onto the thread-safe release queue from any finalizer thread.
pub(crate) struct ReleasePtr(*mut Node);
// SAFETY: Only the document thread consumes queued pointers.
unsafe impl Send for ReleasePtr {}

#[derive(Default)]
pub(crate) struct PendingReleases {
    items: Vec<ReleasePtr>,
    closed: bool,
    /// Set by a trim, see `DocCore::begin_trim`.
    wake: Option<ReleaseWake>,
}

pub(crate) type ReleaseQueue = Arc<Mutex<PendingReleases>>;

pub type NativeDoc = Doc<bake_host::CHostVTable>;

/// The JSI context and node back-pointers address both the document and its
/// first field. Keep the core at offset zero for every host, including ZSTs.
#[repr(C)]
pub struct Doc<H: NativeHostConfig = HostCallbacks> {
    pub core: DocCore,
    pub host: H,
}

impl<H: NativeHostConfig> std::ops::Deref for Doc<H> {
    type Target = DocCore;

    fn deref(&self) -> &DocCore {
        &self.core
    }
}

impl<H: NativeHostConfig> std::ops::DerefMut for Doc<H> {
    fn deref_mut(&mut self) -> &mut DocCore {
        &mut self.core
    }
}

/// Shape one inline run into logical advances in UTF-16 order, before letter spacing. Each part of
/// the text is shaped on its own, in its direction. The first unit of a glyph that stands for several has all of its
/// advance, and the others have 0.
pub type RunAdvancesFn = fn(&[String], &str, f32, u16, bool, RunDirection<'_>, u8) -> Option<Vec<f32>>;

/// Tree state and operations shared by all native hosts.
pub struct DocCore {
    pub present_canvas: Option<CanvasPresenter>,
    hooks: DocHooks,
    pub text_cache: bake_services::TextMeasureCache,
    fonts: std::rc::Rc<std::cell::RefCell<FontCache>>,
    signs: text_sign::SignCache,
    kerning: inline_text::kerning::KerningCache,
    pub keyboard: keyboard::KeyboardSignal,
    pub layout_runs: u64,
    pub paint_records: u64,
    paint_scratch: Vec<(*mut Node, usize)>,
    /// Nodes moved since the last commit, each with the node whose view holds theirs.
    parked: Vec<(*mut Node, *mut Node)>,
    pub run_advances: Option<RunAdvancesFn>,
    /// Asked only for a word that is cut. A host with `run_advances` needs no other call for it.
    pub word_advances: Option<WordAdvancesFn>,
    pub styled_measure: Option<StyledMeasureFn>,
    pub styled_font_metrics: Option<StyledFontMetricsFn>,
    pub char_advances: Option<CharAdvancesFn>,
    pub ellipsis_width: Option<EllipsisWidthFn>,
    switch_size: switch_size::SwitchSize,
    pub layout: TaffyLayout,
    pub root: *mut Node,
    child_changes: child_positions::ChildChanges,
    glasses: glass::Glasses,
    // Generated leaves removed during cascade. The host releases them before painting.
    retired_pseudos: Vec<*mut Node>,
    pub viewport_w: f32,
    pub viewport_h: f32,
    layout_state: LayoutState,
    /// Changes of boxes with one of `SILENT_HANDLERS`, and how many of them JS has read or was told to read.
    layout_changes: u32,
    layout_reported: u32,
    /// While a `MediaQueryList` has a listener: the changes of the environment that JS was told of.
    media_watch: Option<u32>,
    scroll_moves: Vec<scroll_limit::ScrollMove>,
    /// What the host has. `NAN` before the first layout, so every document sends its own once.
    page_height: f32,
    scroll_wishes: Vec<scroll_wish::ScrollWish>,
    pub starts_at_an_end: scroll_start::StartsAtAnEnd,
    refresh_writes: Vec<refresh::RefreshWrite>,
    page_background: page_background::PageBackground,
    page_style: Option<page_style::PageStyle>,
    page_flow: page_flow::PageFlow,
    /// The boxes that the hosts hold in the window. None on nearly every page.
    page_holds: Option<crate::layout::PageHolds>,
    /// See `page_start`: the layout it is from, and the answer.
    page_start: std::cell::Cell<(u64, f64)>,
    /// A commit without a layout changed a transform, which can move the end of the page.
    transform_changed: bool,
    /// The boxes with a new transform in this commit that hold texts which no layout has measured (`kept_text.rs`).
    moved_over_texts: Vec<*mut Node>,
    /// Another number each time the page asks for its end. A node that an animation moved since has it too
    /// (`Node::animated_in`).
    transform_run: u32,
    #[cfg(test)]
    limits_asked: usize,
    /// The page looks at each of its boxes, to check the walk that stops early.
    #[cfg(debug_assertions)]
    looks_at_all: std::cell::Cell<bool>,
    /// How many boxes the page has looked at for its end.
    #[cfg(test)]
    boxes_asked: std::cell::Cell<usize>,
    /// See `set_wraps_content`.
    wraps_content: bool,
    pub dpr: f32,
    pub dark_mode: bool,
    pub locale: String,
    pub rtl: bool,
    pub font_scale: f32,
    pub root_font_size: f32,
    pub safe_insets: [f32; 4], // top, right, bottom, left
    /// A `<label>`, its text, its `for` or an id changed: the next commit names every labelable
    /// element again (a label names a control elsewhere in the tree).
    labels_dirty: bool,
    pub external_header: bool,
    pub external_tabbar: bool,
    banners: Vec<*mut Node>,
    has_visible_banner: bool,
    pub live_nodes: u32,
    /// JavaScript still held a node when it was removed. A collection can free it.
    removed_since_trim: bool,
    /// Frames that the trim has waited for a motion.
    trim_waited: u8,
    pub css: CssEngine,
    pub custom_views: CustomViewRegistry,
    pub overlays: OverlayStack,
    pub input: InputState,
    pub motion: MotionEngine,
    // Includes detached and never-mounted nodes until their last handle is released.
    nodes: std::collections::HashSet<*mut Node>,
    release_queue: ReleaseQueue,
}

impl Doc {
    pub fn new(host: HostCallbacks, root_view: *mut c_void) -> Box<Doc> {
        Self::new_with_host(host, root_view)
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub fn new_with_host(host: H, root_view: H::View) -> Box<Self> {
        let hooks = host.legacy().map(DocHooks::from).unwrap_or_default();
        let mut doc = Box::new(Self { core: DocCore::new(hooks), host });
        doc.css.host_draws_switch = !H::SYSTEM_DRAWS_SWITCH;
        doc.css.set_fine_pointer(H::HAS_FINE_POINTER);
        let owner = std::ptr::from_mut(&mut *doc).cast();
        doc.init_root(owner, H::view_to_raw(root_view));
        doc
    }
}

impl DocCore {
    fn new(hooks: DocHooks) -> Self {
        Self {
            text_cache: bake_services::TextMeasureCache::new(2048),
            fonts: Default::default(),
            signs: Default::default(),
            kerning: Default::default(),
            keyboard: Default::default(),
            layout_runs: 0,
            paint_records: 0,
            paint_scratch: Vec::new(),
            parked: Vec::new(),
            hooks,
            run_advances: None,
            word_advances: None,
            styled_measure: None,
            styled_font_metrics: None,
            char_advances: None,
            ellipsis_width: None,
            switch_size: Default::default(),
            present_canvas: None,
            layout: TaffyLayout::new(),
            root: std::ptr::null_mut(),
            child_changes: Default::default(),
            glasses: Default::default(),
            retired_pseudos: Vec::new(),
            viewport_w: 0.0,
            viewport_h: 0.0,
            layout_state: LayoutState::new(),
            layout_changes: 0,
            layout_reported: 0,
            media_watch: None,
            scroll_moves: Vec::new(),
            page_height: f32::NAN,
            scroll_wishes: Vec::new(),
            starts_at_an_end: Default::default(),
            refresh_writes: Vec::new(),
            page_background: Default::default(),
            page_style: None,
            page_flow: Default::default(),
            page_holds: None,
            page_start: Default::default(),
            transform_changed: false,
            moved_over_texts: Vec::new(),
            transform_run: 1,
            #[cfg(test)]
            limits_asked: 0,
            #[cfg(debug_assertions)]
            looks_at_all: Default::default(),
            #[cfg(test)]
            boxes_asked: Default::default(),
            wraps_content: false,
            dpr: 1.0,
            dark_mode: false,
            locale: "en".to_owned(),
            rtl: false,
            font_scale: 1.0,
            root_font_size: 16.0,
            safe_insets: [0.0; 4],
            labels_dirty: false,
            external_header: false,
            external_tabbar: false,
            banners: Vec::new(),
            has_visible_banner: false,
            live_nodes: 0,
            removed_since_trim: false,
            trim_waited: 0,
            css: CssEngine::new(),
            custom_views: CustomViewRegistry::new(),
            overlays: OverlayStack::default(),
            input: InputState::default(),
            motion: MotionEngine::default(),
            nodes: Default::default(),
            release_queue: ReleaseQueue::default(),
        }
    }

    fn init_root(&mut self, doc_ptr: *mut c_void, root_view: *mut c_void) {
        let layout_id = self.layout.create_page();
        let mut root_node = Box::new(Node::new(doc_ptr, self.release_queue.clone(), Tag::Root, true, layout_id, 1, true));
        root_node.view = root_view;
        root_node.view_attached = true;
        let root_ptr = Box::into_raw(root_node);
        self.root = root_ptr;
        self.live_nodes = 1;
    }

    /// Install document callbacks without changing native view or event dispatch.
    ///
    /// # Safety
    /// Install between commits. Keep the context alive for all callbacks, including
    /// styled font measurement and canvas presentation, until replacement or drop.
    pub unsafe fn set_hooks(&mut self, hooks: DocHooks) {
        *self.hooks_mut() = hooks;
    }

    /// Invalidate results that may depend on the hooks before editing them.
    ///
    /// # Safety
    /// The updated hooks must satisfy the same lifetime rules as [`DocCore::set_hooks`].
    pub unsafe fn hooks_mut(&mut self) -> &mut DocHooks {
        self.invalidate_font_metrics();
        for &node in &self.nodes {
            if !(*node).removed && (*node).applied.background_image.take().is_some() {
                mark_dirty(node, DIRTY_IMAGE);
            }
        }
        &mut self.hooks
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
}

/// Whether `n` is a flex container whose content is its own text (one anonymous flex item).
pub(crate) fn is_flex_text(n: &Node) -> bool {
    matches!(n.computed.display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX)
        && n.text.is_some()
        && n.children.is_empty()
        && n.control.is_none()
        && n.effective_view_kind() == VIEW_KIND_TEXT
}

/// The containing block of an absolutely or fixed positioned box (the root when none is nearer).
pub(crate) unsafe fn containing_block_of(node: *const Node, pos: u8) -> *mut Node {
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
            .intersects(bake_css::ElementState::MODAL)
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

/// 0 is no run: a node starts with it.
fn next_run(run: u32) -> u32 {
    run.wrapping_add(1).max(1)
}

/// Tells all around `node` that something in them has a transform. Once they know, this stops at the first one.
unsafe fn note_in_ancestors(node: *const Node) {
    let mut at = (*node).parent;
    while !at.is_null() && !(*at).holds_transform {
        (*at).holds_transform = true;
        at = (*at).parent;
    }
}

/// Convert Taffy's containing-block-relative frame for out-of-flow (`absolute`/`fixed`/`viewport`) boxes
/// into immediate-DOM-parent-relative coordinates so native subviews land at exact layout positions.
/// `offset`: from the containing block, in device pixels as the result. `page`: [`DocCore::page_offset_of`].
unsafe fn offset_in_parent(
    node: *const Node,
    offset: (f64, f64),
    page: (f64, f64),
    is_top_layer: bool,
    grid: DeviceGrid,
) -> (f64, f64) {
    if node.is_null()
        || (*node).is_root
        || (*node).parent.is_null()
    {
        return offset;
    }
    let pos = (*node).computed.position;
    let (mut x, mut y) = (offset.0 + page.0, offset.1 + page.1);
    if !is_top_layer && pos != POSITION_ABSOLUTE && pos != POSITION_FIXED {
        return (x, y);
    }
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
        let (cx, cy) = crate::place::offset(cur).unwrap_or_else(|| {
            let f = c.applied.frame.unwrap_or_default();
            (grid.device(f.x).into(), grid.device(f.y).into())
        });
        x -= cx;
        y -= cy;
        cur = c.parent;
    }
    (x, y)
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
        return text;
    }
    match node.computed.inherited.white_space {
        0 | 1 => text.trim_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0c')),
        4 => text.trim_matches(|c: char| matches!(c, ' ' | '\t')),
        _ => text,
    }
}

/// How many of the first children paint the page itself ([`crate::css_bridge::page_looks`]).
/// They stay the first ones: the `before` of an insert is never a box of the page, because JS never gets one.
pub(crate) unsafe fn page_boxes(node: &Node) -> usize {
    node.children.iter().take_while(|&&c| (*c).page_box().is_some()).count()
}

/// The children for the layout, and whether an `order` moves them out of document order.
unsafe fn ordered_child_lids(node: *const Node) -> (Vec<LayoutNodeId>, bool) {
    let n = &*node;
    let is_ordered = matches!(
        n.computed.display,
        DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID
    );
    // The page keeps the layout of its own boxes.
    let children = &n.children[page_boxes(n)..];
    if is_ordered && children.iter().any(|&c| (*c).computed.order != 0) {
        let mut sorted = children.to_vec();
        sorted.sort_by_key(|&c| (*c).computed.order);
        (sorted.into_iter().map(|c| (*c).layout_id).collect(), true)
    } else {
        (children.iter().map(|&c| (*c).layout_id).collect(), false)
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

/// Widen before formatting so JSON consumers reading doubles get the exact CSS coordinates.
pub(crate) fn write_json_rect(out: &mut String, frame: Frame) {
    use std::fmt::Write;
    let [x, y, w, h] = [frame.x, frame.y, frame.w, frame.h]
        .map(|v| if v.is_finite() { f64::from(v) } else { 0.0 });
    let _ = write!(out, ",\"rect\":[{x},{y},{w},{h}]");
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
    node.kind == Tag::Text && (node.generated == Some(crate::node::GeneratedKind::AnonymousText)
        || node.get_attr("data-bake-text").is_some())
}

/// A pointer as the layout dump writes it: the signed 64-bit integer with its bits, so a host reads
/// it back exactly as a Java `long` (Android's tagged heap pointers, 0xb4… in the top byte, are
/// beyond `Long.MAX_VALUE` as unsigned numbers and come back from `JSONObject.optLong` as garbage).
pub fn dump_ptr(p: usize) -> i64 {
    p as u64 as i64
}

