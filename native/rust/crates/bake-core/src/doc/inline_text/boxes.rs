//! Pure inline box decoration resolution, opacity inheritance, and UTF-16/UTF-8 fragment mapping.
use crate::node::Node;
use crate::paint_effects::radii::clamp_css_radii;
use crate::sticky::POSITION_RELATIVE;
use crate::style::{Dim, Frame, StyleComputed};
use crate::tags::{DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX};

/// A resolved inline child box decoration in paragraph-view coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InlineBoxPaint {
    pub layout_id: u64,
    pub rect: Frame,
    pub bg_argb: u32,
    /// `[top, right, bottom, left]` border colors (zeroed on suppressed/hidden sides).
    pub border_colors: [u32; 4],
    /// `[top, right, bottom, left]` border widths in logical px (zeroed on suppressed sides).
    pub border_widths: [f32; 4],
    /// `[top, right, bottom, left]` border styles (`0 = solid`, `1 = dashed`, `2 = dotted`, `3 = none`).
    pub border_styles: [u8; 4],
    /// Clamped `[tl, tr, br, bl]` corner radii in logical px.
    pub radii: [f32; 4],
    pub opacity: f32,
    pub background_clip: u8,
    pub border_is_ring: bool,
}

impl InlineBoxPaint {
    pub fn border_sides_mask(&self) -> u8 {
        let mut mask = 0u8;
        for i in 0..4 {
            if self.border_widths[i] > 0.0
                && self.border_styles[i] != 3
                && (self.border_colors[i] >> 24) != 0
            {
                mask |= 1 << i;
            }
        }
        mask
    }

    /// Returns the first visible border side's color and style (for compact single-item encoding).
    pub fn primary_border(&self) -> (u32, u8) {
        for i in 0..4 {
            if self.border_widths[i] > 0.0
                && self.border_styles[i] != 3
                && (self.border_colors[i] >> 24) != 0
            {
                return (self.border_colors[i], self.border_styles[i]);
            }
        }
        (0, 0)
    }

    /// True when visible border sides do not all share one color and style (requires `INLINE_BOX_BORDER`).
    pub fn has_split_borders(&self) -> bool {
        let mut first: Option<(u32, u8)> = None;
        for i in 0..4 {
            if self.border_widths[i] > 0.0
                && self.border_styles[i] != 3
                && (self.border_colors[i] >> 24) != 0
            {
                let pair = (self.border_colors[i], self.border_styles[i]);
                if let Some(prev) = first {
                    if prev != pair {
                        return true;
                    }
                } else {
                    first = Some(pair);
                }
            }
        }
        false
    }

    /// True when hosts need to know where the sides meet (`BORDER_JOINS`): the sides differ in color,
    /// are all solid and have a rounded corner between them.
    pub fn sends_joins(&self) -> bool {
        self.radii != [0.0; 4]
            && !self.border_is_ring
            && (0..4).all(|i| self.border_widths[i] <= 0.0 || self.border_styles[i] == 0)
            && self.has_split_borders()
    }

    /// How many paint items the box takes.
    pub fn item_count(&self) -> usize {
        1 + usize::from(self.has_split_borders()) + usize::from(self.sends_joins())
    }
}

/// Product of ancestor inline span opacities from `node` up to (excluding) `paragraph_root`.
/// The paragraph root's own opacity is applied once by the host view/layer.
pub(super) unsafe fn effective_span_opacity(mut node: *const Node, paragraph_root: *const Node) -> f32 {
    let mut opacity = 1.0f32;
    while !node.is_null() && node != paragraph_root {
        opacity *= (*node).computed.opacity.clamp(0.0, 1.0);
        node = (*node).parent;
    }
    opacity.clamp(0.0, 1.0)
}

/// Scale the alpha byte of an ARGB color by `opacity` in `[0.0, 1.0]`.
#[inline]
pub(super) fn scale_argb_alpha(argb: u32, opacity: f32) -> u32 {
    let op = opacity.clamp(0.0, 1.0);
    if op >= 0.999 {
        return argb;
    }
    let a = (((argb >> 24) & 0xFF) as f32 * op).round().clamp(0.0, 255.0) as u32;
    (a << 24) | (argb & 0x00FF_FFFF)
}

/// True when an inline child box introduces geometry (padding, border, margin, atomic sizing,
/// or relative offset) that flat `UILabel`/`StaticLayout` mixed-run text cannot reproduce.
pub(super) fn has_inline_box_geometry(s: &StyleComputed) -> bool {
    let non_zero = |d: Dim| match d {
        Dim::Point(v) | Dim::Percent(v) => v.abs() > 0.001,
        _ => false,
    };
    matches!(s.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
        || (s.position == POSITION_RELATIVE
            && (non_zero(s.left) || non_zero(s.right) || non_zero(s.top) || non_zero(s.bottom)))
        || non_zero(s.padding_left)
        || non_zero(s.padding_right)
        || non_zero(s.padding_top)
        || non_zero(s.padding_bottom)
        || non_zero(s.margin_left)
        || non_zero(s.margin_right)
        || non_zero(s.margin_top)
        || non_zero(s.margin_bottom)
        || s.border_width_top > 0.0
        || s.border_width_right > 0.0
        || s.border_width_bottom > 0.0
        || s.border_width_left > 0.0
}

/// Resolve a single inline box fragment's paint decoration per CSS Break 3 §5.4 (`slice`).
/// `effective_opacity` is the product of ancestor inline span opacities up to the paragraph root.
/// Returns `None` when the fragment has no visible fill or border.
pub(super) fn resolve_inline_box_paint(
    layout_id: u64,
    rect: Frame,
    s: &StyleComputed,
    effective_opacity: f32,
    first: bool,
    last: bool,
    rtl: bool,
    atomic: bool,
) -> Option<InlineBoxPaint> {
    let opacity = effective_opacity.clamp(0.0, 1.0);
    if rect.w <= 0.0
        || rect.h <= 0.0
        || s.clip_path_empty
        || s.inherited.visibility == 1
        || opacity <= 0.0
    {
        return None;
    }
    let bg_argb = s.background_color;
    let base_style = s.border_style & 0x0F;
    let mut border_widths = [
        s.border_width_top.max(0.0),
        s.border_width_right.max(0.0),
        s.border_width_bottom.max(0.0),
        s.border_width_left.max(0.0),
    ];
    let mut border_colors = [
        s.border_color_top,
        s.border_color_right,
        s.border_color_bottom,
        s.border_color_left,
    ];
    let mut border_styles = [base_style; 4];
    let mut radii = [
        s.border_radius_tl.max(0.0),
        s.border_radius_tr.max(0.0),
        s.border_radius_br.max(0.0),
        s.border_radius_bl.max(0.0),
    ];
    if !atomic {
        // Non-atomic inline boxes split across lines suppress interior inline edges/corners.
        if !first {
            if rtl {
                border_widths[1] = 0.0;
                radii[1] = 0.0;
                radii[2] = 0.0;
            } else {
                border_widths[3] = 0.0;
                radii[0] = 0.0;
                radii[3] = 0.0;
            }
        }
        if !last {
            if rtl {
                border_widths[3] = 0.0;
                radii[0] = 0.0;
                radii[3] = 0.0;
            } else {
                border_widths[1] = 0.0;
                radii[1] = 0.0;
                radii[2] = 0.0;
            }
        }
    }
    for i in 0..4 {
        if border_widths[i] <= 0.0 || border_styles[i] == 3 || (border_colors[i] >> 24) == 0 {
            border_widths[i] = 0.0;
            border_colors[i] = 0;
            border_styles[i] = 3;
        }
    }
    let has_bg = (bg_argb >> 24) != 0;
    let has_border = border_widths.iter().any(|&w| w > 0.0);
    if !has_bg && !has_border {
        return None;
    }
    let radii = clamp_css_radii(radii, rect.w, rect.h);
    Some(InlineBoxPaint {
        layout_id,
        rect,
        bg_argb,
        border_colors,
        border_widths,
        border_styles,
        radii,
        opacity,
        background_clip: s.background_clip,
        border_is_ring: s.border_is_ring,
    })
}

/// True when any non-text-run child in `p.boxes` has inline box geometry or visible background.
pub(super) unsafe fn any_child_has_inline_box_paint(
    p: &super::ParagraphState,
    ptr: *const Node,
) -> bool {
    for &(child_ptr, _) in p.boxes.iter().filter(|(child, _)| !child.is_null()) {
        let child = &*child_ptr;
        if super::is_text_run(child) {
            continue;
        }
        let s = &child.computed;
        if has_inline_box_geometry(s) || (p.blocks_inside() && super::own_line::is_block(child)) {
            return true;
        }
        if (s.background_color >> 24) != 0
            && !s.clip_path_empty
            && s.inherited.visibility != 1
            && effective_span_opacity(child_ptr as *const Node, ptr) > 0.0
        {
            return true;
        }
    }
    false
}

/// Resolves inline box paint commands in cached DOM-preorder into `out`.
/// Returns `true` when any inline child box has non-trivial box layout geometry.
pub(super) unsafe fn collect_inline_box_paint_into(
    p: &super::ParagraphState,
    ptr: *const Node,
    frame_w: f32,
    top: f32,
    left: f32,
    out: &mut super::placement::Rewrite<'_, InlineBoxPaint>,
) -> bool {
    let mut has_box_layout = false;
    // `text-overflow` needs a clipping block: its overflow ends at the padding edge.
    let root = &(*ptr).computed;
    let clip = (root.text_overflow == 1)
        .then(|| (root.border_width_left.max(0.0), frame_w - root.border_width_right.max(0.0)));
    for &idx in &p.box_order {
        if p.hidden_boxes.contains(&idx) {
            continue;
        }
        let f = p.layout.boxes[idx];
        let child = &*p.boxes[f.inline_box].0;
        if super::is_text_run(child) {
            continue;
        }
        if has_inline_box_geometry(&child.computed) || (p.blocks_inside() && super::own_line::is_block(child)) {
            has_box_layout = true;
        }
        let paint_rect = Frame {
            x: left + f.x as f32,
            y: top + f.y as f32,
            w: f.width as f32,
            h: f.height as f32,
        };
        let atomic = matches!(child.computed.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
            || (!child.parent.is_null()
                && (*child.parent).computed.display == DISPLAY_INLINE_FLEX
                && child.computed.display == super::DISPLAY_BLOCK);
        let rtl = child.computed.inherited.direction == 1;
        let (paint_rect, first, last) = match clip {
            Some(clip) => clip_to_overflow_edge(paint_rect, clip, f.first, f.last, rtl),
            None => (paint_rect, f.first, f.last),
        };
        // An atomic inline cut by the clip loses that side as well.
        let atomic = atomic && first && last;
        let eff_opacity = effective_span_opacity(child as *const Node, ptr);
        if let Some(cmd) = resolve_inline_box_paint(
            crate::layout::host_node_id(child.layout_id).bits(),
            paint_rect,
            &child.computed,
            eff_opacity,
            first,
            last,
            rtl,
            atomic,
        ) {
            out.push(cmd);
        }
    }
    has_box_layout
}

/// Cuts `rect` at the block's overflow clip `(left, right)`. A cut side has no edge there: its
/// border and corners lie past the clip, so `first` / `last` are cleared for that side. Half a pixel
/// past the clip is rounding, not overflow (the ellipsis has the same tolerance).
fn clip_to_overflow_edge(
    rect: Frame,
    (clip_left, clip_right): (f32, f32),
    first: bool,
    last: bool,
    rtl: bool,
) -> (Frame, bool, bool) {
    let right = rect.x + rect.w;
    let (cut_left, cut_right) = (rect.x < clip_left - 0.5, right > clip_right + 0.5);
    let x = if cut_left { clip_left } else { rect.x };
    let w = (if cut_right { clip_right } else { right } - x).max(0.0);
    let (cut_start, cut_end) = if rtl { (cut_right, cut_left) } else { (cut_left, cut_right) };
    (Frame { x, w, ..rect }, first && !cut_start, last && !cut_end)
}

/// Map a UTF-16 code-unit slice `[utf16_start, utf16_end)` inside `text` to UTF-8 byte offsets.
pub(super) fn utf16_to_utf8_range(text: &str, utf16_start: usize, utf16_end: usize) -> (usize, usize) {
    if text.is_ascii() {
        let end = utf16_end.min(text.len());
        return (utf16_start.min(end), end);
    }
    let mut u16_pos = 0usize;
    let mut start_byte = None;
    let mut end_byte = None;
    for (byte_idx, ch) in text.char_indices() {
        if start_byte.is_none() && u16_pos >= utf16_start {
            start_byte = Some(byte_idx);
        }
        if end_byte.is_none() && u16_pos >= utf16_end {
            end_byte = Some(byte_idx);
            break;
        }
        u16_pos += ch.len_utf16();
    }
    let s = start_byte.unwrap_or(text.len());
    let e = end_byte.unwrap_or(text.len()).max(s);
    (s, e)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tags::Tag;

    #[test]
    fn overflow_clip_cuts_only_the_overflowing_side() {
        let r = |x, w| Frame { x, y: 3.0, w, h: 20.0 };
        let clip = |rect, rtl| clip_to_overflow_edge(rect, (2.0, 122.0), true, true, rtl);
        assert_eq!(clip(r(12.0, 300.0), false), (r(12.0, 110.0), true, false));
        assert_eq!(clip(r(-188.0, 300.0), true), (r(2.0, 110.0), true, false));
        assert_eq!(clip(r(12.0, 110.25), false), (r(12.0, 110.25), true, true), "rounding is no cut");
        assert_eq!(clip(r(130.0, 20.0), false).0.w, 0.0, "wholly past the clip");
    }

    fn base_style() -> StyleComputed {
        let mut s = StyleComputed::resolve(
            Tag::Text,
            &Default::default(),
            Default::default(),
            390.0,
            844.0,
            16.0,
        );
        s.background_color = 0xffff_f3b0;
        s.border_width_top = 1.0;
        s.border_width_right = 2.0;
        s.border_width_bottom = 1.0;
        s.border_width_left = 3.0;
        s.border_color_top = 0xff8a_8a8e;
        s.border_color_right = 0xff8a_8a8e;
        s.border_color_bottom = 0xff8a_8a8e;
        s.border_color_left = 0xff8a_8a8e;
        s.border_radius_tl = 6.0;
        s.border_radius_tr = 6.0;
        s.border_radius_br = 6.0;
        s.border_radius_bl = 6.0;
        s
    }

    #[test]
    fn split_ltr_and_rtl_inline_boxes_slice_interior_borders_and_radii() {
        let s = base_style();
        let rect = Frame { x: 10.0, y: 20.0, w: 60.0, h: 24.0 };

        let first_ltr = resolve_inline_box_paint(1, rect, &s, 1.0, true, false, false, false).unwrap();
        assert_eq!(first_ltr.border_widths, [1.0, 0.0, 1.0, 3.0]);
        assert_eq!(first_ltr.border_colors, [0xff8a_8a8e, 0, 0xff8a_8a8e, 0xff8a_8a8e]);
        assert_eq!(first_ltr.radii, [6.0, 0.0, 0.0, 6.0]);

        let last_ltr = resolve_inline_box_paint(1, rect, &s, 1.0, false, true, false, false).unwrap();
        assert_eq!(last_ltr.border_widths, [1.0, 2.0, 1.0, 0.0]);
        assert_eq!(last_ltr.radii, [0.0, 6.0, 6.0, 0.0]);

        let first_rtl = resolve_inline_box_paint(1, rect, &s, 1.0, true, false, true, false).unwrap();
        assert_eq!(first_rtl.border_widths, [1.0, 2.0, 1.0, 0.0]);
        assert_eq!(first_rtl.radii, [0.0, 6.0, 6.0, 0.0]);

        let last_rtl = resolve_inline_box_paint(1, rect, &s, 1.0, false, true, true, false).unwrap();
        assert_eq!(last_rtl.border_widths, [1.0, 0.0, 1.0, 3.0]);
        assert_eq!(last_rtl.radii, [6.0, 0.0, 0.0, 6.0]);
    }

    #[test]
    fn per_side_border_colors_are_preserved_and_flag_split_borders() {
        let mut s = base_style();
        s.border_color_top = 0xffff_0000;
        s.border_color_right = 0xff00_ff00;
        s.border_color_bottom = 0xff00_00ff;
        s.border_color_left = 0xffff_8800;
        let rect = Frame { x: 0.0, y: 0.0, w: 50.0, h: 20.0 };
        let bx = resolve_inline_box_paint(1, rect, &s, 0.5, true, true, false, true).unwrap();
        assert!(bx.has_split_borders());
        assert_eq!(bx.border_colors, [0xffff_0000, 0xff00_ff00, 0xff00_00ff, 0xffff_8800]);
        assert_eq!(bx.opacity, 0.5);
    }

    #[test]
    fn hidden_or_undecorated_inline_box_emits_none() {
        let mut s = base_style();
        let rect = Frame { x: 0.0, y: 0.0, w: 40.0, h: 20.0 };
        s.inherited.visibility = 1;
        assert!(resolve_inline_box_paint(1, rect, &s, 1.0, true, true, false, true).is_none());

        s.inherited.visibility = 0;
        s.background_color = 0;
        s.border_style = 3; // none
        assert!(resolve_inline_box_paint(1, rect, &s, 1.0, true, true, false, true).is_none());
    }

    #[test]
    fn scale_argb_alpha_multiplies_channel_cleanly() {
        assert_eq!(scale_argb_alpha(0xffff_1122, 1.0), 0xffff_1122);
        assert_eq!(scale_argb_alpha(0xffff_1122, 0.5), 0x80ff_1122);
        assert_eq!(scale_argb_alpha(0x80ff_1122, 0.5), 0x40ff_1122);
        assert_eq!(scale_argb_alpha(0xffff_1122, 0.0), 0x00ff_1122);
    }

    #[test]
    fn utf16_to_utf8_range_handles_hebrew_korean_and_emoji_surrogate_pairs() {
        let s = "A😀גרסהB";
        let (a, b) = utf16_to_utf8_range(s, 1, 7);
        assert_eq!(&s[a..b], "😀גרסה");
        let (c, d) = utf16_to_utf8_range(s, 3, 8);
        assert_eq!(&s[c..d], "גרסהB");
    }
}
