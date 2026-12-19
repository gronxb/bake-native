//! Inline formatting role classification, baseline calculation, and flex-text alignment helpers.

use bake_css::{ComputedStyle as CssComputed, CssDisplay, CssTextAlign, CssVerticalAlign, Length};
use taffy::prelude::{
    AlignContent, AlignItems, AlignSelf, Display, FlexDirection, FlexWrap, JustifyContent,
    LengthPercentage, LengthPercentageAuto, Size, Style,
};

use crate::doc::{HostCallbacks, StyledFontMetricsFn};
use crate::node::Node;
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED};
use crate::style::{Dim, StyleComputed};
use crate::style_keys::StyleKey;
use crate::tags::{
    Tag, DISPLAY_BLOCK, DISPLAY_FLEX, DISPLAY_INLINE, DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX,
    DISPLAY_NONE, VIEW_KIND_SCROLL, VIEW_KIND_TEXT, VIEW_KIND_VIEW,
};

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
    !n.parent.is_null() && (*n.parent).kind == Tag::Text && !css_declares_display(n)
}

/// The first baseline of a text box from its content box's top, and its line height: in a line box
/// of its `line-height` (or the font's `normal`), the font's ascent below the floored half-leading.
/// None for anything but text, or without the host's font metrics.
///
/// # Safety
/// `node` must be live.
pub(super) unsafe fn text_first_baseline(
    node: *mut Node,
    host: HostCallbacks,
    styled_font_metrics: Option<StyledFontMetricsFn>,
    dpr: f32,
) -> Option<(f32, f32)> {
    let n = &*node;
    if n.effective_view_kind() != VIEW_KIND_TEXT || n.control.is_some() {
        return None;
    }
    let (m, line_h) = host.query_line_font(styled_font_metrics, node)?;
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
pub unsafe fn line_inline_box(
    node: *const Node,
    host: HostCallbacks,
    styled_font_metrics: Option<StyledFontMetricsFn>,
) -> bool {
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
    let metrics = host.query_node_font_metrics(styled_font_metrics, node).is_some();
    in_line && (metrics || border || !zero(c.padding_top) || !zero(c.padding_bottom))
}

pub(super) fn css_declares_display(n: &Node) -> bool {
    n.css_computed.as_ref().is_some_and(|c| c.declared.contains_key("display"))
}

/// Whether `n` is an inline replaced element (`<img>`, `<svg>`, `<video>`, `<canvas>`)
/// explicitly styled with `display: inline` (for example Tailwind's `class="inline"`).
pub(crate) fn is_inline_replaced(n: &Node) -> bool {
    n.computed.display == DISPLAY_INLINE
        && matches!(n.kind, Tag::Img | Tag::Image | Tag::Svg | Tag::Video | Tag::Canvas)
}

/// Whether `n` has CSS `display: inline-grid` (not overridden by an inline `StyleKey::Display`).
pub(crate) fn is_inline_grid(n: &Node) -> bool {
    n.style.get(StyleKey::Display).is_none()
        && n.css_computed
            .as_deref()
            .is_some_and(|c| c.display == CssDisplay::InlineGrid)
}

/// Whether `n` is an inline-level form control (`<input>`, `<select>`, `<textarea>`, `<progress>`,
/// `<meter>`) whose computed outer display is inline (not overridden to block/flex/grid).
fn is_inline_control(n: &Node) -> bool {
    n.control.is_some()
        && (matches!(
            n.computed.display,
            DISPLAY_INLINE | DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX
        ) || (n.style.get(StyleKey::Display).is_none()
            && n.css_computed.as_deref().is_some_and(|c| {
                matches!(
                    c.display,
                    CssDisplay::Inline
                        | CssDisplay::InlineBlock
                        | CssDisplay::InlineFlex
                        | CssDisplay::InlineGrid
                )
            })))
}

/// An atomic inline-level box (`display: inline-flex`, `display: inline-block`, `inline-grid`,
/// an inline replaced element, or an inline form control) that participates in a paragraph's line
/// boxes as an indivisible inline item.
pub(crate) fn is_atomic_inline(n: &Node) -> bool {
    matches!(n.computed.display, DISPLAY_INLINE_FLEX | DISPLAY_INLINE_BLOCK)
        || is_inline_replaced(n)
        || is_inline_grid(n)
        || is_inline_control(n)
}

/// Resolves logical alignment (`0 = start`, `1 = center`, `2 = end`) from a block container's
/// `text-align` and `direction`, honoring physical `left`/`right` vs logical `start`/`end` in RTL.
fn logical_text_align(s: &StyleComputed, css: Option<&CssComputed>) -> u8 {
    let rtl = s.inherited.direction == 1;
    if let Some(c) = css {
        let css_code = match c.text_align {
            CssTextAlign::Start | CssTextAlign::Left => 0,
            CssTextAlign::Center => 1,
            CssTextAlign::Right | CssTextAlign::End => 2,
            CssTextAlign::Justify => 3,
        };
        if css_code == s.inherited.text_align {
            return match c.text_align {
                CssTextAlign::Center => 1,
                CssTextAlign::End => 2,
                CssTextAlign::Left => if rtl { 2 } else { 0 },
                CssTextAlign::Right => if rtl { 0 } else { 2 },
                CssTextAlign::Start | CssTextAlign::Justify => 0,
            };
        }
    }
    match s.inherited.text_align {
        1 => 1,
        2 => 2,
        _ => 0,
    }
}

/// Horizontal self-alignment for an in-flow inline-level box inside a block container, derived
/// from the **parent** block container's `text-align` and writing direction so Taffy's block
/// layout sizes it shrink-to-fit (`fit-content`) and aligns it like an inline box.
pub(super) fn inline_block_justify_self(s: &StyleComputed, css: Option<&CssComputed>) -> AlignSelf {
    match logical_text_align(s, css) {
        1 => AlignSelf::CENTER,
        2 => AlignSelf::END,
        _ => AlignSelf::START,
    }
}

/// Main-axis alignment for an inline formatting context flex row (`InlineRole::Paragraph` or
/// anonymous inline-run box), derived from the block container's `text-align` and `direction`.
pub(super) fn paragraph_justify_content(
    s: &StyleComputed,
    css: Option<&CssComputed>,
) -> JustifyContent {
    match logical_text_align(s, css) {
        1 => JustifyContent::CENTER,
        2 => JustifyContent::FLEX_END,
        _ => JustifyContent::FLEX_START,
    }
}

/// An atomic inline box exports its label's baseline, but the whole box takes
/// up space on the line, including its vertical border and padding.
pub(crate) fn atomic_inline_label(n: &Node) -> bool {
    matches!(n.computed.display, DISPLAY_INLINE_FLEX | DISPLAY_INLINE_BLOCK)
        && n.text.is_some()
        && n.children.is_empty()
        && n.effective_view_kind() == VIEW_KIND_TEXT
        && n.control.is_none()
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
        (
            if rtl { free_x - cross } else { cross },
            if main_reversed { free_y - main } else { main },
        )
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
        || !matches!(n.effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL)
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
        if !is_inline_text(c) && !is_atomic_inline(cn) && !is_inline_container(c) {
            return false;
        }
        in_flow += 1;
    }
    in_flow > 0
}

/// Whether `n` is a block container eligible to establish inline formatting (either as a pure
/// `InlineRole::Paragraph` or via anonymous inline-run boxes when mixing block and inline children).
pub(super) fn is_block_container_for_inline(n: &Node) -> bool {
    let block_container = match n.computed.display {
        DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK => true,
        DISPLAY_FLEX => n.kind == Tag::Text && !css_declares_display(n),
        _ => false,
    };
    block_container
        && (matches!(n.effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL)
            || matches!(n.kind, Tag::Td | Tag::Th | Tag::Fieldset))
}

/// Whether an in-flow child `node` participates as an inline-level item in a block container's
/// inline formatting context or anonymous inline run.
///
/// # Safety
/// `node`, its parent and its children must be live.
pub(super) unsafe fn is_inline_level_child(node: *const Node) -> bool {
    let cn = &*node;
    is_inline_text(node) || is_atomic_inline(cn) || is_inline_container(node)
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
    if !is_block_container_for_inline(n) {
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
        if !is_inline_level_child(c) {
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

/// Maps an [`InlineRole`] onto the Taffy style built from the box's own CSS.
pub(super) fn apply_inline_role(
    ts: &mut Style,
    s: &StyleComputed,
    css: Option<&CssComputed>,
    inline: InlineRole,
) {
    let in_flow = !matches!(s.position, POSITION_ABSOLUTE | POSITION_FIXED);
    let atomic_inline_display =
        matches!(s.display, DISPLAY_INLINE_FLEX | DISPLAY_INLINE_BLOCK);
    match inline {
        InlineRole::None => {
            if in_flow && atomic_inline_display && ts.justify_self.is_none() {
                ts.justify_self = Some(inline_block_justify_self(s, css));
            }
        }
        // In a block container: shrink-to-fit, placed by `text-align` (a `justify-self` other
        // than normal/stretch makes Taffy's block layout size it fit-content). A flex or grid
        // parent ignores it: there the box is blockified, as in CSS.
        InlineRole::Text => {
            if ts.justify_self.is_none() {
                ts.justify_self = Some(inline_block_justify_self(s, css));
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
            ts.flex_wrap = if matches!(s.inherited.white_space, 1 | 2) {
                FlexWrap::NoWrap
            } else {
                FlexWrap::Wrap
            };
            ts.align_items = AlignItems::BASELINE;
            ts.align_content = AlignContent::FLEX_START;
            ts.justify_content = paragraph_justify_content(s, css);
            ts.gap = Size {
                width: LengthPercentage::length(0.0),
                height: LengthPercentage::length(0.0),
            };
            if in_flow
                && (atomic_inline_display || s.display == DISPLAY_INLINE)
                && ts.justify_self.is_none()
            {
                ts.justify_self = Some(inline_block_justify_self(s, css));
            }
            if s.display == DISPLAY_INLINE && s.text_overflow == 1 && s.inherited.white_space == 1 {
                ts.max_size.width = LengthPercentageAuto::percent(1.0);
                ts.min_size.width = LengthPercentageAuto::length(0.0);
                ts.flex_shrink = 1.0;
            }
        }
    }
}

/// Computes the shifted baseline for CSS `vertical-align` values (`sub`, `super`, `text-top`,
/// `text-bottom`, `middle`, `<length>`/`<percentage>`) inside an `InlineRole::Paragraph`.
pub(super) fn vertical_align_baseline_shift(
    va: CssVerticalAlign,
    va_length: Length,
    base_b: f32,
    box_height: f32,
    own_line_h: f32,
    parent_font_size: f32,
    parent_ascent_descent: Option<(f32, f32)>,
    dpr: f32,
) -> f32 {
    let dpr = dpr.max(1.0);
    match va {
        CssVerticalAlign::Sub => {
            // Blink `InlineBoxState::ComputeShift` runs in zoomed device px:
            // `-LayoutUnit(parent_font_size * dpr / 5 + 1) / dpr`.
            let shift = ((parent_font_size * dpr / 5.0 + 1.0) * 64.0).trunc() / (64.0 * dpr);
            base_b - shift
        }
        CssVerticalAlign::Super => {
            // Blink `InlineBoxState::ComputeShift` runs in zoomed device px:
            // `+LayoutUnit(parent_font_size * dpr / 3 + 1) / dpr`.
            let shift = ((parent_font_size * dpr / 3.0 + 1.0) * 64.0).trunc() / (64.0 * dpr);
            base_b + shift
        }
        CssVerticalAlign::TextTop => parent_ascent_descent.map_or(base_b, |(asc, _)| asc),
        CssVerticalAlign::TextBottom => {
            parent_ascent_descent.map_or(base_b, |(_, desc)| box_height - desc)
        }
        CssVerticalAlign::Middle => box_height * 0.5 + parent_font_size * 0.25,
        CssVerticalAlign::Length => {
            let lh = if own_line_h > 0.0 { own_line_h } else { parent_font_size * 1.25 };
            let delta = match va_length {
                Length::Px(px) => px as f32,
                Length::Percent(pct) => (pct as f32 / 100.0) * lh,
                _ => 0.0,
            };
            base_b + delta
        }
        _ => base_b,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::{InheritedStyle, StyleSpecified};

    fn default_computed() -> StyleComputed {
        StyleComputed::resolve(
            Tag::Div,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        )
    }

    #[test]
    fn flex_text_offset_handles_row_column_reverse_and_rtl() {
        let mut s = default_computed();
        s.flex_direction = 0; // row
        s.justify_content = 2; // center
        s.align_items = 3; // center
        assert_eq!(flex_text_offset(&s, 40.0, 20.0), (20.0, 10.0));

        // row + flex-end in LTR vs RTL
        s.justify_content = 1;
        s.align_items = 0;
        assert_eq!(flex_text_offset(&s, 40.0, 20.0), (40.0, 0.0));
        s.inherited.direction = 1; // RTL flips main axis
        assert_eq!(flex_text_offset(&s, 40.0, 20.0), (0.0, 0.0));

        // column-reverse in RTL
        s.flex_direction = 3;
        s.justify_content = 0; // flex-start on reversed column -> bottom (free_y)
        s.align_items = 2; // flex-end on cross axis -> flipped by RTL to 0
        assert_eq!(flex_text_offset(&s, 40.0, 20.0), (0.0, 20.0));
    }

    #[test]
    fn apply_inline_role_sets_expected_taffy_fields() {
        let mut s = default_computed();
        s.inherited.text_align = 1; // center
        let mut ts = Style::default();
        apply_inline_role(&mut ts, &s, None, InlineRole::Text);
        assert_eq!(ts.justify_self, Some(AlignSelf::CENTER));

        // Ellipsis + nowrap text allows shrinking to 100%
        s.text_overflow = 1;
        s.inherited.white_space = 1;
        let mut ts_ell = Style::default();
        apply_inline_role(&mut ts_ell, &s, None, InlineRole::Text);
        assert_eq!(ts_ell.flex_shrink, 1.0);

        let mut ts_br = Style::default();
        apply_inline_role(&mut ts_br, &s, None, InlineRole::LineBreak);
        assert!(ts_br.flex_break_after);

        let mut ts_p = Style::default();
        apply_inline_role(&mut ts_p, &s, None, InlineRole::Paragraph);
        assert_eq!(ts_p.display, Display::Flex);
        assert_eq!(ts_p.flex_wrap, FlexWrap::NoWrap);
        assert_eq!(ts_p.align_items, AlignItems::BASELINE);
        assert_eq!(ts_p.justify_content, JustifyContent::CENTER);
        assert_eq!(ts_p.justify_self, None, "block paragraph must still fill parent width");

        // Normal white-space wraps paragraphs
        s.inherited.white_space = 0;
        let mut ts_pw = Style::default();
        apply_inline_role(&mut ts_pw, &s, None, InlineRole::Paragraph);
        assert_eq!(ts_pw.flex_wrap, FlexWrap::Wrap);

        // In-flow inline-flex and inline-block get shrink-to-fit justify_self in block layout
        let mut s_ifx = default_computed();
        s_ifx.display = DISPLAY_INLINE_FLEX;
        let mut ts_ifx = Style::default();
        apply_inline_role(&mut ts_ifx, &s_ifx, None, InlineRole::None);
        assert_eq!(ts_ifx.justify_self, Some(AlignSelf::START));

        let mut s_iblk = default_computed();
        s_iblk.display = DISPLAY_INLINE_BLOCK;
        s_iblk.inherited.text_align = 2; // right
        let mut ts_iblk = Style::default();
        apply_inline_role(&mut ts_iblk, &s_iblk, None, InlineRole::Paragraph);
        assert_eq!(ts_iblk.justify_self, Some(AlignSelf::END));

        // Out-of-flow inline-flex does not set shrink-to-fit justify_self
        s_ifx.position = POSITION_ABSOLUTE;
        let mut ts_oof = Style::default();
        apply_inline_role(&mut ts_oof, &s_ifx, None, InlineRole::None);
        assert_eq!(ts_oof.justify_self, None);

        // Regular block / flex leave justify_self None so they fill parent width
        let mut s_flex = default_computed();
        s_flex.display = DISPLAY_FLEX;
        let mut ts_flex = Style::default();
        apply_inline_role(&mut ts_flex, &s_flex, None, InlineRole::None);
        assert_eq!(ts_flex.justify_self, None);
    }

    #[test]
    fn vertical_align_baseline_shift_computes_sub_super_and_lengths() {
        let sub = vertical_align_baseline_shift(
            CssVerticalAlign::Sub,
            Length::Auto,
            14.0,
            20.0,
            20.0,
            15.0,
            Some((12.0, 4.0)),
            1.0,
        );
        // shift = floor((15/5 + 1)*64)/64 = 4.0 -> 14 - 4 = 10
        assert!((sub - 10.0).abs() < 1e-4);

        let sup = vertical_align_baseline_shift(
            CssVerticalAlign::Super,
            Length::Auto,
            14.0,
            20.0,
            20.0,
            15.0,
            Some((12.0, 4.0)),
            1.0,
        );
        // shift = floor((15/3 + 1)*64)/64 = 6.0 -> 14 + 6 = 20
        assert!((sup - 20.0).abs() < 1e-4);

        assert_eq!(
            vertical_align_baseline_shift(
                CssVerticalAlign::TextTop,
                Length::Auto,
                14.0,
                20.0,
                20.0,
                16.0,
                Some((12.0, 4.0)),
                1.0
            ),
            12.0
        );
        assert_eq!(
            vertical_align_baseline_shift(
                CssVerticalAlign::TextBottom,
                Length::Auto,
                14.0,
                20.0,
                20.0,
                16.0,
                Some((12.0, 4.0)),
                1.0
            ),
            16.0
        );
        assert_eq!(
            vertical_align_baseline_shift(
                CssVerticalAlign::Middle,
                Length::Auto,
                14.0,
                20.0,
                20.0,
                16.0,
                None,
                1.0
            ),
            14.0
        );
        assert_eq!(
            vertical_align_baseline_shift(
                CssVerticalAlign::Length,
                Length::Percent(50.0),
                14.0,
                20.0,
                20.0,
                16.0,
                None,
                1.0
            ),
            24.0
        );
    }
}
