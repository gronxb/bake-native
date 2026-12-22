//! Paint shared `INLINE_BOX` commands (inline pills, highlights, tags, dots, code badges)
//! inside a laid-out text paragraph.

use std::cell::RefCell;
use std::rc::Rc;

use gpui::{App, BorderStyle, Bounds, Corners, Edges, Pixels, Window, point, px, quad, size};

use crate::images::SvgImageCache;
use crate::scene::{InlineBoxRecord, PaintRecord};

use super::box_paint::{paint_per_side_borders, paint_with_opacity, resolve_box_color};
use super::geometry::{argb_to_hsla, border_only_quad_bg, snapped_box};

pub(super) fn paint_inline_boxes(
    rec: &PaintRecord,
    bounds: Bounds<Pixels>,
    inline_boxes: &[InlineBoxRecord],
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    if inline_boxes.is_empty() {
        return;
    }
    let scale = window.scale_factor();
    for bx in inline_boxes {
        if bx.frame.w <= 0.0 || bx.frame.h <= 0.0 {
            continue;
        }
        let eff_opacity = (rec.opacity * bx.opacity).clamp(0.0, 1.0);
        if eff_opacity <= 0.001 {
            continue;
        }
        let raw_bounds = Bounds::new(
            bounds.origin + point(px(bx.frame.x), px(bx.frame.y)),
            size(px(bx.frame.w), px(bx.frame.h)),
        );
        let box_bounds = snapped_box(raw_bounds, scale);
        let has_bg = (bx.bg_argb >> 24) > 0;
        let has_border = bx.border_style != 3
            && (bx.border_argb >> 24) > 0
            && bx.border_widths.iter().any(|&w| w > 0.0);
        if !has_bg && !has_border {
            continue;
        }
        let has_radii = bx.radii.iter().any(|&r| r > 0.0);
        // Use the Chromium-matched rounded box rasterizer when solid + rounded.
        let painted_rounded = has_radii
            && bx.border_style == 0
            && !bx.border_is_ring
            && !rec.opacity_group_has_ancestor_bg
            && svg_cache
                .borrow_mut()
                .decorations
                .get(
                    crate::decorations::Decoration::Rounded {
                        radii: bx.radii,
                        widths: if has_border { bx.border_widths } else { [0.0; 4] },
                        border: if has_border { bx.border_argb } else { 0 },
                        background: bx.bg_argb,
                        padding_clip: bx.background_clip == 1 && has_border,
                        sub_x: 0,
                        sub_y: 0,
                    },
                    box_bounds.size.width.into(),
                    box_bounds.size.height.into(),
                    scale,
                )
                .is_some_and(|image| {
                    let mut ok = false;
                    paint_with_opacity(eff_opacity, box_bounds, window, cx, |window, _cx| {
                        ok = window
                            .paint_image(box_bounds, Corners::all(px(0.0)), image, 0, false)
                            .is_ok();
                    });
                    ok
                });
        if painted_rounded {
            continue;
        }

        let corners = Corners {
            top_left: px(bx.radii[0]),
            top_right: px(bx.radii[1]),
            bottom_right: px(bx.radii[2]),
            bottom_left: px(bx.radii[3]),
        };
        let bstyle = match bx.border_style {
            1 | 2 => BorderStyle::Dashed,
            _ => BorderStyle::Solid,
        };
        let box_color = |argb: u32| {
            if (bx.opacity - 1.0).abs() < 1e-3 {
                resolve_box_color(rec, argb)
            } else {
                argb_to_hsla(argb, eff_opacity)
            }
        };
        let bg = if has_bg {
            box_color(bx.bg_argb)
        } else {
            gpui::transparent_black()
        };
        let bc = if has_border {
            box_color(bx.border_argb)
        } else {
            gpui::transparent_black()
        };
        let borders = Edges {
            top: px(bx.border_widths[0]),
            right: px(bx.border_widths[1]),
            bottom: px(bx.border_widths[2]),
            left: px(bx.border_widths[3]),
        };
        if has_border && !has_radii && bx.border_widths.iter().any(|&w| w != bx.border_widths[0]) {
            if has_bg {
                window.paint_quad(quad(
                    box_bounds,
                    corners,
                    bg,
                    Edges::all(px(0.0)),
                    gpui::transparent_black(),
                    bstyle,
                ));
            }
            paint_per_side_borders(
                box_bounds,
                bx.border_widths,
                [bx.border_argb; 4],
                [bx.border_style; 4],
                &box_color,
                window,
            );
        } else {
            let fill = if has_bg { bg } else { border_only_quad_bg(bc) };
            window.paint_quad(quad(
                box_bounds,
                corners,
                fill,
                if has_border { borders } else { Edges::all(px(0.0)) },
                if has_border { bc } else { gpui::transparent_black() },
                bstyle,
            ));
        }
    }
}
