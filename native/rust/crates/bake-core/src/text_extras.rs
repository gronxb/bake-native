//! Shared CSS text typography and placeholder helpers used by all native hosts
//! (`bake-abi` Apple/UIKit, `bake-host-android`, and `bake-host-gpui`).

use bake_css::{Length, Rgba};

use crate::node::Node;

/// Converts CSS `Rgba` (`0.0..=1.0` channels) into packed `0xAARRGGBB`.
#[inline]
pub fn rgba_to_argb_u32(c: Rgba) -> u32 {
    let a = (c.a.clamp(0.0, 1.0) * 255.0).round() as u32;
    let r = (c.r.clamp(0.0, 1.0) * 255.0).round() as u32;
    let g = (c.g.clamp(0.0, 1.0) * 255.0).round() as u32;
    let b = (c.b.clamp(0.0, 1.0) * 255.0).round() as u32;
    (a << 24) | (r << 16) | (g << 8) | b
}

/// Resolves CSS `text-underline-offset` (`auto | <length> | <percentage>`) against `font_size` in CSS px.
/// Returns `None` for `auto` and `Some(offset_px)` for an explicit offset relative to the alphabetic baseline.
#[inline]
pub fn resolve_underline_offset(offset: Length, font_size: f32) -> Option<f32> {
    match offset {
        Length::Auto | Length::None => None,
        Length::Px(px) => Some(px as f32),
        Length::Percent(pct) => Some((pct as f32 / 100.0) * font_size),
        Length::Calc { px, percent } => Some(px as f32 + (percent as f32 / 100.0) * font_size),
        Length::Math(id) => Some(id.eval(f64::from(font_size)) as f32),
    }
}

/// Where the lines of `text-decoration` go for one line of text, in whole device px, y down.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DecorationLines {
    pub underline_top: i32,
    pub line_through_top: i32,
    /// The same for both.
    pub thickness: i32,
}

/// The rows on which Chromium draws an underline and a line-through (docs/design/text-underline.md). Every host draws these.
///
/// `baseline`, `font_size` and `ascent` are device px, `ascent` the one that placed the baseline. `underline_offset` is
/// CSS px, as the style has it, and `None` for `auto`. `scale` is device px per CSS px.
///
/// A host may come from CSS px, so 30 can arrive as 29.999998. Blink's layout unit, 1/64 px, takes that away.
pub fn decoration_lines(baseline: f32, font_size: f32, ascent: f32, underline_offset: Option<f32>, scale: f32) -> DecorationLines {
    let unit = |v: f32| (v * 64.0).round() / 64.0;
    let ascent = unit(ascent);
    let thickness = (unit(font_size) / 10.0).max(1.0);
    let box_top = (unit(baseline) - ascent + 0.5).floor();
    let gap = match underline_offset {
        // C's `roundf`, as in Chromium: a half goes away from zero, also above the baseline.
        Some(offset) => (offset * scale).round(),
        None => (thickness / 2.0).ceil(),
    };
    DecorationLines {
        underline_top: (box_top + ascent.round() + gap) as i32,
        line_through_top: (box_top + (2.0 * ascent / 3.0 - thickness / 2.0 + 0.5).floor()) as i32,
        thickness: thickness as i32,
    }
}

/// Resolves the inherited CSS `text-underline-offset` for `node` in CSS px (`None` == `auto`).
///
/// # Safety
/// `node` and its ancestor chain must be valid pointers (or null).
pub unsafe fn inherited_underline_offset(node: *const Node) -> Option<f32> {
    if node.is_null() {
        return None;
    }
    let font_size = (*node).computed.inherited.font_size;
    let mut cur = node;
    while !cur.is_null() {
        let n = &*cur;
        if let Some(cs) = n.css_computed.as_deref() {
            return resolve_underline_offset(cs.c1.text_underline_offset, font_size);
        }
        cur = n.parent;
    }
    None
}

/// Returns the inherited CSS `font-variant-numeric` bitmask (`0` == `normal`) for `node`.
///
/// # Safety
/// `node` and its ancestor chain must be valid pointers (or null).
pub unsafe fn inherited_font_variant_numeric(node: *const Node) -> u8 {
    let mut cur = node;
    while !cur.is_null() {
        let n = &*cur;
        if let Some(cs) = n.css_computed.as_deref() {
            return cs.c1.font_variant_numeric.bits();
        }
        cur = n.parent;
    }
    0
}

/// Returns the resolved `::placeholder` text color (`0xAARRGGBB`) for an input/textarea node,
/// if a `::placeholder` CSS rule styled it.
///
/// # Safety
/// `node` must be a valid pointer (or null).
pub unsafe fn placeholder_color_argb(node: *const Node) -> Option<u32> {
    if node.is_null() {
        return None;
    }
    (*node).control.as_ref().and_then(|c| c.placeholder_color_argb)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_underline_offset_auto_px_percent_and_calc() {
        assert_eq!(resolve_underline_offset(Length::Auto, 16.0), None);
        assert_eq!(resolve_underline_offset(Length::Px(4.0), 16.0), Some(4.0));
        assert_eq!(resolve_underline_offset(Length::Px(-2.0), 16.0), Some(-2.0));
        assert_eq!(resolve_underline_offset(Length::Percent(25.0), 16.0), Some(4.0));
        assert_eq!(resolve_underline_offset(Length::Percent(25.0), 24.0), Some(6.0));
        assert_eq!(
            resolve_underline_offset(Length::Calc { px: 2.0, percent: 10.0 }, 20.0),
            Some(4.0)
        );
    }

    // `tests/text_lines.rs` holds both lines to the rows Chromium drew.
    #[test]
    fn a_text_keeps_its_lines_when_a_scale_was_multiplied_in() {
        let scale = 172.0_f32 / 160.0;
        let size = 30.0 / scale * scale;
        assert!(size < 30.0, "the case: {size}");
        assert_eq!(decoration_lines(100.0, size, 28.0, None, scale), decoration_lines(100.0, 30.0, 28.0, None, scale));
        assert_eq!(decoration_lines(100.0, size, 28.0, None, scale).thickness, 3);
    }

    #[test]
    fn converts_rgba_to_argb_with_clamping() {
        assert_eq!(rgba_to_argb_u32(Rgba::new(1.0, 0.0, 0.0, 1.0)), 0xFFFF_0000);
        assert_eq!(rgba_to_argb_u32(Rgba::new(0.0, 0.0, 0.0, 0.5)), 0x8000_0000);
        assert_eq!(rgba_to_argb_u32(Rgba::new(-1.0, 2.0, 0.0, 1.5)), 0xFF00_FF00);
    }
}
