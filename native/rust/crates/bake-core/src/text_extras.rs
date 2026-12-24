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

/// Computes the Chromium-exact underline `(top_px, thickness_px)` in CSS px for an alphabetic
/// `baseline_y`, `font_size`, and optional explicit `text-underline-offset` (from `resolve_underline_offset`).
///
/// Matches `docs/design/text-underline.md` and Chromium's `TextDecorationOffset`:
/// - `T = max(1, font_size / 10)`
/// - `height = max(1, floor(T))`
/// - `gap = explicit_offset.unwrap_or_else(|| max(1, ceil(T / 2)))`
/// - `top = floor(baseline_y + gap + 0.5)`
#[inline]
pub fn compute_underline_rect(
    baseline_y: f32,
    font_size: f32,
    explicit_offset: Option<f32>,
) -> (f32, f32) {
    let t = (font_size / 10.0).max(1.0);
    let height = t.floor().max(1.0);
    let gap = explicit_offset.unwrap_or_else(|| (t / 2.0).ceil().max(1.0));
    let top = (baseline_y + gap + 0.5).floor();
    (top, height)
}

/// Computes the Chromium-exact line-through `(top_px, thickness_px)` in CSS px for an alphabetic `baseline_y`,
/// `font_size`, and the `ascent` that placed that baseline. Every host draws these numbers.
///
/// Matches `docs/design/text-line-through.md` (Chromium's `ComputeLineThroughLineData` and `SnapYAxis`):
/// - `T = max(1, font_size / 10)`
/// - `height = max(1, floor(T))`
/// - `top = floor(round(baseline_y - ascent) + 2 * ascent / 3 - T / 2 + 0.5)`
///
/// A host divides device px by its density, so 30 can arrive as 29.999998. Blink's layout unit, 1/64 px, takes that away.
#[inline]
pub fn compute_line_through_rect(baseline_y: f32, font_size: f32, ascent: f32) -> (f32, f32) {
    let unit = |v: f32| (v * 64.0).round() / 64.0;
    let ascent = unit(ascent);
    let t = (unit(font_size) / 10.0).max(1.0);
    let box_top = (unit(baseline_y) - ascent + 0.5).floor();
    (box_top + (2.0 * ascent / 3.0 - t / 2.0 + 0.5).floor(), t.floor())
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

    #[test]
    fn computes_chromium_exact_underline_rects() {
        // Matches Chromium 159 measurements for 16px and 24px.
        assert_eq!(compute_underline_rect(39.0, 16.0, None), (40.0, 1.0));
        assert_eq!(compute_underline_rect(119.0, 16.0, Some(0.0)), (119.0, 1.0));
        assert_eq!(compute_underline_rect(279.0, 16.0, Some(3.0)), (282.0, 1.0));
        assert_eq!(compute_underline_rect(359.0, 16.0, Some(4.0)), (363.0, 1.0));

        assert_eq!(compute_underline_rect(48.0, 24.0, None), (50.0, 2.0));
        assert_eq!(compute_underline_rect(168.0, 24.0, Some(3.0)), (171.0, 2.0));
        assert_eq!(compute_underline_rect(228.0, 24.0, Some(-2.0)), (226.0, 2.0));
        assert_eq!(compute_underline_rect(288.0, 24.0, Some(6.0)), (294.0, 2.0));
    }

    // The next three follow the rule that Chromium 159 confirmed in 114 of 114 lines
    // (`underline-probe.ts line-through`, docs/design/text-line-through.md).
    #[test]
    fn a_line_through_grows_with_the_font_and_hangs_from_its_ascent() {
        // (font size, ascent) -> (top, thickness) for a baseline at 100.
        for (font_size, ascent, want) in [
            (8.0, 7.0, (97.0, 1.0)),
            (10.0, 10.0, (96.0, 1.0)),
            (12.0, 11.0, (96.0, 1.0)),
            (16.0, 15.0, (94.0, 1.0)),
            (20.0, 19.0, (93.0, 2.0)),
            (24.0, 22.0, (91.0, 2.0)),
            (32.0, 30.0, (88.0, 3.0)),
            (40.0, 37.0, (86.0, 4.0)),
            (48.0, 45.0, (83.0, 4.0)),
        ] {
            assert_eq!(compute_line_through_rect(100.0, font_size, ascent), want, "{font_size}px");
        }
    }

    #[test]
    fn a_line_through_follows_the_ascent_of_the_font_at_the_same_size() {
        // Ahem: ascent 0.8 of the size.
        assert_eq!(compute_line_through_rect(100.0, 40.0, 32.0), (87.0, 4.0));
        assert_eq!(compute_line_through_rect(100.0, 40.0, 44.0), (83.0, 4.0));
    }

    #[test]
    fn a_line_through_starts_from_the_rounded_top_of_its_text() {
        // Without that rounding the first would be at 95.
        assert_eq!(compute_line_through_rect(100.4, 16.0, 15.0), (94.0, 1.0));
        assert_eq!(compute_line_through_rect(100.5, 16.0, 15.0), (95.0, 1.0));
    }

    #[test]
    fn a_line_through_keeps_its_thickness_when_a_density_was_divided_out() {
        let density = 172.0_f32 / 160.0;
        let size = 30.0 * density / density;
        assert!(size < 30.0, "the case: {size}");
        assert_eq!(compute_line_through_rect(100.0, size, 28.0), (89.0, 3.0));
    }

    #[test]
    fn converts_rgba_to_argb_with_clamping() {
        assert_eq!(rgba_to_argb_u32(Rgba::new(1.0, 0.0, 0.0, 1.0)), 0xFFFF_0000);
        assert_eq!(rgba_to_argb_u32(Rgba::new(0.0, 0.0, 0.0, 0.5)), 0x8000_0000);
        assert_eq!(rgba_to_argb_u32(Rgba::new(-1.0, 2.0, 0.0, 1.5)), 0xFF00_FF00);
    }
}
