//! Shared CSS text typography and placeholder helpers used by all native hosts
//! (`bake-abi` Apple/UIKit, `bake-host-android`, and `bake-host-gpui`).

use bake_css::{ColorScheme, ComputedStyle, CssShadow, Length, Rgba, parse_color_with_current};
use bake_host::FONT_SYNTHESIS_ALL;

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

/// CSS `font-synthesis` as the hosts get it: bit 0 allows a synthetic bold, bit 1 a synthetic slant.
#[inline]
pub fn font_synthesis_bits(style: &ComputedStyle) -> u8 {
    u8::from(style.font_synthesis_weight) | (u8::from(style.font_synthesis_style) << 1)
}

/// The inherited [`font_synthesis_bits`] of `node`.
///
/// # Safety
/// `node` and its ancestor chain must be valid pointers (or null).
pub unsafe fn inherited_font_synthesis(node: *const Node) -> u8 {
    std::iter::successors(node.as_ref(), |n| n.parent.as_ref())
        .find_map(|n| n.css_computed.as_deref())
        .map_or(FONT_SYNTHESIS_ALL, font_synthesis_bits)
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

/// The `text-shadow` that `node`'s text is drawn with. A text run has no style of its own, so it takes the
/// nearest one, and that has inherited the property: an empty list there is `none`.
///
/// # Safety
/// The ancestor chain of `node` must be valid pointers (or null).
pub unsafe fn inherited_text_shadow(node: &Node) -> &[CssShadow] {
    std::iter::successors(Some(node), |n| n.parent.as_ref())
        .find_map(|n| n.css_computed.as_deref())
        .map_or(&[] as &[CssShadow], |style| style.fx.text_shadow.as_slice())
}

/// The color a field's placeholder is drawn with (`0xAARRGGBB`): `placeholderTextColor` when it is a valid color,
/// else the `color` of an author's `::placeholder` rule, else the browser's default. The `opacity` of the rule
/// counts once, whichever color it is. `current` is the field's own text color.
pub fn resolve_placeholder_argb(
    placeholder_text_color: Option<&str>,
    rule: Option<&ComputedStyle>,
    current: u32,
    scheme: ColorScheme,
) -> u32 {
    let byte = |shift: u32| f64::from((current >> shift) & 0xFF);
    let current = Rgba::from_u8(byte(16), byte(8), byte(0), byte(24) / 255.0);
    let color = placeholder_text_color
        .and_then(|raw| parse_color_with_current(raw, current, scheme))
        .or_else(|| rule.filter(|r| r.declared.contains_key("color")).map(|r| r.color))
        .unwrap_or_else(bake_css::placeholder_color);
    let opacity = rule.map_or(1.0, |r| r.opacity);
    rgba_to_argb_u32(Rgba::new(color.r, color.g, color.b, (color.a * opacity).clamp(0.0, 1.0)))
}

/// The resolved color of the placeholder (`0xAARRGGBB`) of a `<input>` or `<textarea>`. None for other nodes.
///
/// # Safety
/// `node` must be a valid pointer (or null).
pub unsafe fn placeholder_color_argb(node: *const Node) -> Option<u32> {
    if node.is_null() {
        return None;
    }
    if (*node).kind != crate::tags::Tag::TextInput {
        return None;
    }
    (*node).control.as_ref().map(|c| c.placeholder_color_argb)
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

    #[test]
    fn converts_rgba_to_argb_with_clamping() {
        assert_eq!(rgba_to_argb_u32(Rgba::new(1.0, 0.0, 0.0, 1.0)), 0xFFFF_0000);
        assert_eq!(rgba_to_argb_u32(Rgba::new(0.0, 0.0, 0.0, 0.5)), 0x8000_0000);
        assert_eq!(rgba_to_argb_u32(Rgba::new(-1.0, 2.0, 0.0, 1.5)), 0xFF00_FF00);
    }
}
