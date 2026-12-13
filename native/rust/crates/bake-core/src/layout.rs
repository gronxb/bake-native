//! Vendored Taffy 0.16.0 layout engine integration for BakeNative.
//! Uses `tree.disable_rounding()` for exact logical coordinates plus all 13 local Blink parity patches.

use bake_css::{ComputedStyle as CssComputed, CssGridLine, GridTrack, Length};
use taffy::prelude::{
    AlignContent, AlignItems, AlignSelf, AvailableSpace, BoxSizing, Dimension, Display,
    FlexDirection, FlexWrap, GridAutoFlow, GridPlacement, GridTemplateComponent, JustifyContent,
    LengthPercentage, LengthPercentageAuto, Line, MaxTrackSizingFunction, MinTrackSizingFunction,
    Position, Rect, RepetitionCount, Size, Style, TaffyAuto, TaffyMaxContent, TaffyMinContent,
    TaffyTree, TrackSizingFunction,
};
use taffy::style::{GridTemplateArea, GridTemplateAreas, GridTemplateRepetition};
use taffy::{Direction, Overflow};

use std::collections::HashMap;

use crate::doc::HostCallbacks;
use crate::node::Node;
use crate::sticky::{
    POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC, POSITION_STICKY,
};
use crate::style::{Dim, Frame, StyleComputed};
use crate::tags::{
    Tag, DISPLAY_BLOCK, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE, DISPLAY_INLINE_BLOCK,
    DISPLAY_INLINE_FLEX, DISPLAY_NONE, VIEW_KIND_TEXT,
};

pub type LayoutNodeId = taffy::NodeId;

/// How a box takes part in an inline formatting context. Taffy has no inline layout, so the two
/// cases text-only content needs are mapped onto block and flex layout:
/// - [`InlineRole::Text`]: an inline box holding only text (`<span>text</span>`, a React text
///   node, a nested RN `<Text>`). In a block container it is as wide as its text (shrink-to-fit,
///   placed by the container's `text-align`), never the container's width.
/// - [`InlineRole::Paragraph`]: a block container (or an RN `<Text>`) whose in-flow children are
///   all [`InlineRole::Text`] boxes. They share line boxes: a wrapping row, baseline-aligned,
///   placed by `text-align`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum InlineRole {
    #[default]
    None,
    Text,
    LineBreak,
    Paragraph,
}

/// Whether `node` is an inline box that holds only text (see [`InlineRole::Text`]).
///
/// # Safety
/// `node` and its parent (if any) must be live.
pub unsafe fn is_inline_text(node: *const Node) -> bool {
    let n = &*node;
    if n.removed
        || n.is_root
        || (n.text.is_none() && n.kind != Tag::Br)
        || !n.children.is_empty()
        || n.effective_view_kind() != VIEW_KIND_TEXT
        || matches!(n.computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
    {
        return false;
    }
    if n.computed.display == DISPLAY_INLINE || crate::doc::is_text_run(n) {
        return true;
    }
    // Text in a `<Text>` (a React text node, a nested `<Text>`) is inline in React Native (and
    // `display: inline` on web) unless a class gives it a display.
    !n.parent.is_null()
        && (*n.parent).kind == Tag::Text
        && !css_declares_display(n)
}

/// The first baseline of a text box from its content box's top, and its line height: in a line box of its
/// `line-height` (or the font's `normal`), the font's ascent below the floored half-leading.
/// None for anything but text, or without the host's font metrics.
///
/// # Safety
/// `node` must be live.
unsafe fn text_first_baseline(node: *mut Node, host: HostCallbacks, dpr: f32) -> Option<(f32, f32)> {
    let n = &*node;
    if n.effective_view_kind() != VIEW_KIND_TEXT || n.control.is_some() {
        return None;
    }
    let (m, line_h) = host.query_line_font(node)?;
    Some((m.baseline_in(line_h, dpr), line_h))
}

/// Whether `node` is an inline box of text in a line of its parent (a block container or a
/// paragraph of text runs, not a flex or grid parent that blockifies it) with vertical padding or
/// border. The line makes no room for them (CSS 2.2 §10.6.1, §10.8.1): Chromium's rect for the box
/// is its content area (the font's ascent + descent, not the line-height) plus them, its top
/// `floor(half-leading) - padding-top - border-top` from the line's top; the line keeps its height.
///
/// # Safety
/// `node`, its parent and its parent's children must be live.
pub unsafe fn line_inline_box(node: *const Node, host: HostCallbacks) -> bool {
    let n = &*node;
    if n.parent.is_null() || !is_inline_text(node) {
        return false;
    }
    let p = n.parent;
    let in_line = matches!((*p).computed.display, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK)
        || inline_role(p) == InlineRole::Paragraph;
    let c = &n.computed;
    let zero = |d: Dim| matches!(d, Dim::Point(v) if v == 0.0) || matches!(d, Dim::Auto);
    let border = !c.border_is_ring && (c.border_width_top > 0.0 || c.border_width_bottom > 0.0);
    // With the host's font metrics every inline box of text gets its content-area rect, as in
    // Chromium; without them only one with vertical padding or border needs it.
    let metrics = host.query_font_metrics(c.inherited.font_size, c.inherited.font_weight).is_some();
    in_line && (metrics || border || !zero(c.padding_top) || !zero(c.padding_bottom))
}

fn css_declares_display(n: &Node) -> bool {
    n.css_computed.as_ref().is_some_and(|c| c.declared.contains_key("display"))
}

/// An atomic inline leaf (such as an empty `<span class="dot">` inline-block or an inline-block
/// label) that participates in a paragraph's line boxes.
fn atomic_inline_leaf(n: &Node) -> bool {
    matches!(n.computed.display, DISPLAY_INLINE_FLEX | DISPLAY_INLINE_BLOCK)
        && n.children.is_empty()
        && n.control.is_none()
}

/// An atomic inline box exports its label's baseline, but the whole box takes
/// up space on the line, including its vertical border and padding.
pub(crate) fn atomic_inline_label(n: &Node) -> bool {
    matches!(n.computed.display, DISPLAY_INLINE_FLEX | DISPLAY_INLINE_BLOCK)
        && n.text.is_some() && n.children.is_empty()
        && n.effective_view_kind() == VIEW_KIND_TEXT && n.control.is_none()
}

/// Both the host insets and the line baseline use the label's aligned position.
pub(crate) fn flex_text_offset(c: &StyleComputed, free_x: f32, free_y: f32) -> (f32, f32) {
    let row = matches!(c.flex_direction, 0 | 2);
    let rtl = c.inherited.direction == 1;
    let (main_free, cross_free) = if row { (free_x, free_y) } else { (free_y, free_x) };
    let main = match c.justify_content {
        1 => main_free,
        2 | 4 | 5 => main_free / 2.0,
        _ => 0.0,
    };
    let cross = match c.align_items {
        2 => cross_free,
        3 => cross_free / 2.0,
        _ => 0.0,
    };
    // Whether each axis runs from its far side: a reversed direction, and right to left.
    let main_reversed = matches!(c.flex_direction, 2 | 3) != (row && rtl);
    if row {
        (if main_reversed { free_x - main } else { main }, cross)
    } else {
        (if rtl { free_x - cross } else { cross }, if main_reversed { free_y - main } else { main })
    }
}

/// An inline element (`display: inline`) whose in-flow children are all inline runs, atomic
/// inlines, or nested inline containers (e.g. `<span>nested <span>smaller</span> back</span>`).
unsafe fn is_inline_container(node: *const Node) -> bool {
    let n = &*node;
    if n.removed
        || n.is_root
        || n.computed.display != DISPLAY_INLINE
        || n.children.is_empty()
        || n.effective_view_kind() != crate::tags::VIEW_KIND_VIEW
        || matches!(n.computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
    {
        return false;
    }
    let mut in_flow = 0usize;
    for &c in &n.children {
        let cn = &*c;
        if cn.removed
            || cn.computed.display == DISPLAY_NONE
            || matches!(cn.computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
        {
            continue;
        }
        if !is_inline_text(c) && !atomic_inline_leaf(cn) && !is_inline_container(c) {
            return false;
        }
        in_flow += 1;
    }
    in_flow > 0
}

/// The [`InlineRole`] of `node`, from its own display, its parent's and its children's.
///
/// # Safety
/// `node`, its parent and its children must be live.
pub unsafe fn inline_role(node: *const Node) -> InlineRole {
    let n = &*node;
    if n.is_root || n.removed {
        return InlineRole::None;
    }
    if is_inline_text(node) {
        return if n.kind == Tag::Br {
            InlineRole::LineBreak
        } else {
            InlineRole::Text
        };
    }
    if is_inline_container(node) {
        return InlineRole::Paragraph;
    }
    let block_container = match n.computed.display {
        DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK => true,
        DISPLAY_FLEX => n.kind == Tag::Text && !css_declares_display(n),
        _ => false,
    };
    if !block_container || n.effective_view_kind() != crate::tags::VIEW_KIND_VIEW {
        return InlineRole::None;
    }
    let mut in_flow = 0usize;
    for &c in &n.children {
        let cn = &*c;
        if cn.removed
            || cn.computed.display == DISPLAY_NONE
            || matches!(cn.computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
        {
            continue;
        }
        if !is_inline_text(c) && !atomic_inline_leaf(cn) && !is_inline_container(c) {
            return InlineRole::None;
        }
        in_flow += 1;
    }
    if in_flow == 0 {
        InlineRole::None
    } else {
        InlineRole::Paragraph
    }
}

/// Width constraint passed to the text measure callback so `MinContent` measures
/// the widest unbreakable word rather than clamping to 0px on native hosts.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum MeasureWidth {
    Definite(f32),
    MinContent,
    MaxContent,
}

pub trait LayoutEngine {
    fn create(&mut self, node_ptr: *mut Node) -> LayoutNodeId;
    fn remove(&mut self, id: LayoutNodeId);
    fn set_style(
        &mut self,
        id: LayoutNodeId,
        style: &StyleComputed,
        css: Option<&CssComputed>,
        is_root: bool,
        is_top_layer: bool,
        inline: InlineRole,
        w: f32,
        h: f32,
    );
    fn set_children(&mut self, id: LayoutNodeId, children: &[LayoutNodeId]);
    fn mark_dirty(&mut self, id: LayoutNodeId);
    fn compute<F>(&mut self, root: LayoutNodeId, w: f32, h: f32, measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32);
    fn frame(&self, id: LayoutNodeId) -> Frame;
}

/// Snapshot of document state read during layout, copied in before layout runs so Taffy
/// callbacks never dereference `Node::doc` while `&mut Doc` is active.
#[derive(Clone, Copy)]
pub(crate) struct LayoutEnv {
    pub host: HostCallbacks,
    pub dpr: f32,
    pub external_header: bool,
    pub external_tabbar: bool,
}

impl Default for LayoutEnv {
    fn default() -> Self {
        Self {
            host: HostCallbacks::default(),
            dpr: 1.0,
            external_header: false,
            external_tabbar: false,
        }
    }
}

pub struct TaffyLayout {
    /// The host draws HTML pickers in its scene instead of mounting a system picker.
    pub html_pickers: bool,
    tree: TaffyTree<*mut Node>,
    env: LayoutEnv,
    /// Every `<fieldset>` (by layout id) and how it is split (see [`Fieldset`]).
    fieldsets: HashMap<LayoutNodeId, Fieldset>,
    /// A fieldset's anonymous content box -> the fieldset.
    content_boxes: HashMap<LayoutNodeId, LayoutNodeId>,
    /// Every `<legend>`'s own style: the rendered legend's applied style is derived from it.
    legends: HashMap<LayoutNodeId, Style>,
    /// Every table cell (`<td>`, `<th>`) -> its anonymous content box, which holds the cell's
    /// children (see [`cell_content_style`]); `content_boxes` maps it back.
    cells: HashMap<LayoutNodeId, LayoutNodeId>,
}

/// A `<fieldset>` laid out as Chromium does (LayoutNG's fieldset algorithm): with a rendered
/// legend (its first in-flow `<legend>` child), its border box holds two boxes in a column: the
/// legend, shrunk to fit and placed by its inline margins (its block-start margin is ignored), at
/// the top; then an anonymous content box with the fieldset's `display`, flex, grid and gap
/// properties and the other children, starting `padding-top` below the legend's margin box and
/// filling a fixed height. The fieldset keeps its size, padding, border and margins, so its box
/// sizing is unchanged. Without a rendered legend the fieldset is laid out as written.
///
/// Limit: the legend starts at the top of the border box, which is where Chromium puts it when
/// its margin box is at least as tall as the top border. A fieldset that paints a box under a
/// rendered legend (Chromium centers the legend on its top border and paints the box from the
/// legend's middle) is not supported and fails closed ([`crate::doc::Doc::unsupported_reason`]).
struct Fieldset {
    content: LayoutNodeId,
    /// The fieldset's own style and children, as the document gives them.
    style: Style,
    children: Vec<LayoutNodeId>,
    /// The rendered legend applied by the last [`TaffyLayout::prepare`].
    legend: Option<LayoutNodeId>,
    stale: bool,
}

impl Default for TaffyLayout {
    fn default() -> Self {
        Self::new()
    }
}

impl TaffyLayout {
    pub fn new() -> Self {
        let mut tree = TaffyTree::new();
        // Keep exact logical coordinates so platform hosts snap to physical pixels
        // (prevents 0.5dp hairlines from rounding out of bounds).
        tree.disable_rounding();
        Self {
            tree,
            env: LayoutEnv::default(),
            html_pickers: false,
            fieldsets: HashMap::new(),
            content_boxes: HashMap::new(),
            legends: HashMap::new(),
            cells: HashMap::new(),
        }
    }

    pub(crate) fn set_env(&mut self, env: LayoutEnv) {
        self.env = env;
    }

    fn kind(&self, id: LayoutNodeId) -> Option<Tag> {
        let ptr = *self.tree.get_node_context(id)?;
        // SAFETY: a layout node's context is its live document node (or null).
        (!ptr.is_null()).then(|| unsafe { (*ptr).kind })
    }

    /// The fieldset whose children include `id`, if any (the document's parent of `id`).
    fn fieldset_of(&self, id: LayoutNodeId) -> Option<LayoutNodeId> {
        let ptr = *self.tree.get_node_context(id)?;
        if ptr.is_null() {
            return None;
        }
        // SAFETY: a live node's parent is live or null.
        let parent = unsafe { (*ptr).parent };
        if parent.is_null() {
            return None;
        }
        let lid = unsafe { (*parent).layout_id };
        self.fieldsets.contains_key(&lid).then_some(lid)
    }

    /// Splits every fieldset whose style, children or legend changed (see [`Fieldset`]).
    fn prepare(&mut self) {
        let stale: Vec<LayoutNodeId> =
            self.fieldsets.iter().filter(|(_, f)| f.stale).map(|(&id, _)| id).collect();
        for id in stale {
            self.split_fieldset(id);
        }
    }

    fn split_fieldset(&mut self, id: LayoutNodeId) {
        let Some(f) = self.fieldsets.get_mut(&id) else { return };
        f.stale = false;
        let lays_out_children = matches!(f.style.display, Display::Flex | Display::Block | Display::Grid);
        let legends = &self.legends;
        let legend = lays_out_children
            .then(|| {
                f.children.iter().copied().find(|c| {
                    legends.get(c).is_some_and(|s| {
                        s.display != Display::None && !matches!(s.position, Position::Absolute | Position::Fixed)
                    })
                })
            })
            .flatten();
        let (content, style, old) = (f.content, f.style.clone(), f.legend);
        let children = f.children.clone();
        f.legend = legend;
        if let Some(old) = old.filter(|&o| Some(o) != legend) {
            if let Some(own) = self.legends.get(&old) {
                let _ = self.tree.set_style(old, own.clone());
            }
        }
        let _ = self.tree.set_children(content, &[]);
        let Some(legend) = legend else {
            let _ = self.tree.set_style(id, style);
            let _ = self.tree.set_children(id, &children);
            return;
        };
        let own_legend = self.legends[&legend].clone();
        let (outer, inner, legend_style) = split_styles(style, own_legend);
        let rest: Vec<LayoutNodeId> = children.into_iter().filter(|&c| c != legend).collect();
        let _ = self.tree.set_style(id, outer);
        let _ = self.tree.set_style(content, inner);
        let _ = self.tree.set_style(legend, legend_style);
        let _ = self.tree.set_children(content, &rest);
        let _ = self.tree.set_children(id, &[legend, content]);
    }

    pub fn content_height(&self, id: LayoutNodeId) -> f32 {
        self.tree
            .layout(id)
            .map(|l| l.scrollable_overflow_rect.bottom().max(0.0))
            .unwrap_or(0.0)
    }

    /// The box's `scrollWidth` / `scrollHeight` (its client size plus the reachable scroll range,
    /// CSSOM View) and the reachable scroll range itself (the largest `scrollLeft` / `scrollTop`).
    pub fn scroll_metrics(&self, id: LayoutNodeId) -> ((f32, f32), (f32, f32)) {
        self.tree
            .layout(id)
            .map(|l| {
                let cw = (l.size.width - l.border.left - l.border.right - l.scrollbar_size.width).max(0.0);
                let ch = (l.size.height - l.border.top - l.border.bottom - l.scrollbar_size.height).max(0.0);
                let (rx, ry) = (l.scroll_width(), l.scroll_height());
                ((cw + rx, ch + ry), (rx, ry))
            })
            .unwrap_or(((0.0, 0.0), (0.0, 0.0)))
    }

    /// Leftward overflow extent for a right-to-left container or document root (`direction: rtl`),
    /// in CSS px. Taffy always populates `scrollable_overflow_rect.left()` (even on `overflow: visible`
    /// roots where `is_reversed().x` is false), so callers gate this on `direction == 1`.
    pub fn rtl_left_overflow(&self, id: LayoutNodeId) -> f32 {
        self.tree
            .layout(id)
            .map(|l| (-l.scrollable_overflow_rect.left()).max(0.0))
            .unwrap_or(0.0)
    }

    pub fn scrollable_size(&self, id: LayoutNodeId) -> (f32, f32) {
        self.tree
            .layout(id)
            .map(|l| {
                let left_overflow = if l.scrollable_overflow_rect.is_reversed().x {
                    (-l.scrollable_overflow_rect.left()).max(0.0)
                } else {
                    0.0
                };
                (
                    l.scrollable_overflow_rect.right().max(l.size.width).max(0.0) + left_overflow,
                    l.scrollable_overflow_rect.bottom().max(l.size.height).max(0.0),
                )
            })
            .unwrap_or((0.0, 0.0))
    }
}

/// A fieldset with a rendered legend: (the fieldset's border box, its anonymous content box, the
/// legend) from the fieldset's and the legend's own styles (see [`Fieldset`]).
fn split_styles(fieldset: Style, legend: Style) -> (Style, Style, Style) {
    let pad_top = fieldset.padding.top;
    let content = Style {
        position: Position::Relative,
        inset: Rect::auto(),
        size: Size::auto(),
        min_size: Size::auto(),
        max_size: Size::auto(),
        aspect_ratio: None,
        margin: Rect { top: LengthPercentageAuto::from(pad_top), ..Rect::zero() },
        padding: Rect::zero(),
        border: Rect::zero(),
        overflow: taffy::Point { x: Overflow::Visible, y: Overflow::Visible },
        flex_grow: 1.0,
        flex_shrink: 1.0,
        flex_basis: Dimension::auto(),
        align_self: None,
        ..fieldset.clone()
    };
    let outer = Style {
        display: Display::Flex,
        flex_direction: FlexDirection::Column,
        flex_wrap: FlexWrap::NoWrap,
        align_items: AlignItems::STRETCH,
        align_content: AlignContent::NORMAL,
        justify_content: JustifyContent::FLEX_START,
        gap: Size::zero(),
        ..fieldset
    };
    // The legend's margin box starts at the top of the border box: above the padding and border.
    let top = negated_sum(pad_top, outer.border.top);
    let legend = Style {
        margin: Rect { top, ..legend.margin },
        align_self: Some(AlignSelf::START),
        flex_grow: 0.0,
        flex_shrink: 0.0,
        flex_basis: Dimension::auto(),
        ..legend
    };
    (outer, content, legend)
}

/// A table cell's anonymous content box (see [`crate::table`]): the cell's children laid out as
/// the cell lays them out (its display, flex, grid and inline roles, its padding), with no size,
/// margin or border of its own. The table places it inside the cell's border by `vertical-align`.
/// It takes the cell's position, so a positioned cell stays the containing block of its
/// out-of-flow children.
fn cell_content_style(cell: &Style) -> Style {
    Style {
        inset: Rect::auto(),
        size: Size::auto(),
        min_size: Size::auto(),
        max_size: Size::auto(),
        aspect_ratio: None,
        margin: Rect::zero(),
        border: Rect::zero(),
        overflow: taffy::Point { x: Overflow::Visible, y: Overflow::Visible },
        box_sizing: BoxSizing::BorderBox,
        flex_grow: 0.0,
        flex_shrink: 1.0,
        flex_basis: Dimension::auto(),
        align_self: None,
        item_is_table: false,
        bake_inline: false,
        ..cell.clone()
    }
}

/// `-(a + b)` for two lengths or percentages.
fn negated_sum(a: LengthPercentage, b: LengthPercentage) -> LengthPercentageAuto {
    let parts = |v: LengthPercentage| {
        let raw = v.into_raw();
        match raw.tag() {
            taffy::CompactLength::LENGTH_TAG => (raw.value(), 0.0),
            taffy::CompactLength::PERCENT_TAG => (0.0, raw.value()),
            _ => (0.0, 0.0),
        }
    };
    let (ap, ar) = parts(a);
    let (bp, br) = parts(b);
    let (px, ratio) = (-(ap + bp), -(ar + br));
    if ratio == 0.0 {
        LengthPercentageAuto::length(px)
    } else {
        LengthPercentageAuto::calc(taffy::length_percentage_calc(px, ratio))
    }
}

fn to_dim(d: Dim) -> Dimension {
    match d {
        Dim::Auto => Dimension::auto(),
        Dim::Point(v) => Dimension::length(v),
        Dim::Percent(v) => Dimension::percent(v / 100.0),
        Dim::Calc(px, pct) => {
            if pct == 0.0 {
                Dimension::length(px)
            } else {
                Dimension::calc(taffy::length_percentage_calc(px, pct / 100.0))
            }
        }
    }
}

fn to_lp(d: Dim) -> LengthPercentage {
    match d {
        Dim::Auto => LengthPercentage::length(0.0),
        Dim::Point(v) => LengthPercentage::length(v),
        Dim::Percent(v) => LengthPercentage::percent(v / 100.0),
        Dim::Calc(px, pct) => {
            if pct == 0.0 {
                LengthPercentage::length(px)
            } else {
                LengthPercentage::calc(taffy::length_percentage_calc(px, pct / 100.0))
            }
        }
    }
}

fn to_lpa(d: Dim) -> LengthPercentageAuto {
    match d {
        Dim::Auto => LengthPercentageAuto::auto(),
        Dim::Point(v) => LengthPercentageAuto::length(v),
        Dim::Percent(v) => LengthPercentageAuto::percent(v / 100.0),
        Dim::Calc(px, pct) => {
            if pct == 0.0 {
                LengthPercentageAuto::length(px)
            } else {
                LengthPercentageAuto::calc(taffy::length_percentage_calc(px, pct / 100.0))
            }
        }
    }
}

fn fr_track(f: f32) -> GridTemplateComponent<String> {
    GridTemplateComponent::Single(TrackSizingFunction {
        min: MinTrackSizingFunction::auto(),
        max: MaxTrackSizingFunction::fr(f),
    })
}

fn css_len_to_min_track(l: Length) -> MinTrackSizingFunction {
    match l {
        Length::Px(v) => MinTrackSizingFunction::length(v as f32),
        Length::Percent(p) => MinTrackSizingFunction::percent((p / 100.0) as f32),
        Length::Calc { px, percent } => {
            if percent == 0.0 {
                MinTrackSizingFunction::length(px as f32)
            } else {
                MinTrackSizingFunction::calc(taffy::length_percentage_calc(
                    px as f32,
                    (percent / 100.0) as f32,
                ))
            }
        }
        Length::Auto | Length::None => MinTrackSizingFunction::auto(),
    }
}

fn css_len_to_max_track(l: Length) -> MaxTrackSizingFunction {
    match l {
        Length::Px(v) => MaxTrackSizingFunction::length(v as f32),
        Length::Percent(p) => MaxTrackSizingFunction::percent((p / 100.0) as f32),
        Length::Calc { px, percent } => {
            if percent == 0.0 {
                MaxTrackSizingFunction::length(px as f32)
            } else {
                MaxTrackSizingFunction::calc(taffy::length_percentage_calc(
                    px as f32,
                    (percent / 100.0) as f32,
                ))
            }
        }
        Length::Auto | Length::None => MaxTrackSizingFunction::auto(),
    }
}

fn css_track_to_min(t: &GridTrack) -> MinTrackSizingFunction {
    match *t {
        GridTrack::Length(l) => css_len_to_min_track(l),
        GridTrack::MinContent => MinTrackSizingFunction::min_content(),
        GridTrack::MaxContent => MinTrackSizingFunction::max_content(),
        _ => MinTrackSizingFunction::auto(),
    }
}

fn css_track_to_max(t: &GridTrack) -> MaxTrackSizingFunction {
    match *t {
        GridTrack::Length(l) => css_len_to_max_track(l),
        GridTrack::Fr(f) => MaxTrackSizingFunction::fr(f as f32),
        GridTrack::MinContent => MaxTrackSizingFunction::min_content(),
        GridTrack::MaxContent => MaxTrackSizingFunction::max_content(),
        GridTrack::FitContent(l) => match l {
            Length::Px(v) => MaxTrackSizingFunction::fit_content_px(v as f32),
            Length::Percent(p) => MaxTrackSizingFunction::fit_content_percent((p / 100.0) as f32),
            Length::Calc { px, percent } => {
                if percent == 0.0 {
                    MaxTrackSizingFunction::fit_content_px(px as f32)
                } else {
                    MaxTrackSizingFunction::fit_content_calc(taffy::length_percentage_calc(
                        px as f32,
                        (percent / 100.0) as f32,
                    ))
                }
            }
            Length::Auto | Length::None => MaxTrackSizingFunction::auto(),
        },
        _ => MaxTrackSizingFunction::auto(),
    }
}

fn css_track_to_tsf(t: &GridTrack) -> Option<TrackSizingFunction> {
    match t {
        GridTrack::Length(l) => Some(TrackSizingFunction {
            min: css_len_to_min_track(*l),
            max: css_len_to_max_track(*l),
        }),
        GridTrack::Fr(f) => Some(TrackSizingFunction {
            min: MinTrackSizingFunction::auto(),
            max: MaxTrackSizingFunction::fr(*f as f32),
        }),
        GridTrack::Auto => Some(TrackSizingFunction::AUTO),
        GridTrack::MinContent => Some(TrackSizingFunction::MIN_CONTENT),
        GridTrack::MaxContent => Some(TrackSizingFunction::MAX_CONTENT),
        GridTrack::Minmax(a, b) => Some(TrackSizingFunction {
            min: css_track_to_min(a),
            max: css_track_to_max(b),
        }),
        GridTrack::FitContent(_) => Some(TrackSizingFunction {
            min: MinTrackSizingFunction::auto(),
            max: css_track_to_max(t),
        }),
        GridTrack::LineNames(_)
        | GridTrack::RepeatCount(_, _)
        | GridTrack::RepeatAutoFill(_)
        | GridTrack::RepeatAutoFit(_) => None,
    }
}

// Taffy associates names with the lines between tracks. Preserve unnamed
// positions, including the edges of repeat(), so later names keep their index.
fn grid_line_names(tracks: &[GridTrack]) -> Vec<Vec<String>> {
    let mut names = Vec::new();
    let mut line = 0;
    for track in tracks {
        match track {
            GridTrack::LineNames(set) => {
                names.resize_with(line + 1, Vec::new);
                names[line].extend_from_slice(set);
            }
            GridTrack::RepeatCount(_, inner) | GridTrack::RepeatAutoFill(inner) | GridTrack::RepeatAutoFit(inner) => {
                if inner.iter().any(|t| matches!(t, GridTrack::LineNames(_))) {
                    names.resize_with(line + 1, Vec::new);
                }
                line += 1;
            }
            _ => line += 1,
        }
    }
    if !names.is_empty() {
        names.resize_with(line + 1, Vec::new);
    }
    names
}

fn css_tracks_to_template_components(tracks: &[GridTrack]) -> Vec<GridTemplateComponent<String>> {
    let mut out = Vec::new();
    for t in tracks {
        match t {
            GridTrack::LineNames(_) => {}
            GridTrack::RepeatCount(n, inner) => {
                let count = (*n).clamp(0, u16::MAX as i64) as u16;
                let inner_tsf: Vec<TrackSizingFunction> =
                    inner.iter().filter_map(css_track_to_tsf).collect();
                if count > 0 && !inner_tsf.is_empty() {
                    out.push(GridTemplateComponent::Repeat(GridTemplateRepetition {
                        count: RepetitionCount::Count(count),
                        tracks: inner_tsf,
                        line_names: grid_line_names(inner),
                    }));
                }
            }
            GridTrack::RepeatAutoFill(inner) => {
                let inner_tsf: Vec<TrackSizingFunction> =
                    inner.iter().filter_map(css_track_to_tsf).collect();
                if !inner_tsf.is_empty() {
                    out.push(GridTemplateComponent::Repeat(GridTemplateRepetition {
                        count: RepetitionCount::AutoFill,
                        tracks: inner_tsf,
                        line_names: grid_line_names(inner),
                    }));
                }
            }
            GridTrack::RepeatAutoFit(inner) => {
                let inner_tsf: Vec<TrackSizingFunction> =
                    inner.iter().filter_map(css_track_to_tsf).collect();
                if !inner_tsf.is_empty() {
                    out.push(GridTemplateComponent::Repeat(GridTemplateRepetition {
                        count: RepetitionCount::AutoFit,
                        tracks: inner_tsf,
                        line_names: grid_line_names(inner),
                    }));
                }
            }
            other => {
                if let Some(tsf) = css_track_to_tsf(other) {
                    out.push(GridTemplateComponent::Single(tsf));
                }
            }
        }
    }
    out
}

fn css_grid_line_to_taffy(line: &CssGridLine) -> GridPlacement<String> {
    match line {
        CssGridLine::Auto => GridPlacement::Auto,
        CssGridLine::Line(n) => taffy::style_helpers::line((*n).clamp(i16::MIN as i64, i16::MAX as i64) as i16),
        CssGridLine::Span(n) => taffy::style_helpers::span((*n).clamp(1, u16::MAX as i64) as u16),
        CssGridLine::Named(name, n) => {
            GridPlacement::NamedLine(name.clone(), (*n).clamp(i16::MIN as i64, i16::MAX as i64) as i16)
        }
        CssGridLine::NamedSpan(name, n) => {
            GridPlacement::NamedSpan(name.clone(), (*n).clamp(1, u16::MAX as i64) as u16)
        }
    }
}

fn css_sizing_keyword_dim(css: Option<&CssComputed>, prop: &str) -> Option<Dimension> {
    let raw = css?.declared.get(prop)?;
    match raw.trim().to_ascii_lowercase().as_str() {
        "fit-content" | "-webkit-fit-content" => Some(Dimension::fit_content()),
        "min-content" | "-webkit-min-content" => Some(Dimension::min_content()),
        "max-content" | "-webkit-max-content" => Some(Dimension::max_content()),
        _ => None,
    }
}

fn to_taffy_style(
    s: &StyleComputed,
    css: Option<&CssComputed>,
    is_root: bool,
    is_top_layer: bool,
    inline: InlineRole,
    root_w: f32,
    root_h: f32,
) -> Style {
    let mut ts = Style::default();

    if is_root {
        ts.box_sizing = BoxSizing::BorderBox;
        ts.direction = if s.inherited.direction == 1 {
            Direction::Rtl
        } else {
            Direction::Ltr
        };
        if s.display == DISPLAY_BLOCK {
            ts.display = Display::Block;
            ts.size = Size {
                width: Dimension::length(root_w),
                height: Dimension::auto(),
            };
            ts.min_size = Size {
                width: LengthPercentageAuto::length(root_w),
                height: LengthPercentageAuto::length(root_h),
            };
        } else {
            ts.display = Display::Flex;
            ts.flex_direction = FlexDirection::Column;
            ts.size = Size {
                width: Dimension::length(root_w),
                height: Dimension::length(root_h),
            };
        }
        ts.padding = Rect {
            top: to_lp(s.padding_top),
            right: to_lp(s.padding_right),
            bottom: to_lp(s.padding_bottom),
            left: to_lp(s.padding_left),
        };
        return ts;
    }

    ts.display = match s.display {
        DISPLAY_FLEX | DISPLAY_INLINE_FLEX => Display::Flex,
        DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK => Display::Block,
        DISPLAY_GRID => Display::Grid,
        DISPLAY_NONE => Display::None,
        _ => Display::Flex,
    };

    ts.box_sizing = if s.box_sizing == 0 {
        BoxSizing::ContentBox
    } else {
        BoxSizing::BorderBox
    };

    ts.direction = if s.inherited.direction == 1 {
        Direction::Rtl
    } else {
        Direction::Ltr
    };

    let mut width_dim = if s.width == Dim::Auto {
        css_sizing_keyword_dim(css, "width").unwrap_or_else(Dimension::auto)
    } else {
        to_dim(s.width)
    };
    let mut height_dim = if s.height == Dim::Auto {
        css_sizing_keyword_dim(css, "height").unwrap_or_else(Dimension::auto)
    } else {
        to_dim(s.height)
    };

    // Out-of-flow boxes (especially top-layer `[popover]` / `<dialog>` whose UA style sets
    // `inset: 0; width: fit-content; height: fit-content; margin: auto;`) must size to their
    // intrinsic content instead of stretching to the full viewport when auto-centered via
    // opposite insets + auto margins. Do NOT force fit-content solely for `is_top_layer`,
    // so full-screen modals (`inset: 0; margin: 0; width: auto; height: auto;`) stretch cleanly.
    let is_oof = is_top_layer || matches!(s.position, POSITION_FIXED | POSITION_ABSOLUTE);
    if is_oof {
        let both_v_insets = s.top != Dim::Auto && s.bottom != Dim::Auto;
        let auto_v_margins = s.margin_top == Dim::Auto && s.margin_bottom == Dim::Auto;
        if s.height == Dim::Auto && both_v_insets && auto_v_margins {
            height_dim = Dimension::fit_content();
        }
        let both_h_insets = s.left != Dim::Auto && s.right != Dim::Auto;
        let auto_h_margins = s.margin_left == Dim::Auto && s.margin_right == Dim::Auto;
        if s.width == Dim::Auto && both_h_insets && auto_h_margins {
            width_dim = Dimension::fit_content();
        }
    }

    ts.size = Size {
        width: width_dim,
        height: height_dim,
    };
    ts.min_size = Size {
        width: to_lpa(s.min_width),
        height: to_lpa(s.min_height),
    };
    ts.max_size = Size {
        width: to_lpa(s.max_width),
        height: to_lpa(s.max_height),
    };
    ts.aspect_ratio = s.aspect_ratio;

    // RN/CSS `flex` shorthand: flex: N (N > 0) -> grow=N, shrink=1, basis=0 unless overridden
    if let Some(f) = s.flex {
        if f > 0.0 {
            ts.flex_grow = s.flex_grow.unwrap_or(f);
            ts.flex_shrink = s.flex_shrink.unwrap_or(1.0);
            ts.flex_basis = match s.flex_basis {
                Dim::Auto => Dimension::length(0.0),
                other => to_dim(other),
            };
        } else {
            ts.flex_grow = s.flex_grow.unwrap_or(0.0);
            ts.flex_shrink = s.flex_shrink.unwrap_or(if f < 0.0 { -f } else { 0.0 });
            ts.flex_basis = to_dim(s.flex_basis);
        }
    } else {
        ts.flex_grow = s.flex_grow.unwrap_or(0.0);
        ts.flex_shrink = s.flex_shrink.unwrap_or(1.0);
        ts.flex_basis = to_dim(s.flex_basis);
    }

    ts.flex_direction = match s.flex_direction {
        0 => FlexDirection::Row,
        1 => FlexDirection::Column,
        2 => FlexDirection::RowReverse,
        3 => FlexDirection::ColumnReverse,
        _ => FlexDirection::Column,
    };

    ts.flex_wrap = match s.flex_wrap {
        0 => FlexWrap::NoWrap,
        1 => FlexWrap::Wrap,
        2 => FlexWrap::WrapReverse,
        _ => FlexWrap::NoWrap,
    };

    ts.align_items = match s.align_items {
        0 => AlignItems::STRETCH,
        1 => AlignItems::FLEX_START,
        2 => AlignItems::FLEX_END,
        3 => AlignItems::CENTER,
        4 => AlignItems::BASELINE,
        6 => AlignItems::LAST_BASELINE,
        _ => AlignItems::STRETCH,
    };

    ts.align_self = match s.align_self {
        0 => None,
        1 => Some(AlignSelf::STRETCH),
        2 => Some(AlignSelf::FLEX_START),
        3 => Some(AlignSelf::FLEX_END),
        4 => Some(AlignSelf::CENTER),
        5 => Some(AlignSelf::BASELINE),
        7 => Some(AlignSelf::LAST_BASELINE),
        _ => None,
    };

    ts.align_content = match s.align_content {
        0 => AlignContent::NORMAL,
        1 => AlignContent::FLEX_START,
        2 => AlignContent::FLEX_END,
        3 => AlignContent::CENTER,
        4 => AlignContent::SPACE_BETWEEN,
        5 => AlignContent::SPACE_AROUND,
        6 => AlignContent::SPACE_EVENLY,
        7 => AlignContent::STRETCH,
        _ => AlignContent::NORMAL,
    };

    ts.justify_content = if s.display == DISPLAY_GRID
        && css.is_some_and(|c| {
            matches!(
                c.justify_content,
                bake_css::CssAlign::Normal | bake_css::CssAlign::Auto | bake_css::CssAlign::Stretch
            )
        })
    {
        JustifyContent::NORMAL
    } else {
        match s.justify_content {
            0 => JustifyContent::FLEX_START,
            1 => JustifyContent::FLEX_END,
            2 => JustifyContent::CENTER,
            3 => JustifyContent::SPACE_BETWEEN,
            4 => JustifyContent::SPACE_AROUND,
            5 => JustifyContent::SPACE_EVENLY,
            _ => JustifyContent::FLEX_START,
        }
    };

    let row_gap = s.row_gap.or(s.gap).unwrap_or(0.0);
    let col_gap = s.column_gap.or(s.gap).unwrap_or(0.0);
    ts.gap = Size {
        width: LengthPercentage::length(col_gap),
        height: LengthPercentage::length(row_gap),
    };

    ts.padding = Rect {
        top: to_lp(s.padding_top),
        right: to_lp(s.padding_right),
        bottom: to_lp(s.padding_bottom),
        left: to_lp(s.padding_left),
    };

    ts.margin = Rect {
        top: to_lpa(s.margin_top),
        right: to_lpa(s.margin_right),
        bottom: to_lpa(s.margin_bottom),
        left: to_lpa(s.margin_left),
    };

    ts.border = if s.border_is_ring {
        Rect::zero()
    } else {
        Rect {
            top: LengthPercentage::length(s.border_width_top),
            right: LengthPercentage::length(s.border_width_right),
            bottom: LengthPercentage::length(s.border_width_bottom),
            left: LengthPercentage::length(s.border_width_left),
        }
    };

    ts.position = if is_top_layer {
        Position::Viewport
    } else {
        match s.position {
            POSITION_STATIC => Position::Static,
            POSITION_RELATIVE => Position::Relative,
            POSITION_ABSOLUTE => Position::Absolute,
            POSITION_FIXED => Position::Fixed,
            POSITION_STICKY => Position::Sticky,
            _ => Position::Relative,
        }
    };

    // Blink stores fixed CSS offsets in 1/64px layout units before adding the
    // containing block's origin. Percentages still need the containing size.
    let inset = |d| match d {
        Dim::Point(px) => LengthPercentageAuto::length((px * 64.0).trunc() / 64.0),
        _ => to_lpa(d),
    };
    ts.inset = Rect {
        top: inset(s.top),
        right: inset(s.right),
        bottom: inset(s.bottom),
        left: inset(s.left),
    };

    let map_ov = |v: u8| match v {
        1 => Overflow::Hidden,
        2 => Overflow::Scroll,
        _ => Overflow::Visible,
    };
    ts.overflow = taffy::Point {
        x: map_ov(s.overflow_x),
        y: map_ov(s.overflow_y),
    };

    // Transform/filter out-of-flow containing block (vendor/taffy patch 11)
    if s.establishes_fixed_cb() {
        ts.contains_out_of_flow = true;
    }

    if s.display == DISPLAY_GRID {
        let css_cols = css
            .map(|c| css_tracks_to_template_components(&c.grid.grid_template_columns))
            .unwrap_or_default();
        if !css_cols.is_empty() {
            ts.grid_template_columns = css_cols;
        } else if s.grid_columns > 0 {
            ts.grid_template_columns = (0..s.grid_columns).map(|_| fr_track(1.0)).collect();
        }
        let css_rows = css
            .map(|c| css_tracks_to_template_components(&c.grid.grid_template_rows))
            .unwrap_or_default();
        if !css_rows.is_empty() {
            ts.grid_template_rows = css_rows;
        } else if s.grid_rows > 0 {
            ts.grid_template_rows = (0..s.grid_rows).map(|_| fr_track(1.0)).collect();
        }
        if let Some(c) = css {
            ts.grid_template_column_names = grid_line_names(&c.grid.grid_template_columns);
            ts.grid_template_row_names = grid_line_names(&c.grid.grid_template_rows);
            ts.grid_template_areas = c.grid.grid_template_areas.as_ref().map(|template| GridTemplateAreas {
                row_count: template.rows,
                column_count: template.columns,
                areas: template.areas.iter().map(|area| GridTemplateArea {
                    name: area.name.clone(),
                    row_start: area.row_start,
                    row_end: area.row_end,
                    column_start: area.column_start,
                    column_end: area.column_end,
                }).collect(),
            });
            if !c.grid.grid_auto_columns.is_empty() {
                ts.grid_auto_columns = c
                    .grid
                    .grid_auto_columns
                    .iter()
                    .filter_map(css_track_to_tsf)
                    .collect();
            }
            if !c.grid.grid_auto_rows.is_empty() {
                ts.grid_auto_rows = c
                    .grid
                    .grid_auto_rows
                    .iter()
                    .filter_map(css_track_to_tsf)
                    .collect();
            }
        }
        ts.grid_auto_flow = match s.grid_auto_flow {
            1 => GridAutoFlow::Column,
            2 => GridAutoFlow::RowDense,
            3 => GridAutoFlow::ColumnDense,
            _ => GridAutoFlow::Row,
        };
    }

    if s.grid_col_start != 0 || s.grid_col_end != 0 {
        ts.grid_column = Line {
            start: if s.grid_col_start != 0 {
                taffy::style_helpers::line(s.grid_col_start)
            } else {
                GridPlacement::Auto
            },
            end: if s.grid_col_end != 0 {
                taffy::style_helpers::line(s.grid_col_end)
            } else {
                GridPlacement::Auto
            },
        };
    } else if let Some(c) = css {
        if c.grid.grid_column.start != CssGridLine::Auto || c.grid.grid_column.end != CssGridLine::Auto {
            ts.grid_column = Line {
                start: css_grid_line_to_taffy(&c.grid.grid_column.start),
                end: css_grid_line_to_taffy(&c.grid.grid_column.end),
            };
        }
    }
    if s.grid_row_start != 0 || s.grid_row_end != 0 {
        ts.grid_row = Line {
            start: if s.grid_row_start != 0 {
                taffy::style_helpers::line(s.grid_row_start)
            } else {
                GridPlacement::Auto
            },
            end: if s.grid_row_end != 0 {
                taffy::style_helpers::line(s.grid_row_end)
            } else {
                GridPlacement::Auto
            },
        };
    } else if let Some(c) = css {
        if c.grid.grid_row.start != CssGridLine::Auto || c.grid.grid_row.end != CssGridLine::Auto {
            ts.grid_row = Line {
                start: css_grid_line_to_taffy(&c.grid.grid_row.start),
                end: css_grid_line_to_taffy(&c.grid.grid_row.end),
            };
        }
    }

    apply_inline_role(&mut ts, s, inline);
    ts
}

/// Maps an [`InlineRole`] onto the Taffy style built from the box's own CSS.
fn apply_inline_role(ts: &mut Style, s: &StyleComputed, inline: InlineRole) {
    let rtl = s.inherited.direction == 1;
    match inline {
        InlineRole::None => {}
        // In a block container: shrink-to-fit, placed by `text-align` (a `justify-self` other
        // than normal/stretch makes Taffy's block layout size it fit-content). A flex or grid
        // parent ignores it: there the box is blockified, as in CSS.
        InlineRole::Text => {
            if ts.justify_self.is_none() {
                ts.justify_self = Some(match (s.inherited.text_align, rtl) {
                    (1, _) => AlignSelf::CENTER,
                    (2, false) | (0, true) => AlignSelf::END,
                    _ => AlignSelf::START,
                });
            }
            if s.text_overflow == 1 && s.inherited.white_space == 1 {
                ts.max_size.width = LengthPercentageAuto::percent(1.0);
                ts.min_size.width = LengthPercentageAuto::length(0.0);
                ts.flex_shrink = 1.0;
            }
        }
        InlineRole::LineBreak => {
            ts.flex_break_after = true;
        }
        // One line box per row of text runs: they wrap as whole runs (a run longer than the line
        // wraps inside its own box), sit on a shared baseline and are placed by `text-align`.
        InlineRole::Paragraph => {
            ts.display = Display::Flex;
            ts.flex_direction = FlexDirection::Row;
            ts.flex_wrap = FlexWrap::Wrap;
            ts.align_items = AlignItems::BASELINE;
            ts.align_content = AlignContent::FLEX_START;
            ts.justify_content = match s.inherited.text_align {
                1 => JustifyContent::CENTER,
                2 => JustifyContent::FLEX_END,
                _ => JustifyContent::FLEX_START,
            };
            ts.gap = Size { width: LengthPercentage::length(0.0), height: LengthPercentage::length(0.0) };
        }
    }
}

impl LayoutEngine for TaffyLayout {
    fn create(&mut self, node_ptr: *mut Node) -> LayoutNodeId {
        let id = self
            .tree
            .new_leaf_with_context(Style::default(), node_ptr)
            .expect("taffy new_leaf_with_context failed");
        // SAFETY: the document passes its live node.
        if !node_ptr.is_null() && unsafe { (*node_ptr).kind } == Tag::Fieldset {
            let content = self
                .tree
                .new_leaf_with_context(Style::default(), std::ptr::null_mut())
                .expect("taffy new_leaf for a fieldset's content box failed");
            self.content_boxes.insert(content, id);
            let f = Fieldset { content, style: Style::default(), children: Vec::new(), legend: None, stale: true };
            self.fieldsets.insert(id, f);
        }
        // SAFETY: as above.
        if !node_ptr.is_null() && matches!(unsafe { (*node_ptr).kind }, Tag::Td | Tag::Th) {
            let content = self
                .tree
                .new_leaf_with_context(Style::default(), std::ptr::null_mut())
                .expect("taffy new_leaf for a table cell's content box failed");
            self.content_boxes.insert(content, id);
            self.cells.insert(id, content);
            let _ = self.tree.set_children(id, &[content]);
        }
        id
    }

    fn remove(&mut self, id: LayoutNodeId) {
        if let Some(parent) = self.fieldset_of(id) {
            let f = self.fieldsets.get_mut(&parent).expect("fieldset_of");
            f.children.retain(|&c| c != id);
            f.stale = true;
        }
        if let Some(f) = self.fieldsets.remove(&id) {
            self.content_boxes.remove(&f.content);
            let _ = self.tree.remove(f.content);
        }
        self.legends.remove(&id);
        if let Some(content) = self.cells.remove(&id) {
            self.content_boxes.remove(&content);
            let _ = self.tree.remove(content);
        }
        let _ = self.tree.remove(id);
    }

    fn set_style(
        &mut self,
        id: LayoutNodeId,
        style: &StyleComputed,
        css: Option<&CssComputed>,
        is_root: bool,
        is_top_layer: bool,
        inline: InlineRole,
        w: f32,
        h: f32,
    ) {
        let mut ts = to_taffy_style(style, css, is_root, is_top_layer, inline, w, h);
        // CSS `vertical-align: top | bottom` on children of an inline paragraph maps directly to
        // line-box cross-start / cross-end alignment. Check the parent's block container display
        // rather than `inline_role(p)` because `restyle_and_sync_layout` styles children in order
        // before later siblings have resolved their display; Taffy's `Display::Block` ignores
        // `align_self` if the parent does not become `InlineRole::Paragraph`, while real CSS
        // flex/grid containers are excluded.
        if ts.align_self.is_none() {
            if let (Some(c), Some(&node_ptr)) = (css, self.tree.get_node_context(id)) {
                if !node_ptr.is_null() {
                    // SAFETY: node_ptr and its parent are live while syncing styles.
                    let in_block_parent = unsafe {
                        let p = (*node_ptr).parent;
                        !p.is_null()
                            && !(*p).is_root
                            && (matches!((*p).computed.display, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK)
                                || ((*p).kind == Tag::Text
                                    && (*p).computed.display == DISPLAY_FLEX
                                    && !css_declares_display(&*p)))
                    };
                    if in_block_parent {
                        match c.vertical_align {
                            bake_css::CssVerticalAlign::Top => ts.align_self = Some(AlignSelf::FLEX_START),
                            bake_css::CssVerticalAlign::Bottom => ts.align_self = Some(AlignSelf::FLEX_END),
                            _ => {}
                        }
                    }
                }
            }
        }
        if let Some(&content) = self.cells.get(&id) {
            let _ = self.tree.set_style(content, cell_content_style(&ts));
        }
        // A table resolves its own width (a block parent does not stretch it) and is laid out by
        // the table algorithm through the inline hook.
        if self.kind(id) == Some(Tag::Table) {
            ts.item_is_table = true;
            ts.bake_inline = true;
        }
        // The table hook places its row groups, rows and cells without caching them: dirtying
        // passes through them to the table (vendored taffy patch 15).
        if matches!(self.kind(id), Some(Tag::Thead | Tag::Tbody | Tag::Tfoot | Tag::Tr | Tag::Td | Tag::Th)) {
            ts.bake_hook_part = true;
        }
        if let Some(f) = self.fieldsets.get_mut(&id) {
            f.style = ts;
            f.stale = true;
            return;
        }
        if self.kind(id) == Some(Tag::Legend) {
            self.legends.insert(id, ts.clone());
            if let Some(parent) = self.fieldset_of(id) {
                self.fieldsets.get_mut(&parent).expect("fieldset_of").stale = true;
            }
        }
        let _ = self.tree.set_style(id, ts);
    }

    fn set_children(&mut self, id: LayoutNodeId, children: &[LayoutNodeId]) {
        if let Some(f) = self.fieldsets.get_mut(&id) {
            f.children = children.to_vec();
            f.stale = true;
            return;
        }
        if let Some(&content) = self.cells.get(&id) {
            let _ = self.tree.set_children(content, children);
            return;
        }
        let _ = self.tree.set_children(id, children);
    }

    fn mark_dirty(&mut self, id: LayoutNodeId) {
        let _ = self.tree.mark_dirty(id);
    }

    fn compute<F>(&mut self, root: LayoutNodeId, w: f32, h: f32, measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        let avail = Size {
            width: AvailableSpace::Definite(w),
            height: AvailableSpace::Definite(h),
        };
        self.prepare();
        self.compute_in(root, avail, measure);
    }

    /// The box's frame in its document parent's border box (a fieldset's children sit in its
    /// anonymous content box).
    fn frame(&self, id: LayoutNodeId) -> Frame {
        match self.tree.layout(id) {
            Ok(l) => {
                let (dx, dy) = self
                    .tree
                    .parent(id)
                    .filter(|p| self.content_boxes.contains_key(p))
                    .and_then(|p| self.tree.layout(p).ok())
                    .map_or((0.0, 0.0), |c| (c.location.x, c.location.y));
                Frame {
                    x: l.location.x + dx,
                    y: l.location.y + dy,
                    w: l.size.width,
                    h: l.size.height,
                }
            }
            Err(_) => Frame::default(),
        }
    }
}

impl TaffyLayout {
    fn compute_in<F>(&mut self, root: LayoutNodeId, avail: Size<AvailableSpace>, mut measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        let env = self.env;
        let _ = self.tree.compute_layout_with_measure_and_inline(
            root,
            avail,
            |inputs, _node_id, node_ctx, style| {
                let text_ptr = node_ctx.as_ref().map_or(std::ptr::null_mut(), |p| **p);
                let parent_w = inputs.parent_size.width;
                let mut out = taffy::compute_leaf_layout(
                    inputs,
                    style,
                    taffy::resolve_length_percentage_calc,
                    |known_dims, avail_space| {
                        let Some(node_ptr_ref) = node_ctx else {
                            return Size::ZERO;
                        };
                        let node_ptr = *node_ptr_ref;
                        if node_ptr.is_null() {
                            return Size::ZERO;
                        }
                        // SAFETY: node_ptr is alive for the duration of compute() on the main thread.
                        let node = unsafe { &*node_ptr };

                        if let (Some(kw), Some(kh)) = (known_dims.width, known_dims.height) {
                            return Size { width: kw, height: kh };
                        }

                        if node.kind == crate::tags::Tag::NativeHeader {
                            let ext = env.external_header;
                            let payload = node
                                .custom
                                .as_ref()
                                .and_then(|c| c.payload.as_deref())
                                .unwrap_or("");
                            let hidden = payload.contains("\"hidden\":true");
                            let transparent = payload.contains("\"transparent\":true");
                            let large = payload.contains("\"largeTitle\":true");
                            let h = if hidden || transparent || ext {
                                0.0
                            } else if large {
                                56.0
                            } else {
                                44.0
                            };
                            let avail_w = match avail_space.width {
                                AvailableSpace::Definite(v) => v,
                                _ => 0.0,
                            };
                            return Size {
                                width: known_dims.width.unwrap_or(avail_w),
                                height: known_dims.height.unwrap_or(h),
                            };
                        }

                        if node.kind == crate::tags::Tag::NativeTabBar {
                            let ext = env.external_tabbar;
                            let payload = node
                                .custom
                                .as_ref()
                                .and_then(|c| c.payload.as_deref())
                                .unwrap_or("");
                            let hidden = payload.contains("\"hidden\":true");
                            let h = if hidden || ext { 0.0 } else { 50.0 };
                            let avail_w = match avail_space.width {
                                AvailableSpace::Definite(v) => v,
                                _ => 0.0,
                            };
                            return Size {
                                width: known_dims.width.unwrap_or(avail_w),
                                height: known_dims.height.unwrap_or(h),
                            };
                        }

                        use crate::controls::ControlKind;
                        let picker = self.html_pickers && node.control.as_ref().is_some_and(|c| {
                            c.measured_size.is_none()
                                && matches!(c.kind, ControlKind::Select | ControlKind::Date | ControlKind::Time | ControlKind::DateTime)
                        });
                        if picker || crate::doc::author_select_options(node).is_some() {
                            let (w, h) = measure(node_ptr, MeasureWidth::MaxContent);
                            return Size {
                                width: known_dims.width.unwrap_or(w),
                                height: known_dims.height.unwrap_or(h),
                            };
                        }
                        if let Some(ctrl) = node.control.as_ref() {
                            let textarea = ctrl.kind == crate::controls::ControlKind::TextArea;
                            if (ctrl.kind == crate::controls::ControlKind::TextInput
                                || (textarea && !node.computed.field_sizing_content))
                                && ctrl.measured_size.is_none()
                            {
                                if node.computed.field_sizing_content {
                                    let (w, h) = measure(node_ptr, MeasureWidth::MaxContent);
                                    return Size {
                                        width: known_dims.width.unwrap_or(w),
                                        height: known_dims.height.unwrap_or(h),
                                    };
                                }
                                let lh = if node.computed.inherited.line_height > 0.0 {
                                    node.computed.inherited.line_height
                                } else {
                                    measure(node_ptr, MeasureWidth::MaxContent).1
                                };
                                if textarea {
                                    let rows = crate::controls::textarea_rows(node.get_attr("rows"));
                                    return Size {
                                        width: known_dims.width.unwrap_or(220.0),
                                        height: known_dims.height.unwrap_or(lh * rows as f32),
                                    };
                                }
                                return Size {
                                    width: known_dims.width.unwrap_or(180.0),
                                    height: known_dims.height.unwrap_or(lh),
                                };
                            }
                            if ctrl.kind == crate::controls::ControlKind::TextArea
                                && node.computed.field_sizing_content
                            {
                                let width_mode = match avail_space.width {
                                    AvailableSpace::Definite(w) => MeasureWidth::Definite(w.max(0.0)),
                                    AvailableSpace::MinContent => MeasureWidth::MinContent,
                                    AvailableSpace::MaxContent => MeasureWidth::MaxContent,
                                };
                                let (w, h) = measure(node_ptr, width_mode);
                                return Size {
                                    width: known_dims.width.unwrap_or(w),
                                    height: known_dims.height.unwrap_or(h),
                                };
                            }
                            if let Some((iw, ih)) = ctrl.intrinsic_size(node.computed.inherited.font_size) {
                                return Size {
                                    width: known_dims.width.unwrap_or(iw),
                                    height: known_dims.height.unwrap_or(ih),
                                };
                            }
                        }

                        if let Some((iw, ih)) = node
                            .image_natural_size
                            .or_else(|| node.custom.as_ref().and_then(|c| c.intrinsic_size))
                        {
                            let ratio = style.aspect_ratio.filter(|r| *r > 0.0);
                            let is_replaced_media = node.image_natural_size.is_some()
                                || matches!(
                                    node.kind,
                                    crate::tags::Tag::Img
                                        | crate::tags::Tag::Image
                                        | crate::tags::Tag::Svg
                                        | crate::tags::Tag::Video
                                );
                            let (w, h) = match (known_dims.width, known_dims.height) {
                                (Some(kw), Some(kh)) => (kw, kh),
                                (Some(kw), None) => {
                                    if let Some(r) = ratio {
                                        (kw, kw / r)
                                    } else if is_replaced_media && iw > 0.0 && ih > 0.0 {
                                        (kw, kw * (ih / iw))
                                    } else {
                                        (kw, ih)
                                    }
                                }
                                (None, Some(kh)) => {
                                    if let Some(r) = ratio {
                                        (kh * r, kh)
                                    } else if is_replaced_media && iw > 0.0 && ih > 0.0 {
                                        (kh * (iw / ih), kh)
                                    } else {
                                        (iw, kh)
                                    }
                                }
                                (None, None) => {
                                    let max_w = match (style.max_size.width.into_raw().tag(), avail_space.width) {
                                        (taffy::CompactLength::LENGTH_TAG, _) => {
                                            Some(style.max_size.width.into_raw().value())
                                        }
                                        (taffy::CompactLength::PERCENT_TAG, AvailableSpace::Definite(aw)) => {
                                            Some(aw * style.max_size.width.into_raw().value())
                                        }
                                        _ => None,
                                    };
                                    if let Some(mw) = max_w {
                                        if mw > 0.0 && iw > mw && iw > 0.0 && ih > 0.0 {
                                            if is_replaced_media || ratio.is_some() {
                                                let r = ratio.unwrap_or(iw / ih);
                                                (mw, mw / r)
                                            } else {
                                                (mw, ih)
                                            }
                                        } else {
                                            (iw, ih)
                                        }
                                    } else {
                                        (iw, ih)
                                    }
                                }
                            };
                            return Size { width: w, height: h };
                        }

                        if node.kind == crate::tags::Tag::Video {
                            return Size {
                                width: known_dims.width.unwrap_or(300.0),
                                height: known_dims.height.unwrap_or(150.0),
                            };
                        }

                        if node.effective_view_kind() != crate::tags::VIEW_KIND_TEXT {
                            return Size::ZERO;
                        }

                        // Block/flex/button text leaves wrap inside their content box
                        // (`avail_space.width`, which already subtracts horizontal padding
                        // and border). Inline `line_box` spans only apply start/end borders
                        // at the first/last fragment, not to every wrapped line.
                        let width_mode = if node.line_box {
                            if let Some(kw) = known_dims.width {
                                MeasureWidth::Definite(kw)
                            } else {
                                match avail_space.width {
                                    AvailableSpace::Definite(v) => MeasureWidth::Definite(v.max(0.0)),
                                    AvailableSpace::MinContent => MeasureWidth::MinContent,
                                    AvailableSpace::MaxContent => MeasureWidth::MaxContent,
                                }
                            }
                        } else {
                            match avail_space.width {
                                AvailableSpace::Definite(v) => MeasureWidth::Definite(v.max(0.0)),
                                AvailableSpace::MinContent => MeasureWidth::MinContent,
                                AvailableSpace::MaxContent => MeasureWidth::MaxContent,
                            }
                        };
                        let (mw, mh) = measure(node_ptr, width_mode);
                        Size {
                            width: if node.line_box { known_dims.width.unwrap_or(mw) } else { mw },
                            height: known_dims.height.unwrap_or(mh),
                        }
                    },
                );
                // Text sits on its first line's baseline (with the host's font metrics): a flex or
                // paragraph row aligns its text runs by it, not by their bottom edges.
                if !text_ptr.is_null() {
                    // SAFETY: the node is alive for the duration of compute() on the main thread.
                    let node_ref = unsafe { &*text_ptr };
                    let has_text = node_ref.text.as_deref().is_some_and(|s| !s.is_empty());
                    let is_empty_atomic = !has_text
                        && matches!(node_ref.computed.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
                        && node_ref.children.is_empty();
                    let mut own_line_h = node_ref.computed.inherited.line_height;
                    if is_empty_atomic {
                        // CSS 2.2 §10.8.1: an inline-block with no in-flow line boxes uses its
                        // bottom margin edge as its baseline.
                        out.baselines.first = Some(out.size.height);
                        out.baselines.last = Some(out.size.height);
                    } else if let Some((b, line_h)) = unsafe { text_first_baseline(text_ptr, env.host, env.dpr) } {
                        own_line_h = line_h;
                        let lp = |v: LengthPercentage| {
                            let raw = v.into_raw();
                            match raw.tag() {
                                taffy::CompactLength::LENGTH_TAG => raw.value(),
                                taffy::CompactLength::PERCENT_TAG => parent_w.map_or(0.0, |w| w * raw.value()),
                                _ => 0.0,
                            }
                        };
                        let top = lp(style.padding.top) + lp(style.border.top);
                        let bottom = lp(style.padding.bottom) + lp(style.border.bottom);
                        let lines = ((out.size.height - top - bottom) / line_h).round().max(1.0);
                        let offset = if node_ref.computed.display == DISPLAY_INLINE_FLEX && atomic_inline_label(node_ref) {
                            flex_text_offset(&node_ref.computed, 0.0, out.size.height - top - bottom - lines * line_h).1
                        } else {
                            0.0
                        };
                        out.baselines.first = Some(top + offset + b);
                        out.baselines.last = Some(top + offset + b + (lines - 1.0) * line_h);
                    }
                    // Apply CSS `vertical-align` shifts inside an `InlineRole::Paragraph`.
                    if let Some(css) = node_ref.css_computed.as_deref() {
                        use bake_css::CssVerticalAlign;
                        let va = css.vertical_align;
                        if !matches!(va, CssVerticalAlign::Baseline | CssVerticalAlign::Top | CssVerticalAlign::Bottom) {
                            let parent = node_ref.parent;
                            let in_para = !parent.is_null() && unsafe { inline_role(parent) == InlineRole::Paragraph };
                            if in_para {
                                let p_inh = unsafe { (*parent).computed.inherited };
                                let p_fs = p_inh.font_size;
                                let p_metrics = env.host.query_font_metrics(p_fs, p_inh.font_weight);
                                let base_b = out.baselines.first.unwrap_or(out.size.height);
                                let dpr = env.dpr.max(1.0);
                                let shifted = match va {
                                    CssVerticalAlign::Sub => {
                                        // Blink `InlineBoxState::ComputeShift` runs in zoomed device px:
                                        // `-LayoutUnit(parent_font_size * dpr / 5 + 1) / dpr`.
                                        let shift = ((p_fs * dpr / 5.0 + 1.0) * 64.0).trunc() / (64.0 * dpr);
                                        base_b - shift
                                    }
                                    CssVerticalAlign::Super => {
                                        // Blink `InlineBoxState::ComputeShift` runs in zoomed device px:
                                        // `+LayoutUnit(parent_font_size * dpr / 3 + 1) / dpr`.
                                        let shift = ((p_fs * dpr / 3.0 + 1.0) * 64.0).trunc() / (64.0 * dpr);
                                        base_b + shift
                                    }
                                    CssVerticalAlign::TextTop => {
                                        p_metrics.map_or(base_b, |pm| pm.ascent)
                                    }
                                    CssVerticalAlign::TextBottom => {
                                        p_metrics.map_or(base_b, |pm| out.size.height - pm.descent)
                                    }
                                    CssVerticalAlign::Middle => {
                                        out.size.height * 0.5 + p_fs * 0.25
                                    }
                                    CssVerticalAlign::Length => {
                                        let lh = if own_line_h > 0.0 { own_line_h } else { p_fs * 1.25 };
                                        let delta = match css.vertical_align_length {
                                            Length::Px(px) => px as f32,
                                            Length::Percent(pct) => (pct as f32 / 100.0) * lh,
                                            _ => 0.0,
                                        };
                                        base_b + delta
                                    }
                                    _ => base_b,
                                };
                                out.baselines.first = Some(shifted);
                            }
                        }
                    }
                }
                out
            },
            Some(&crate::table::hook),
        );
    }

    /// The border-box width of the box's min-content or max-content contribution: its content
    /// laid out without its own width, min-width and max-width (`max-width: max-content`). It
    /// lays the subtree out under that constraint; the next `compute` lays it out again.
    pub fn intrinsic_width<F>(&mut self, id: LayoutNodeId, min: bool, measure: F) -> f32
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        self.prepare();
        let Ok(own) = self.tree.style(id).cloned() else { return 0.0 };
        let mut probe = own.clone();
        probe.size.width = Dimension::auto();
        probe.min_size.width = LengthPercentageAuto::auto();
        probe.max_size.width = LengthPercentageAuto::auto();
        let _ = self.tree.set_style(id, probe);
        let space = if min { AvailableSpace::MinContent } else { AvailableSpace::MaxContent };
        self.compute_in(id, Size { width: space, height: AvailableSpace::MaxContent }, measure);
        let w = self.tree.layout(id).map_or(0.0, |l| l.size.width);
        let _ = self.tree.set_style(id, own);
        w
    }

    pub fn detach_from_parent(&mut self, id: LayoutNodeId) {
        if let Some(parent) = self.fieldset_of(id) {
            let f = self.fieldsets.get_mut(&parent).expect("fieldset_of");
            f.children.retain(|&c| c != id);
            f.stale = true;
        }
        if let Some(parent) = self.tree.parent(id) {
            let _ = self.tree.remove_child(parent, id);
        }
    }

    /// Compute layout for a detached top-layer overlay subtree against a custom viewport `(w, h)`
    /// (e.g. full window bounds for a modal dialog) without reflowing the page tree.
    pub fn compute_overlay<F>(&mut self, overlay_id: LayoutNodeId, w: f32, h: f32, measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        let wrapper_style = Style {
            display: Display::Block,
            position: Position::Relative,
            size: Size {
                width: Dimension::length(w),
                height: Dimension::length(h),
            },
            ..Style::default()
        };
        let wrapper = self
            .tree
            .new_leaf_with_context(wrapper_style, std::ptr::null_mut())
            .expect("taffy new_leaf_with_context for modal overlay wrapper failed");
        let _ = self.tree.set_children(wrapper, &[overlay_id]);
        let _ = self.tree.mark_dirty(overlay_id);
        self.compute(wrapper, w, h, measure);
        let _ = self.tree.set_children(wrapper, &[]);
        let _ = self.tree.remove(wrapper);
    }

    pub fn set_height_override(&mut self, id: LayoutNodeId, height: Option<f32>) {
        if let Ok(mut style) = self.tree.style(id).cloned() {
            let next = match height {
                Some(h) => Dimension::length(h),
                None => Dimension::auto(),
            };
            if style.size.height != next {
                style.size.height = next;
                let _ = self.tree.set_style(id, style);
            }
        }
    }

    pub fn content_insets(&self, id: LayoutNodeId) -> [f32; 4] {
        match self.tree.layout(id) {
            Ok(l) => [
                l.padding.top + l.border.top,
                l.padding.right + l.border.right,
                l.padding.bottom + l.border.bottom,
                l.padding.left + l.border.left,
            ],
            Err(_) => [0.0; 4],
        }
    }
}
