//! Pure inline box decoration resolution and UTF-16/UTF-8 fragment range mapping.
use crate::paint_effects::radii::clamp_css_radii;
use crate::style::{Frame, StyleComputed};

/// A resolved inline child box decoration in paragraph-view coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InlineBoxPaint {
    pub layout_id: u64,
    pub rect: Frame,
    pub bg_argb: u32,
    pub border_argb: u32,
    /// `[top, right, bottom, left]` in logical px (zeroed on suppressed fragment sides).
    pub border_widths: [f32; 4],
    /// `0 = solid`, `1 = dashed`, `2 = dotted`, `3 = none`.
    pub border_style: u8,
    /// Clamped `[tl, tr, br, bl]` corner radii in logical px.
    pub radii: [f32; 4],
    pub opacity: f32,
    pub background_clip: u8,
    pub border_is_ring: bool,
}

impl InlineBoxPaint {
    pub fn border_sides_mask(&self) -> u8 {
        let mut mask = 0u8;
        for (i, &w) in self.border_widths.iter().enumerate() {
            if w > 0.0 {
                mask |= 1 << i;
            }
        }
        mask
    }
}

/// Resolve a single inline box fragment's paint decoration per CSS Break 3 §5.4 (`slice`).
/// Returns `None` when the fragment has no visible fill or border.
pub(super) fn resolve_inline_box_paint(
    layout_id: u64,
    rect: Frame,
    s: &StyleComputed,
    first: bool,
    last: bool,
    rtl: bool,
    atomic: bool,
) -> Option<InlineBoxPaint> {
    if rect.w <= 0.0
        || rect.h <= 0.0
        || s.clip_path_empty
        || s.inherited.visibility == 1
        || s.opacity <= 0.0
    {
        return None;
    }
    let bg_argb = s.background_color;
    let border_style = s.border_style & 0x0F;
    let mut border_widths = [
        s.border_width_top.max(0.0),
        s.border_width_right.max(0.0),
        s.border_width_bottom.max(0.0),
        s.border_width_left.max(0.0),
    ];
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
    let border_argb = s.active_border_color();
    if border_style == 3 || (border_argb >> 24) == 0 {
        border_widths = [0.0; 4];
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
        border_argb: if has_border { border_argb } else { 0 },
        border_widths,
        border_style: if has_border { border_style } else { 0 },
        radii,
        opacity: s.opacity.clamp(0.0, 1.0),
        background_clip: s.background_clip,
        border_is_ring: s.border_is_ring,
    })
}

/// Map a UTF-16 code-unit slice `[utf16_start, utf16_end)` inside `text` to UTF-8 byte offsets.
pub(super) fn utf16_to_utf8_range(text: &str, utf16_start: usize, utf16_end: usize) -> (usize, usize) {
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

        let first_ltr = resolve_inline_box_paint(1, rect, &s, true, false, false, false).unwrap();
        assert_eq!(first_ltr.border_widths, [1.0, 0.0, 1.0, 3.0]);
        assert_eq!(first_ltr.radii, [6.0, 0.0, 0.0, 6.0]);

        let last_ltr = resolve_inline_box_paint(1, rect, &s, false, true, false, false).unwrap();
        assert_eq!(last_ltr.border_widths, [1.0, 2.0, 1.0, 0.0]);
        assert_eq!(last_ltr.radii, [0.0, 6.0, 6.0, 0.0]);

        let first_rtl = resolve_inline_box_paint(1, rect, &s, true, false, true, false).unwrap();
        assert_eq!(first_rtl.border_widths, [1.0, 2.0, 1.0, 0.0]);
        assert_eq!(first_rtl.radii, [0.0, 6.0, 6.0, 0.0]);

        let last_rtl = resolve_inline_box_paint(1, rect, &s, false, true, true, false).unwrap();
        assert_eq!(last_rtl.border_widths, [1.0, 0.0, 1.0, 3.0]);
        assert_eq!(last_rtl.radii, [6.0, 0.0, 0.0, 6.0]);
    }

    #[test]
    fn hidden_or_undecorated_inline_box_emits_none() {
        let mut s = base_style();
        let rect = Frame { x: 0.0, y: 0.0, w: 40.0, h: 20.0 };
        s.inherited.visibility = 1;
        assert!(resolve_inline_box_paint(1, rect, &s, true, true, false, true).is_none());

        s.inherited.visibility = 0;
        s.background_color = 0;
        s.border_style = 3; // none
        assert!(resolve_inline_box_paint(1, rect, &s, true, true, false, true).is_none());
    }

    #[test]
    fn utf16_to_utf8_range_handles_hebrew_korean_and_emoji_surrogate_pairs() {
        let s = "A😀גרסהB";
        // UTF-16: 'A'(0..1), '😀'(1..3), 'ג'(3..4), 'ר'(4..5), 'ס'(5..6), 'ה'(6..7), 'B'(7..8)
        let (a, b) = utf16_to_utf8_range(s, 1, 7);
        assert_eq!(&s[a..b], "😀גרסה");
        let (c, d) = utf16_to_utf8_range(s, 3, 8);
        assert_eq!(&s[c..d], "גרסהB");
    }
}
