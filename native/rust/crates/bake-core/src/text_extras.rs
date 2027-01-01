//! Shared CSS text typography and placeholder helpers used by all native hosts
//! (`bake-abi` Apple/UIKit, `bake-host-android`, and `bake-host-gpui`).

use bake_css::{ColorScheme, ComputedStyle, CssShadow, CssTextShadows, Length, Rgba, parse_color_with_current};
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

/// The `text-shadow` that `node` inherits, as its style has it. To draw it, use [`text_shadows`]: that has the color
/// of the text. A text run has no style of its own, so it takes the nearest one, and that has inherited the property:
/// an empty list there is `none`.
///
/// # Safety
/// The ancestor chain of `node` must be valid pointers (or null).
pub unsafe fn inherited_text_shadow(node: &Node) -> &[CssShadow] {
    nearest_text_shadow(node).map_or(&[], |shadows| shadows)
}

/// The `text-shadow` of `node`'s text for a host that draws with the text color itself: each layer, and the share of
/// the text color's alpha when it has no color of its own. It stays the same when only the text color changes.
///
/// # Safety
/// The ancestor chain of `node` must be valid pointers (or null).
pub unsafe fn text_shadow_layers(node: &Node) -> impl Iterator<Item = (CssShadow, Option<f64>)> + '_ {
    nearest_text_shadow(node).into_iter().flat_map(CssTextShadows::layers)
}

/// The color field of a layer in the text that a host reads: `0xAARRGGBB` in decimal, or `c` and the share of the text
/// color's alpha (`c1` is the text color itself).
pub fn write_shadow_color(out: &mut String, layer: &CssShadow, share: Option<f64>) {
    use std::fmt::Write;
    let _ = match share {
        Some(share) => write!(out, "c{share}"),
        None => write!(out, "{}", rgba_to_argb_u32(layer.color)),
    };
}

/// The layers that a text with the color `argb` is drawn with. A layer without a color has the color that the text has
/// now, also from an inline style or half way through a transition.
pub fn text_shadows(shadows: &CssTextShadows, argb: u32) -> impl DoubleEndedIterator<Item = CssShadow> + Clone + '_ {
    shadows.in_color(argb_u32_to_rgba(argb))
}

/// The `text-shadow` that `node` inherits, with the mark of each layer that takes the color of the text it is drawn for.
///
/// # Safety
/// The ancestor chain of `node` must be valid pointers (or null).
pub unsafe fn nearest_text_shadow(node: &Node) -> Option<&CssTextShadows> {
    std::iter::successors(Some(node), |n| n.parent.as_ref())
        .find_map(|n| n.css_computed.as_deref())
        .map(|style| &style.fx.text_shadow)
}

fn argb_u32_to_rgba(argb: u32) -> Rgba {
    let byte = |shift: u32| f64::from((argb >> shift) & 0xFF);
    Rgba::from_u8(byte(16), byte(8), byte(0), byte(24) / 255.0)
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
    let current = argb_u32_to_rgba(current);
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

    // `tests/text_lines.rs` holds both lines to the rows Chromium drew.
    #[test]
    fn a_text_keeps_its_lines_when_a_scale_was_multiplied_in() {
        // A display at 120 %. 30 device px is a size whose line is thinner by a whole px when 30 arrives as a little less.
        let scale = 1.2_f32;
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
