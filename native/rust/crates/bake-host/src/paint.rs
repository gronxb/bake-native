//! Native-endian paint spans. No pointers, implicit padding, or target-sized words.
use std::mem::{align_of, offset_of, size_of};

/// Payload: ARGB, four stroke radii, dash, gap, stroke width. Flags: unequal
/// solid (bit 0), padding clip (1), split colors (2), style/sides (8..15),
/// representative BORDER color index (16..17).
pub const FILL: u32 = 1;
pub const BORDER: u32 = 2;
pub const CLIP_RECT: u32 = 3;
/// Flags hold the effective ARGB for drawing. Payload keeps source color and opacity.
pub const BOX_SHADOW: u32 = 4;
pub const GRADIENT: u32 = 5;
pub const TEXT: u32 = 6;
pub const IMAGE: u32 = 7;
pub const DRAW_VIEW: u32 = 8;
/// Eight alternating x/y radii for the inner border edge or the outside of a spread ring.
pub const BORDER_CONTOUR: u32 = 9;
/// Spread ring alongside an explicit border. Payload: color, width and four outer radii.
pub const OUTER_RING: u32 = 10;
/// Inline child border box inside a laid-out text paragraph (`xywh` in paragraph-view coords, for a host that draws in
/// snapped frames between whole device pixels: it draws the box where it is told).
/// Flags: uniform border style (0..3), active border sides mask (4..7), opacity byte (8..15),
/// padding-box clip (bit 16), border-is-ring (bit 17), split per-side border follows (bit 18).
/// Payload: bg_argb, uniform_border_argb, clamped corner radii [tl, tr, br, bl] (f32 bits),
/// packed 1/64 px LayoutUnit border widths [top | (bottom << 16), right | (left << 16)].
pub const INLINE_BOX: u32 = 11;
/// Positioned inline text fragment inside a laid-out text paragraph. A host that draws in snapped frames gets `xywh` and
/// the baseline from the corner of the content box, and adds the top and left insets of the text when it draws. Every
/// other host gets them in paragraph-view coords.
/// Flags: run index (0..15), rtl bit (bit 16), core-positioned ellipsis fragment bit (bit 17).
/// When bit 17 is set, hosts draw `"…"` at `xywh`/`baseline` using `run`'s font/color.
/// Payload: baseline, ascent, descent (f32 bits), utf8_start, utf8_end, utf16_start, utf16_end, line_index.
pub const INLINE_TEXT: u32 = 12;
/// Companion per-side border item immediately following `INLINE_BOX` when bit 18 is set
/// (distinct per-side border colors or per-side border styles).
/// Flags: four per-side border styles `[top, right, bottom, left]` as LE bytes.
/// Payload: `[color_top, color_right, color_bottom, color_left, width_top..width_left (f32 bits)]`.
pub const INLINE_BOX_BORDER: u32 = 13;
/// Where the sides of a rounded solid border meet when they differ in color. For the last
/// `INLINE_BOX` before it, or for the border of the view itself when there is none before it.
/// Payload: for each corner, clockwise from the top left, how far the line between its two sides goes
/// beyond the corner of the padding box, x and y, both towards the middle (f32 bits).
pub const BORDER_JOINS: u32 = 14;

/// Pack a non-negative logical width (px) into a 16-bit 1/64 px LayoutUnit (max 1023.98 px).
#[inline]
pub fn pack_layout_unit(px: f32) -> u16 {
    if !px.is_finite() || px <= 0.0 {
        return 0;
    }
    (px * 64.0).round().clamp(0.0, u16::MAX as f32) as u16
}

/// Unpack a 16-bit 1/64 px LayoutUnit back to logical px.
#[inline]
pub fn unpack_layout_unit(units: u16) -> f32 {
    units as f32 / 64.0
}

#[inline]
pub fn pack_width_pair(a: f32, b: f32) -> u32 {
    u32::from(pack_layout_unit(a)) | (u32::from(pack_layout_unit(b)) << 16)
}

#[inline]
pub fn unpack_width_pair(word: u32) -> (f32, f32) {
    (
        unpack_layout_unit((word & 0xffff) as u16),
        unpack_layout_unit((word >> 16) as u16),
    )
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PaintItem {
    pub tag: u32,
    pub flags: u32,
    pub node_id: [u32; 2],
    pub xywh: [f32; 4],
    pub payload: [u32; 8],
}

const _: () = {
    assert!(size_of::<PaintItem>() == 64 && align_of::<PaintItem>() == 4);
    assert!(offset_of!(PaintItem, tag) == 0);
    assert!(offset_of!(PaintItem, flags) == 4);
    assert!(offset_of!(PaintItem, node_id) == 8);
    assert!(offset_of!(PaintItem, xywh) == 16);
    assert!(offset_of!(PaintItem, payload) == 32);
};

/// Item count zero updates only the retained subtree properties.
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct PaintSpan {
    pub count: u32,
    pub content_bytes: u32,
    pub flat: bool,
}

impl PaintSpan {
    pub fn words(self) -> Option<usize> {
        if self.content_bytes % 4 != 0 {
            return None;
        }
        let bytes = self.count.checked_mul(64)?.checked_add(self.content_bytes)?;
        (bytes <= i32::MAX as u32).then_some(bytes as usize / 4)
    }

    /// Immutable counterpart to split for hosts that retain their final arena.
    pub fn split_ref(self, words: &[u32]) -> Option<(&[PaintItem], &[u32])> {
        if words.len() != self.words()? {
            return None;
        }
        let (items, content) = words.split_at(self.count as usize * 16);
        // SAFETY: PaintItem is 16 aligned words with no invalid bit patterns.
        let items = unsafe { std::slice::from_raw_parts(items.as_ptr().cast(), self.count as usize) };
        Some((items, content))
    }

    pub fn split(self, words: &mut [u32]) -> Option<(&mut [PaintItem], &mut [u32])> {
        if words.len() != self.words()? {
            return None;
        }
        let (items, content) = words.split_at_mut(self.count as usize * 16);
        // SAFETY: exact length and alignment checked above. Every bit pattern
        // is valid for u32 and f32. The two mutable slices never overlap.
        let items = unsafe { std::slice::from_raw_parts_mut(items.as_mut_ptr().cast(), self.count as usize) };
        Some((items, content))
    }
}

impl PaintItem {
    pub fn stops<'a>(&self, content: &'a [u32]) -> Option<&'a [u32]> {
        let [offset, count] = [self.payload[4], self.payload[5]];
        if offset % 4 != 0 {
            return None;
        }
        let end = offset.checked_add(count.checked_mul(8)?)?;
        content.get(offset as usize / 4..end as usize / 4)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_unit_packing_preserves_fractional_widths_and_clamps_invalid() {
        for v in [0.0f32, 0.25, 0.5, 1.0, 1.5, 2.0, 3.0, 12.75, 100.0] {
            let packed = pack_layout_unit(v);
            assert_eq!(unpack_layout_unit(packed), v);
        }
        assert_eq!(pack_layout_unit(-1.0), 0);
        assert_eq!(pack_layout_unit(f32::NAN), 0);
        assert_eq!(unpack_width_pair(pack_width_pair(1.5, 2.25)), (1.5, 2.25));
    }
}
