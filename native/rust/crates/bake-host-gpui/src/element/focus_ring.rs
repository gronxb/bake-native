//! The focus ring as quads: the core's lines, each as the border of a quad.

use bake_core::paint_effects::{focus_ring, focus_ring_colors};
use gpui::{Bounds, Corners, Pixels, point, px, size};

/// An authored outline already marks the field. An omitted color uses currentColor.
pub(super) fn needs_field_ring(fx: &bake_css::EffectsStyle, text_color: u32, painted_effects: bool) -> bool {
    !painted_effects
        || fx.outline_style == bake_css::CssOutlineStyle::None
        || fx.outline_width <= 0.0
        || fx.outline_color.map_or(text_color >> 24 == 0, |color| color.a <= 0.0)
}

/// One line of the ring: a quad that has only a border.
pub(super) struct RingQuad {
    pub bounds: Bounds<Pixels>,
    pub corners: Corners<Pixels>,
    pub width: Pixels,
    pub argb: u32,
}

/// The ring around `snapped`, a box on whole device px, back to front.
pub(super) fn focus_ring_quads(
    snapped: Bounds<Pixels>,
    radii: [f32; 4],
    border_widths: [f32; 4],
    outline_offset: f32,
    scale: f32,
    windows: bool,
    dark: bool,
) -> impl Iterator<Item = RingQuad> {
    let [w, h] = [f32::from(snapped.size.width), f32::from(snapped.size.height)];
    focus_ring(radii, border_widths, outline_offset, scale, focus_ring_colors(windows, dark))
        .into_iter()
        .filter(move |line| line.has_room_in([w * scale, h * scale]))
        .map(move |line| {
            let half = line.width / 2.0;
            let out = (line.outset + half) / scale;
            let [top_left, top_right, bottom_right, bottom_left] = line.radii.map(|r| px((r + half) / scale));
            RingQuad {
                bounds: Bounds {
                    origin: point(snapped.origin.x - px(out), snapped.origin.y - px(out)),
                    size: size(px(w + 2.0 * out), px(h + 2.0 * out)),
                },
                corners: Corners { top_left, top_right, bottom_right, bottom_left },
                width: px(line.width / scale),
                argb: line.argb,
            }
        })
}

#[cfg(test)]
#[path = "../../../bake-core/src/paint_effects/focus_ring_chromium.rs"]
mod chromium;

#[cfg(test)]
mod tests {
    use super::chromium::{BOX, cases};
    use super::*;

    #[test]
    fn tab_indicator_yields_to_visible_field_outlines() {
        let mut effects = bake_css::Rare::<bake_css::EffectsStyle>::new();
        let fx = effects.write();
        let black = 0xff00_0000;
        assert!(needs_field_ring(fx, black, true));
        fx.outline_width = 2.0;
        fx.outline_style = bake_css::CssOutlineStyle::Solid;
        assert!(!needs_field_ring(fx, black, true));
        assert!(needs_field_ring(fx, 0, true));
        fx.outline_color = Some(bake_css::Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 });
        assert!(!needs_field_ring(fx, 0, true));
        // A dashed border prevents the effects pass from drawing this outline.
        assert!(needs_field_ring(fx, black, false));
        fx.outline_color.as_mut().unwrap().a = 0.0;
        assert!(needs_field_ring(fx, black, true));
    }

    /// What GPUI's quad shader covers of the pixel at (`x`, `y`) device px from the box, for a border on all sides.
    fn covered(quad: &RingQuad, scale: f32, x: i32, y: i32) -> f32 {
        let half = f32::from(quad.bounds.size.width) * scale / 2.0;
        let middle = f32::from(quad.bounds.origin.x) * scale + half;
        let width = f32::from(quad.width) * scale;
        let radius = (f32::from(quad.corners.top_left) * scale).min(half);
        let from_middle = |at: i32| (at as f32 + 0.5 - middle).abs();
        let (x, y) = (from_middle(x) - half, from_middle(y) - half);
        // The quad has no fragment for a pixel whose center is outside its bounds.
        if x >= 0.0 || y >= 0.0 {
            return 0.0;
        }
        let (corner_x, corner_y) = (x + radius, y + radius);
        let round = corner_x > 0.0 && corner_y > 0.0;
        let outer = if round { corner_x.hypot(corner_y) - radius } else { x.max(y) };
        let inner = if !round {
            -(x + width).max(y + width)
        } else if x + width > 0.0 || y + width > 0.0 {
            -1.0
        } else {
            -(outer + width)
        };
        (0.5 - inner.max(outer)).clamp(0.0, 1.0)
    }

    fn channels(argb: u32) -> [f32; 4] {
        let [a, r, g, b] = argb.to_be_bytes().map(f32::from);
        [r, g, b, a]
    }

    #[test]
    fn the_quads_of_the_focus_ring_have_chromiums_pixels() {
        let wrong: Vec<String> = cases()
            .iter()
            .filter_map(|case| {
                let bounds = Bounds { origin: point(px(0.0), px(0.0)), size: size(px(BOX), px(BOX)) };
                let (radii, borders) = ([case.radius; 4], [case.border; 4]);
                let quads: Vec<RingQuad> =
                    focus_ring_quads(bounds, radii, borders, case.offset, case.scale, false, false).collect();
                let off = case.difference(|x, y| {
                    quads.iter().fold([0.0; 4], |below, quad| {
                        let (part, color) = (covered(quad, case.scale, x, y), channels(quad.argb));
                        std::array::from_fn(|i| below[i] * (1.0 - part) + color[i] * part)
                    })
                });
                // The shader smooths a corner in its own way: up to 39. Where the ring ends in a part of a device
                // pixel, the quad leaves that pixel out, of which Chromium covers a quarter: 64.
                let allowed = if matches!(case.scale, 1.5 | 2.625) { 65.0 } else { 40.0 };
                (off > allowed).then(|| format!("{}: {off:.0}", case.name))
            })
            .collect();
        assert!(wrong.is_empty(), "largest difference in a channel:\n{}", wrong.join("\n"));
    }

    #[test]
    fn the_focus_ring_has_the_colors_of_the_system_and_the_color_scheme() {
        let bounds = Bounds { origin: point(px(0.0), px(0.0)), size: size(px(BOX), px(BOX)) };
        let colors = |windows, dark| {
            let quads = focus_ring_quads(bounds, [0.0; 4], [0.0; 4], 0.0, 1.0, windows, dark);
            quads.map(|quad| quad.argb).collect::<Vec<u32>>()
        };
        assert_eq!(colors(false, false), [0xFFFF_FFFF, 0xFF00_5FCC]);
        assert_eq!(colors(false, true), [0xFFFF_FFFF, 0xFF00_5FCC]);
        // Chromium 159 on Windows 11, a focused element with `color-scheme: light dark`.
        assert_eq!(colors(true, false), [0xFFFF_FFFF, 0xFF10_1010]);
        assert_eq!(colors(true, true), [0xFF10_1010, 0xFFEE_EEEE]);
    }
}
