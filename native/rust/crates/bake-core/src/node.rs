//! Mutable Node representation for BakeNative.
//! Allocated with `Box::into_raw` so addresses never move for the node's lifetime.

use std::ffi::c_void;
use std::sync::atomic::AtomicU32;
use std::sync::Arc;

use bake_css::ElementState;

use crate::a11y::A11yProps;
use crate::controls::{ControlKind, ControlState};
use crate::custom_view::CustomViewData;
use crate::doc::ReleaseQueue;
use crate::layout::LayoutNodeId;
use crate::list_goal::Request;
use crate::style::{Applied, InheritedStyle, StyleComputed, StyleSpecified};
use crate::tags::{
    Tag, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE_FLEX, VIEW_KIND_CONTROL, VIEW_KIND_LIST,
    VIEW_KIND_SCROLL, VIEW_KIND_TEXT, VIEW_KIND_VIEW,
};

pub const DIRTY_STYLE: u16 = 1 << 0;
pub const DIRTY_INHERIT: u16 = 1 << 1;
pub const DIRTY_LAYOUT: u16 = 1 << 2;
pub const DIRTY_VISUAL: u16 = 1 << 3;
pub const DIRTY_TEXT: u16 = 1 << 4;
pub const DIRTY_CUSTOM: u16 = 1 << 5;
pub const DIRTY_HANDLERS: u16 = 1 << 6;
pub const DIRTY_CHILDREN: u16 = 1 << 7;
pub const DIRTY_SUBTREE: u16 = 1 << 8;
pub const DIRTY_TRANSFORM: u16 = 1 << 9;
pub const DIRTY_CONTROL: u16 = 1 << 10;
pub const DIRTY_IMAGE: u16 = 1 << 11;
pub const DIRTY_A11Y: u16 = 1 << 12;
/// Restyle the whole subtree: a change to this element can change the match of selectors whose
/// subject is below it (`.open .x`, `.row:has(.on) .label`).
pub const DIRTY_RESTYLE_SUBTREE: u16 = 1 << 13;

pub const DIRTY_INITIAL: u16 = DIRTY_STYLE
    | DIRTY_LAYOUT
    | DIRTY_VISUAL
    | DIRTY_TEXT
    | DIRTY_CUSTOM
    | DIRTY_HANDLERS
    | DIRTY_CHILDREN
    | DIRTY_TRANSFORM
    | DIRTY_CONTROL
    | DIRTY_IMAGE
    | DIRTY_A11Y;

/// Binding state reported by a native host recycler for a direct child slot of `<bake-list>`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ListSlotBinding {
    /// Never reported by host yet (initial/baked frame): defaults to slot index * item_height.
    Default,
    /// Explicitly unbound/offscreen by host recycler: excluded from layout dump, a11y, and hit-test.
    Unbound,
    /// Explicitly bound to `row`. When `offset` is `Some((x, y))`, that exact content-space origin
    /// is used (supporting dynamic row heights, `alignToEnd`, and `inverted`); otherwise falls back
    /// to `row * list_item_height`.
    Bound { row: u32, offset: Option<(f32, f32)> },
}

/// The attribute of a `List` that scrolls with its page.
pub(crate) const VIRTUAL_LIST_ATTR: &str = "data-bake-virtual";

/// What moves with a box that follows the keyboard.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum KeyboardCarries {
    #[default]
    Nothing,
    /// The motion is a transform: all that is in the box.
    All,
    /// The motion stands in for the layout at its end: what the box contains.
    Contained,
    /// The motion stands in for scrolling: what the scroll view around the box contains.
    Scrolled,
}

pub struct Node {
    pub doc: *mut c_void,
    pub kind: Tag,
    pub is_root: bool,
    /// The host shows this page on a screen of its own, over the root's page.
    pub(crate) on_own_screen: bool,
    /// Somebody asked for the colour of this page, or of one in it (`doc::page_background`).
    pub(crate) page_asked: std::cell::Cell<bool>,
    pub parent: *mut Node,
    pub children: Vec<*mut Node>,
    /// Expected child in a sequential FFI walk. Always check it against the live children.
    pub(crate) walk_index: std::cell::Cell<usize>,

    // Direct numeric inline styles (RN + Web fast path, always wins over CSS cascade)
    pub style: StyleSpecified,
    // CSS selector inputs (only consulted when stylesheets are loaded)
    pub id: Option<String>,
    pub classes: Vec<String>,
    /// Only [`Node::set_attr`] writes them.
    pub attributes: Vec<(String, String)>,
    /// Whether [`VIRTUAL_LIST_ATTR`] is set. Every node is asked for its reading order, so the name is not looked up there.
    pub(crate) is_virtual_list: bool,
    pub element_state: ElementState,
    /// Cached `bake-css` computed style when stylesheets are active on the document.
    pub generated: Option<GeneratedKind>,
    pub(crate) pending_pseudo_css: Option<Arc<bake_css::ComputedStyle>>,
    pub css_computed: Option<Arc<bake_css::ComputedStyle>>,
    /// Laid-out content-box `(width, height)` for `@container` queries (`container-type != normal`).
    pub container_size: Option<(f32, f32)>,

    // Final resolved computed style
    pub computed: StyleComputed,
    /// Optional compositor-bypass direct transform/opacity overrides (survive restyles).
    pub(crate) keyboard_y: f32,
    /// Set while the box follows the keyboard, also when that is closed and `keyboard_y` is 0.
    pub(crate) keyboard_carries: KeyboardCarries,
    pub direct_transform: Option<crate::style::Transform2D>,
    pub direct_transform_origin: Option<(f32, f32)>,
    pub direct_opacity: Option<f32>,

    // Content & specialized payloads
    pub text: Option<Box<str>>,
    pub(crate) pending_text_width: Option<f32>,
    /// Display-only line-balanced text computed for `text-wrap: balance | pretty` (DOM `text` stays untouched).
    pub balanced_text: Option<Box<str>>,
    pub image_src: Option<Box<str>>,
    pub image_natural_size: Option<(f32, f32)>,
    pub custom: Option<CustomViewData>,
    pub control: Option<ControlState>,
    /// The default width of a text field. Only layout fills it, and only when it needs one.
    pub(crate) default_width: std::cell::Cell<Option<crate::text_field_size::DefaultWidth>>,
    pub(crate) paragraph: Option<Box<crate::doc::inline_text::ParagraphState>>,
    /// In a content box narrower than this, a word of the text sticks out (`doc::narrow_text`). Layout sets
    /// it when it measures the text and needs to know. 0: every word fits, or nobody asked.
    pub(crate) narrow_below: std::cell::Cell<f32>,
    /// The text of a flex container is its anonymous flex item: the item's box from the content
    /// box, `[top, right, bottom, left]` ([`crate::doc::Doc`] sets it after layout). The hosts draw
    /// the text in it.
    pub text_item_insets: [f32; 4],
    /// The narrowest box in which the core breaks no line of this text, see `doc/unbroken.rs`. Infinite when unknown.
    pub(crate) unbroken_from: std::cell::Cell<f32>,
    /// The same for the lines of `balanced_text`.
    pub(crate) balanced_from: f32,
    /// Remaining lines for this run after wrapping siblings. Some(0) means exhausted.
    pub(crate) shared_line_limit: Option<u8>,
    pub a11y: A11yProps,
    pub tab_index: Option<i32>,

    // Scroll position (logical px, updated by host scroll events or programmatic scrollTo)
    /// A hash of the inputs other elements' selectors test on this one (its relational classes,
    /// id, attributes and states); None before its first style pass.
    pub relational_key: Option<u64>,
    pub scroll_x: f32,
    pub scroll_y: f32,
    /// How far the last layout let a scroll view scroll. Without one, any offset from 0 on was inside. A number is
    /// below zero when the content starts at its right or lower end: it is `scrollLeft` or `scrollTop` at the other end.
    pub(crate) scroll_limit: (f32, f32),
    /// Binding state of a virtualized `<List>` slot reported by its native host recycler.
    pub list_slot_binding: ListSlotBinding,
    /// Virtualized scroll content extent `(width, height)` reported by a `<List>` host recycler.
    pub list_content_extent: Option<(f32, f32)>,
    /// How many rows the `<List>` had at that report, and how many times higher they were than the app said.
    pub(crate) list_rows_scale: (u32, f32),

    // Events & layout
    pub handlers: u32,
    pub layout_id: LayoutNodeId,
    pub applied: Applied,
    pub paint_span: bake_host::paint::PaintSpan,
    pub paint_records: u64,
    /// Inline boxes and text in the node's own drawing. Only a paragraph has any.
    pub(crate) inline_items: u32,
    pub(crate) paint_colors: [u32; 4],
    pub(crate) paint_ring: (f32, u32),
    pub(crate) paint_order_dirty: bool,
    /// Layout and painting take the children in the order of their `order`, not in document order.
    pub(crate) layout_reordered: bool,
    /// Still in its host parent, but no longer at its place there.
    pub(crate) reordered: bool,
    /// Some child is `reordered`.
    pub(crate) children_reordered: bool,
    /// The view waits in its old host parent for its new place (`doc/parked_views.rs`).
    pub(crate) parked: bool,
    /// Parked views may be in this view.
    pub(crate) holds_parked: bool,
    pub(crate) stack_key: Option<((i32, bool), i32)>,
    /// Valid only alongside an applied matrix. Recreating a view clears that matrix.
    pub(crate) applied_transform_origin: Option<(f32, f32)>,
    pub dirty: u16,

    /// Tree link (+1 if attached) + JS handle (+1 if held by JSI NativeState).
    /// Atomic so Hermes Hades GC finalizers can decrement safely from any thread.
    pub refs: AtomicU32,
    // Finalizers enqueue without borrowing the document while the layout thread mutates it.
    pub(crate) release_queue: ReleaseQueue,
    pub attached_to_tree: bool,
    pub view: *mut c_void,
    pub view_attached: bool,
    // Some controls share a legacy view kind but need distinct native views.
    pub(crate) host_view_args: Option<(bake_host::HostNodeKind, u32)>,
    pub removed: bool,
}

impl Node {
    /// Whether a transform can move this box without a commit, moved at the moment or not. Such a box is a
    /// stacking context, as with `will-change: transform`: what it holds must hang on its view to follow it.
    /// Transforms and sticky boxes of the style are contexts by their computed values.
    pub(crate) fn transforms_without_commit(&self) -> bool {
        self.keyboard_carries == KeyboardCarries::All || self.direct_transform.is_some()
    }

    /// Compose user * translate(0, y) without replacing the animation or its pivot.
    pub(crate) fn presented_transform(&self) -> crate::style::Transform2D {
        let mut t = self.computed.transform;
        if self.keyboard_y != 0. {
            t.tx += t.c * self.keyboard_y;
            t.ty += t.d * self.keyboard_y;
        }
        t
    }

    pub(crate) fn new(
        doc: *mut c_void,
        release_queue: ReleaseQueue,
        kind: Tag,
        is_root: bool,
        layout_id: LayoutNodeId,
        initial_refs: u32,
        attached_to_tree: bool,
    ) -> Self {
        let style = StyleSpecified::default();
        let computed = StyleComputed::resolve(kind, &style, InheritedStyle::default(), 0.0, 0.0, 16.0);
        Self {
            doc,
            kind,
            is_root,
            on_own_screen: false,
            page_asked: Default::default(),
            parent: std::ptr::null_mut(),
            children: Vec::new(),
            walk_index: std::cell::Cell::new(0),
            style,
            id: None,
            classes: Vec::new(),
            attributes: Vec::new(),
            is_virtual_list: false,
            element_state: ElementState::NONE,
            generated: None,
            pending_pseudo_css: None,
            css_computed: None,
            container_size: None,
            computed,
            keyboard_y: 0.,
            keyboard_carries: KeyboardCarries::Nothing,
            direct_transform: None,
            direct_transform_origin: None,
            direct_opacity: None,
            text: None,
            pending_text_width: None,
            balanced_text: None,
            image_src: None,
            image_natural_size: None,
            custom: None,
            control: None,
            paragraph: None,
            narrow_below: Default::default(),
            text_item_insets: [0.0; 4],
            unbroken_from: std::cell::Cell::new(f32::INFINITY),
            balanced_from: f32::INFINITY,
            shared_line_limit: None,
            default_width: Default::default(),
            a11y: A11yProps::default(),
            tab_index: None,
            relational_key: None,
            scroll_x: 0.0,
            scroll_y: 0.0,
            scroll_limit: (f32::INFINITY, f32::INFINITY),
            list_slot_binding: ListSlotBinding::Default,
            list_content_extent: None,
            list_rows_scale: (0, 1.0),
            handlers: 0,
            layout_id,
            applied: Applied::default(),
            paint_span: Default::default(),
            paint_records: 0,
            inline_items: 0,
            paint_colors: [0; 4],
            paint_ring: (0., 0),
            paint_order_dirty: true,
            layout_reordered: false,
            reordered: false,
            children_reordered: false,
            parked: false,
            holds_parked: false,
            stack_key: None,
            applied_transform_origin: None,
            dirty: DIRTY_INITIAL,
            refs: AtomicU32::new(initial_refs),
            release_queue,
            attached_to_tree,
            view: std::ptr::null_mut(),
            view_attached: false,
            host_view_args: None,
            removed: false,
        }
    }

    #[inline]
    pub fn is_generated(&self) -> bool {
        self.generated.is_some()
    }

    /// Which box of the page this node paints: 0 is `html`, 1 `body`, 2 `#root`.
    #[inline]
    pub(crate) fn page_box(&self) -> Option<usize> {
        match self.generated {
            Some(GeneratedKind::Page(i)) => Some(i.into()),
            _ => None,
        }
    }

    /// Whether selectors see this node among the children of its parent: an element, and no string.
    pub(crate) fn is_sibling(&self) -> bool {
        !self.is_generated() && !crate::doc::is_text_run(self)
    }

    pub fn list_slot_row(&self) -> Option<u32> {
        match self.list_slot_binding {
            ListSlotBinding::Bound { row, .. } => Some(row),
            ListSlotBinding::Default | ListSlotBinding::Unbound => None,
        }
    }

    pub fn get_attr(&self, name: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    pub fn get_attr_exact(&self, name: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }

    pub fn set_attr(&mut self, name: &str, value: Option<&str>) -> bool {
        // SVG attributes (e.g. `viewBox`, `preserveAspectRatio`) are case-sensitive in the DOM
        // and W3C Selectors 4 §6.3.1; HTML/BakeNative elements normalize attribute names to ASCII lowercase.
        let key: std::borrow::Cow<'_, str> = if self.kind == Tag::Svg {
            std::borrow::Cow::Borrowed(name)
        } else {
            std::borrow::Cow::Owned(name.to_ascii_lowercase())
        };
        if key == VIRTUAL_LIST_ATTR {
            self.is_virtual_list = value.is_some();
        }
        if let Some(pos) = self.attributes.iter().position(|(k, _)| k == key.as_ref()) {
            match value {
                Some(v) => {
                    if self.attributes[pos].1 == v {
                        return false;
                    }
                    self.attributes[pos].1.clear();
                    self.attributes[pos].1.push_str(v);
                    true
                }
                None => {
                    self.attributes.remove(pos);
                    true
                }
            }
        } else if let Some(v) = value {
            self.attributes.push((key.into_owned(), v.to_owned()));
            true
        } else {
            false
        }
    }

    pub fn custom_type_id(&self) -> u32 {
        self.custom.as_ref().map(|c| c.type_id).unwrap_or(0)
    }

    pub(crate) fn is_custom(&self, id: u32) -> bool {
        self.kind == Tag::Custom && self.custom_type_id() == id
    }

    /// Whether a listener needs this box as a target of its own when it is drawn. A silent bit only asks for
    /// a report, and `HANDLER_BUTTON` is no listener, so a box with only those is drawn as one without a listener.
    pub fn hears_input(&self) -> bool {
        use crate::style_keys::{HANDLER_BUTTON, SILENT_HANDLERS};
        self.handlers & !(SILENT_HANDLERS | HANDLER_BUTTON) != 0
    }

    pub(crate) fn is_chrome(&self) -> bool {
        use crate::custom_view::{CUSTOM_TYPE_HEADER, CUSTOM_TYPE_TABBAR};
        self.kind == Tag::Custom && matches!(self.custom_type_id(), CUSTOM_TYPE_HEADER | CUSTOM_TYPE_TABBAR)
    }

    /// Resolved host view kind taking `<input type="...">` control kinds and CSS `overflow: auto|scroll`
    /// into account (RC-5, RC-7, RC-11).
    pub fn effective_view_kind(&self) -> u32 {
        if self.kind == Tag::Custom {
            return crate::host_values::legacy_custom_kind(self.custom_type_id());
        }
        if self.kind == Tag::TextInput && self.control.as_ref().is_some_and(|c| c.multiline) {
            return crate::tags::VIEW_KIND_TEXTAREA;
        }
        if self.kind == Tag::TextInput
            && let Some(ctrl) = &self.control
            && matches!(
                ctrl.kind,
                ControlKind::Checkbox
                    | ControlKind::Radio
                    | ControlKind::Toggle
                    | ControlKind::Slider
                    | ControlKind::Select
                    | ControlKind::Progress
                    | ControlKind::Meter
                    | ControlKind::Spinner
                    | ControlKind::Date
                    | ControlKind::Time
                    | ControlKind::DateTime
                    | ControlKind::Color
            )
        {
            return VIEW_KIND_CONTROL;
        }
        let mut base = self.kind.host_view_kind();
        if base == VIEW_KIND_TEXT && self.paragraph.as_ref().is_none_or(|p| p.plain)
            && (!self.children.is_empty()
                || (self.text.as_deref().unwrap_or("").is_empty()
                    && matches!(
                        self.computed.display,
                        DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID
                    )))
        {
            base = VIEW_KIND_VIEW;
        }
        let auto = self.computed.overflow_x == 2 || self.computed.overflow_y == 2;
        if base == VIEW_KIND_VIEW && (auto || self.is_hidden_scroller()) {
            return VIEW_KIND_SCROLL;
        }
        base
    }

    /// A view that was scrolled and has `overflow: hidden` now. Its host keeps the scroll view, which draws and hits the
    /// content at the offset, and no finger moves it (CSS Overflow 3 §3.1). A hidden view that was never scrolled is a plain one.
    pub fn holds_scroll(&self) -> bool {
        self.computed.overflow_x != 2
            && self.computed.overflow_y != 2
            && self.is_hidden_scroller()
            && self.kind.host_view_kind() != VIEW_KIND_SCROLL
            && self.effective_view_kind() == VIEW_KIND_SCROLL
    }

    /// Whether the user and the app can scroll this box.
    pub fn takes_scroll(&self) -> bool {
        matches!(self.effective_view_kind(), VIEW_KIND_SCROLL | VIEW_KIND_LIST) && !self.holds_scroll()
    }

    /// Scrolled, or held already: also when shorter content brings it back to (0, 0), it stays what it is until its
    /// `overflow` changes. Its native view is not made anew then.
    fn is_hidden_scroller(&self) -> bool {
        let held = || self.applied.handlers.is_some_and(|mask| mask & crate::style_keys::HOST_SCROLL_HELD != 0);
        self.hides_overflow() && (self.is_scrolled() || held())
    }

    /// Whether it stands somewhere else than at the start of its content.
    fn is_scrolled(&self) -> bool {
        (self.scroll_x, self.scroll_y) != self.scroll_start()
    }

    /// The offset of the start of the content.
    fn scroll_start(&self) -> (f32, f32) {
        (start_of(self.scroll_limit.0), start_of(self.scroll_limit.1))
    }

    /// `overflow` other than `visible` and `clip`, which is no scroll container (CSS Overflow 3 §3.1). `computed` has
    /// one number for `hidden` and `clip`.
    fn hides_overflow(&self) -> bool {
        use bake_css::CssOverflow::{Clip, Visible};
        (self.computed.overflow_x != 0 || self.computed.overflow_y != 0)
            && !self.css_computed.as_deref().is_some_and(|css| {
                matches!((css.overflow_x, css.overflow_y), (Clip | Visible, Clip | Visible))
            })
    }

    /// The offset that moves the content of this box now (CSSOM View §4). `scroll_x` and `scroll_y` outlive a time in
    /// which the box does not scroll, so that it stands there again after it. Until then its content is not moved.
    /// A box with `overflow: hidden` is a scroll container without a scrollbar and keeps its content moved.
    pub fn shown_scroll(&self) -> (f32, f32) {
        let kept = (self.scroll_x, self.scroll_y);
        if kept == (0.0, 0.0) || self.is_root || self.is_scroll_container() { kept } else { (0.0, 0.0) }
    }

    /// `shown_scroll` from the start of the content.
    pub(crate) fn shown_from_start(&self) -> (f32, f32) {
        if self.is_root || self.is_scroll_container() {
            let start = self.scroll_start();
            (self.scroll_x - start.0, self.scroll_y - start.1)
        } else {
            (0., 0.)
        }
    }

    /// `scrollLeft` and `scrollTop` for an offset of the host (CSSOM View §6): zero at the start of the content, and below
    /// zero from there on when that is its right or lower end. A host rounds the start to a device pixel, which is no way
    /// from it.
    pub fn scroll_from_start(&self, offset: (f32, f32), pixel: f32) -> (f32, f32) {
        let way = |offset: f32, start: f32| {
            let way = offset - start;
            if start > 0. && way.abs() <= pixel / 2. { 0. } else { way }
        };
        let start = self.scroll_start();
        (way(offset.0, start.0), way(offset.1, start.1))
    }

    /// The offset of the host for a `scrollLeft` and a `scrollTop`.
    pub(crate) fn offset_of(&self, (left, top): (f32, f32)) -> (f32, f32) {
        let start = self.scroll_start();
        (left + start.0, top + start.1)
    }

    pub(crate) fn is_scroll_container(&self) -> bool {
        matches!(self.effective_view_kind(), VIEW_KIND_SCROLL | VIEW_KIND_LIST) || self.hides_overflow() && self.is_scrolled()
    }
}

/// The offset of the start of the content for its end `limit`, see `Node::scroll_limit`.
pub(crate) fn start_of(limit: f32) -> f32 {
    (-limit).max(0.)
}

/// Mark `node` with `bits` and bubble `DIRTY_SUBTREE` up to root.
///
/// # Safety
/// A non-null node and its parent chain must be live and exclusively accessible.
pub unsafe fn mark_dirty(node: *mut Node, bits: u16) {
    if node.is_null() {
        return;
    }
    (*node).dirty |= bits;
    let mut cur = (*node).parent;
    while !cur.is_null() {
        if ((*cur).dirty & DIRTY_SUBTREE) != 0 {
            break;
        }
        (*cur).dirty |= DIRTY_SUBTREE;
        cur = (*cur).parent;
    }
}

/// Whether `node` is a direct slot child of a `<List>` that the host recycler has explicitly
/// marked unbound/offscreen. Unbound slots are skipped by layout dump, accessibility, and hit-test.
///
/// # Safety
/// `node` and its parent must be live.
pub unsafe fn is_list_slot_unbound(node: *const Node) -> bool {
    let n = &*node;
    if n.parent.is_null() {
        return false;
    }
    let list = &*n.parent;
    list.effective_view_kind() == crate::tags::VIEW_KIND_LIST
        && n.list_slot_binding == ListSlotBinding::Unbound
}

/// Whether `node` itself or any ancestor is an explicitly unbound `<List>` slot.
///
/// # Safety
/// `node` and its ancestor chain must be live.
pub unsafe fn is_in_unbound_list_slot(mut node: *const Node) -> bool {
    while !node.is_null() {
        if is_list_slot_unbound(node) {
            return true;
        }
        node = (*node).parent;
    }
    false
}

/// Parse `<bake-list data-bake-scroll-index="seq:index:animated:rows">` into `(seq, row, animated)`. `index` is `end`
/// for the end. JavaScript counted it in the rows after change `rows`. The one here counts in the rows of now.
///
/// # Safety
/// `list` must be live.
pub unsafe fn parse_list_scroll_index_attr(list: *const Node) -> Option<(u32, Request, bool)> {
    let raw = (*list).get_attr("data-bake-scroll-index")?;
    let mut parts = raw.split(':');
    let seq = parts.next()?.parse::<u32>().ok()?;
    let index = parts.next()?;
    let animated = parts.next().is_some_and(|v| v == "1" || v == "true");
    let rows = parts.next().and_then(|rows| rows.parse().ok());
    let request = if index == "end" {
        Request::End
    } else {
        let index = index.parse::<u32>().ok()?;
        Request::Row(rows.map_or(index, |rows| crate::list_place::row_now(list, index, rows)))
    };
    if seq > 0 { Some((seq, request, animated)) } else { None }
}

/// Padding and border of a virtualized `<List>` (top, right, bottom, left), as its host got them.
pub fn list_edges(list: &Node) -> ([f32; 4], [f32; 4]) {
    list.applied.list_config.map_or(([0.0; 4], [0.0; 4]), |cfg| (cfg.padding, cfg.border))
}

/// How long the content of a list is along its axis, before its host has said it: the rows of its last report as high as
/// they were there, new rows with the height that the app gave, and the padding and the border around them.
pub fn list_estimate(list: &Node) -> f32 {
    let (reported, scale) = list.list_rows_scale;
    let count = list.computed.list_item_count;
    let known = reported.min(count);
    let rows = known as f32 * scale + (count - known) as f32;
    rows * list.computed.list_item_height.max(0.0) + list_edges_along(list)
}

/// The padding and the border at both ends of the axis that the list scrolls in.
fn list_edges_along(list: &Node) -> f32 {
    let (padding, border) = list_edges(list);
    let (start, end) = if list.computed.list_horizontal { (3, 1) } else { (0, 2) };
    padding[start] + padding[end] + border[start] + border[end]
}

/// The host of `list` reported its content. The heights that it knows count in [`list_estimate`] from now on. Content that
/// is not longer than the box can be the box itself, so that says nothing about the rows.
pub(crate) fn note_list_content(list: &mut Node, (width, height): (f32, f32)) {
    list.list_content_extent = Some((width, height));
    let frame = list.applied.frame.unwrap_or_default();
    let (content, port) = if list.computed.list_horizontal { (width, frame.w) } else { (height, frame.h) };
    let count = list.computed.list_item_count;
    let said = count as f32 * list.computed.list_item_height;
    let is_known = said > 0.0 && content > port + 0.5;
    list.list_rows_scale =
        if is_known { (count, (content - list_edges_along(list)).max(0.0) / said) } else { (0, 1.0) };
}

/// Where a virtualized `<List>`'s slot sits, from the outer corner of the list at offset 0: either the exact
/// content-space origin reported by the host recycler (for dynamic heights, bottom alignment, or inverted lists),
/// or its row times the row height (down, or across a horizontal list), inside the border and the padding. The
/// hosts' recyclers place the slot views themselves, so the slot's own frame starts at 0; page coordinates (client rects,
/// accessibility frames, hit-testing, layout dump) add this. Zero for any other node.
///
/// # Safety
/// `node` and its parent must be live.
pub unsafe fn list_slot_offset(node: *const Node) -> (f32, f32) {
    let n = &*node;
    if n.parent.is_null() {
        return (0.0, 0.0);
    }
    let list = &*n.parent;
    if list.effective_view_kind() != crate::tags::VIEW_KIND_LIST {
        return (0.0, 0.0);
    }
    let row = match n.list_slot_binding {
        ListSlotBinding::Bound { offset: Some((ox, oy)), .. } => return (ox, oy),
        ListSlotBinding::Bound { row, offset: None } => row,
        ListSlotBinding::Unbound => return (0.0, 0.0),
        ListSlotBinding::Default => list
            .children
            .iter()
            .position(|&c| std::ptr::eq(c, node))
            .unwrap_or(0) as u32,
    };
    let (padding, border) = list_edges(list);
    let (left, top) = (border[3] + padding[3], border[0] + padding[0]);
    let along = row as f32 * list.computed.list_item_height;
    if list.computed.list_horizontal {
        (left + along, top)
    } else {
        (left, top + along)
    }
}

/// Layout children that have no corresponding author node.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum GeneratedKind {
    Before,
    AnonymousText,
    After,
    /// What `html` (0), `body` (1) or `#root` (2) paints. Its layout box is the one of the page.
    Page(u8),
}
