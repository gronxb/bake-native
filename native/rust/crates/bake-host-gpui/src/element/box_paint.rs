//! Box surface, shadow/effects, background, border, ring, and focus-visible ring painting.

use std::cell::RefCell;
use std::rc::Rc;

use bake_core::paint_effects::replay::BorderPaint;
use bake_core::style::Transform2D;
use gpui::{
    App, Background, BorderStyle, Bounds, BoxShadow, Corners, Edges, Hsla, Interactivity,
    PathBuilder, Pixels, Point, Window, linear_color_stop, linear_gradient, point, px, quad, size,
};

use crate::images::SvgImageCache;
use crate::scene::{PaintContent, PaintRecord};

use super::focus_ring::focus_ring_quads;
use super::geometry::{
    argb_to_hsla, border_only_quad_bg, build_transformed_ellipse_rect_path,
    build_transformed_rect_path, preblend_argb_over_backdrop, ring_quad_bounds_and_corners,
    snapped_box, subpixel_rounded,
};
use super::media_chrome_paint::paint_bg_image;
use super::sided_box::paint_sided_box;

/// Whether the raster of a rounded box can draw this border: none at all, or one solid color.
/// The style of a border that is not visible says nothing, inline boxes send `none` (3) there.
fn raster_draws_border(border: &BorderPaint) -> bool {
    border.uniform.is_some() && (!border.visible || border.solid)
}

/// Paint GPUI primitives (`window.paint_image`, etc.) with hardware GPU opacity via
/// `Interactivity`'s `base_style.opacity`, avoiding per-frame CPU pixel re-rasterization and
/// GPU sprite-atlas re-uploads during `fade-in` / opacity animations.
pub(crate) fn paint_with_opacity(
    opacity: f32,
    bounds: Bounds<Pixels>,
    window: &mut Window,
    cx: &mut App,
    f: impl FnOnce(&mut Window, &mut App),
) {
    let op = opacity.clamp(0.0, 1.0);
    if op <= 0.001 {
        return;
    }
    if op >= 0.999 {
        f(window, cx);
        return;
    }
    let mut interactivity = Interactivity::new();
    interactivity.base_style.opacity = Some(op);
    interactivity.paint(None, None, bounds, None, window, cx, |_, window, cx| {
        f(window, cx);
    });
}

/// Paint CSS per-side borders when the four sides do not share one uniform color
/// (e.g. `border-top: 1px solid #ccc; border-left: 3px solid transparent;` or an accent left bar).
pub(super) fn paint_per_side_borders(
    bounds: Bounds<Pixels>,
    widths: [f32; 4],
    colors: [u32; 4],
    styles: [u8; 4],
    box_color: &impl Fn(u32) -> Hsla,
    window: &mut Window,
) {
    let bstyle = BorderStyle::Solid;
    let mut colors = colors;
    for i in 0..4 {
        if styles[i] == 3 {
            colors[i] = 0;
        } else if matches!(styles[i], 1 | 2) && widths[i] > 0. {
            let mut edge = [px(0.); 4];
            edge[i] = px(widths[i]);
            let [top, right, bottom, left] = edge;
            window.paint_quad(quad(
                bounds, Corners::all(px(0.)), gpui::transparent_black(),
                Edges { top, right, bottom, left }, box_color(colors[i]), BorderStyle::Dashed,
            ));
            colors[i] = 0;
        }
    }
    let x: f32 = bounds.origin.x.into();
    let y: f32 = bounds.origin.y.into();
    let w: f32 = bounds.size.width.into();
    let h: f32 = bounds.size.height.into();
    if w <= 0.0 || h <= 0.0 {
        return;
    }
    let [t, r, b, l] = widths.map(|v| v.max(0.0));
    let paint_trap = |window: &mut Window, pts: [(f32, f32); 4], color: Hsla| {
        let mut pb = PathBuilder::fill();
        pb.move_to(point(px(pts[0].0), px(pts[0].1)));
        pb.line_to(point(px(pts[1].0), px(pts[1].1)));
        pb.line_to(point(px(pts[2].0), px(pts[2].1)));
        pb.line_to(point(px(pts[3].0), px(pts[3].1)));
        pb.close();
        if let Ok(path) = pb.build() {
            window.paint_path(path, color);
        }
    };
    // Top
    if t > 0.0 && ((colors[0] >> 24) & 0xFF) > 0 {
        let c = box_color(colors[0]);
        if l == 0.0 && r == 0.0 {
            window.paint_quad(quad(
                Bounds::new(point(px(x), px(y)), size(px(w), px(t))),
                Corners::all(px(0.0)),
                c,
                Edges::all(px(0.0)),
                gpui::transparent_black(),
                bstyle,
            ));
        } else {
            paint_trap(window, [(x, y), (x + w, y), (x + w - r, y + t), (x + l, y + t)], c);
        }
    }
    // Right
    if r > 0.0 && ((colors[1] >> 24) & 0xFF) > 0 {
        let c = box_color(colors[1]);
        if t == 0.0 && b == 0.0 {
            window.paint_quad(quad(
                Bounds::new(point(px(x + w - r), px(y)), size(px(r), px(h))),
                Corners::all(px(0.0)),
                c,
                Edges::all(px(0.0)),
                gpui::transparent_black(),
                bstyle,
            ));
        } else {
            paint_trap(window, [(x + w, y), (x + w, y + h), (x + w - r, y + h - b), (x + w - r, y + t)], c);
        }
    }
    // Bottom
    if b > 0.0 && ((colors[2] >> 24) & 0xFF) > 0 {
        let c = box_color(colors[2]);
        if l == 0.0 && r == 0.0 {
            window.paint_quad(quad(
                Bounds::new(point(px(x), px(y + h - b)), size(px(w), px(b))),
                Corners::all(px(0.0)),
                c,
                Edges::all(px(0.0)),
                gpui::transparent_black(),
                bstyle,
            ));
        } else {
            paint_trap(window, [(x + w, y + h), (x, y + h), (x + l, y + h - b), (x + w - r, y + h - b)], c);
        }
    }
    // Left
    if l > 0.0 && ((colors[3] >> 24) & 0xFF) > 0 {
        let c = box_color(colors[3]);
        if t == 0.0 && b == 0.0 {
            window.paint_quad(quad(
                Bounds::new(point(px(x), px(y)), size(px(l), px(h))),
                Corners::all(px(0.0)),
                c,
                Edges::all(px(0.0)),
                gpui::transparent_black(),
                bstyle,
            ));
        } else {
            paint_trap(window, [(x, y + h), (x, y), (x + l, y + t), (x + l, y + h - b)], c);
        }
    }
}

/// Paint the borders of a box whose sides do not share one color, over what is already there.
fn paint_own_side_borders(
    rec: &PaintRecord,
    bounds: Bounds<Pixels>,
    box_color: &impl Fn(u32) -> Hsla,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let rounded = rec
        .sided_box(0)
        .is_some_and(|shape| paint_sided_box(rec, shape, bounds, [0; 2], svg_cache, window, cx));
    if !rounded {
        paint_per_side_borders(
            bounds, rec.border_widths, rec.border_colors, rec.border_styles, box_color, window,
        );
    }
}

pub(super) struct BoxSurfaceState {
    pub painted_effects: bool,
    pub has_bg: bool,
    pub has_border: bool,
    pub has_media_layer: bool,
    pub uniform_border: Option<u32>,
    pub bc: Hsla,
    pub borders: Edges<Pixels>,
    pub bstyle: BorderStyle,
}

#[inline]
pub(super) fn resolve_box_color(rec: &PaintRecord, argb: u32) -> Hsla {
    if rec.opacity_group_has_ancestor_bg {
        if let Some(grp) = rec.opacity_group {
            return argb_to_hsla(
                preblend_argb_over_backdrop(argb, grp.backdrop_argb, grp.group_opacity),
                grp.inner_opacity,
            );
        }
    }
    argb_to_hsla(argb, rec.opacity)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn paint_box_surface(
    rec: &PaintRecord,
    general_xform: bool,
    origin: Point<Pixels>,
    content_bounds: Bounds<Pixels>,
    bounds: Bounds<Pixels>,
    clamped_r: [f32; 4],
    corners: Corners<Pixels>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) -> BoxSurfaceState {
    // Rasterize multiple and inset box shadows and outlines together.
    let uniform_border = rec.border.uniform;
    let has_media_for_fx = rec.bg_image.is_some() || matches!(rec.content, PaintContent::Image { .. });
    let painted_effects = !general_xform
        && !has_media_for_fx
        && raster_draws_border(&rec.border)
        && !rec.opacity_group_has_ancestor_bg
        && crate::effects::has_box_effects(&rec.css_effects, rec.border_is_ring)
        && {
            let scale = window.scale_factor();
            let fx_src = if rec.subpixel_transform { content_bounds } else { bounds };
            let bw: f32 = fx_src.size.width.into();
            let bh: f32 = fx_src.size.height.into();
            let [ot, or, ob, ol] = crate::effects::effects_outsets(&rec.css_effects, scale);
            let real_border = rec.border.visible && !rec.border_is_ring;
            let spec = crate::effects::BoxEffectSpec {
                w: bw,
                h: bh,
                radii: clamped_r,
                border_widths: rec.border.origin,
                border_color: if real_border { uniform_border.unwrap_or(0) } else { 0 },
                bg_argb: rec.bg_argb,
                text_color_argb: rec.text_color_argb,
                background_clip: rec.background_clip,
                css_background: rec.css_background.clone(),
                css_effects: rec.css_effects.clone(),
                ua_focus_ring: false,
            };
            let raw_fx_bounds = Bounds {
                origin: point(fx_src.origin.x - px(ol), fx_src.origin.y - px(ot)),
                size: size(px(bw + ol + or), px(bh + ot + ob)),
            };
            let (fx_bounds, fx_sx, fx_sy) = if rec.subpixel_transform {
                subpixel_rounded(raw_fx_bounds, scale)
            } else {
                (raw_fx_bounds, 0, 0)
            };
            svg_cache
                .borrow_mut()
                .decorations
                .get(
                    crate::decorations::Decoration::Effects(Box::new(spec), fx_sx, fx_sy),
                    fx_bounds.size.width.into(),
                    fx_bounds.size.height.into(),
                    scale,
                )
                .is_some_and(|image| {
                    let mut ok = false;
                    paint_with_opacity(rec.opacity, fx_bounds, window, cx, |window, _cx| {
                        ok = window
                            .paint_image(fx_bounds, Corners::all(px(0.0)), image, 0, false)
                            .is_ok();
                    });
                    ok
                })
        };

    if !painted_effects && !rec.shadow_inset && rec.shadow.color_argb >> 24 != 0 {
        let shadow = BoxShadow {
            color: argb_to_hsla(rec.shadow.color_argb, rec.opacity),
            offset: point(px(rec.shadow.offset_x), px(rec.shadow.offset_y)),
            blur_radius: px(rec.shadow.radius),
            spread_radius: px(rec.shadow_spread),
        };
        window.paint_shadows(bounds, corners, &[shadow]);
    }

    // 2. Background (solid or CSS linear-gradient) + borders
    let gradient_image = !painted_effects && !general_xform && crate::gradients::needs_image(&rec.css_background);
    let has_grad = !painted_effects && !gradient_image && rec.gradient.is_active();
    let has_bg = !painted_effects && !gradient_image && (has_grad || ((rec.bg_argb >> 24) & 0xFF) > 0);
    let padding_box = rec.border.padding
        .or_else(|| rec.elliptical_radii().map(|r| ([0.; 4], r)));
    let has_border = !painted_effects && rec.border.visible;
    let has_media_layer = gradient_image
        || rec.bg_image.is_some()
        || matches!(rec.content, PaintContent::Image { .. });
    let borders = Edges {
        top: px(rec.border_widths[0]),
        right: px(rec.border_widths[1]),
        bottom: px(rec.border_widths[2]),
        left: px(rec.border_widths[3]),
    };
    let bstyle = match rec.border_styles[0] {
        1 | 2 if !rec.border.solid => BorderStyle::Dashed,
        _ => BorderStyle::Solid,
    };
    let box_color = |argb: u32| -> Hsla { resolve_box_color(rec, argb) };
    let uniform_border_argb = uniform_border.unwrap_or(0);
    let bc = if has_border && uniform_border.is_some() {
        box_color(uniform_border_argb)
    } else {
        gpui::transparent_black()
    };

    let scale = window.scale_factor();
    let (rounded_bounds, rounded_sx, rounded_sy) = if rec.subpixel_transform {
        subpixel_rounded(content_bounds, scale)
    } else {
        (bounds, 0, 0)
    };
    let sided = (has_border && !has_media_layer && !has_grad)
        .then(|| rec.sided_box(if has_bg { rec.bg_argb } else { 0 }))
        .flatten();
    let painted_box = sided.is_some_and(|shape| {
        let sub = [rounded_sx, rounded_sy];
        paint_sided_box(rec, shape, rounded_bounds, sub, svg_cache, window, cx)
    }) || (has_border || has_bg)
        && rec.radius_y.is_none()
        && raster_draws_border(&rec.border)
        && !general_xform
        && !has_media_layer
        && !has_grad
        && !rec.border_is_ring
        && !rec.opacity_group_has_ancestor_bg
        && match padding_box {
            None => (clamped_r.iter().any(|&r| r > 0.0) || rounded_sx > 0 || rounded_sy > 0)
                && svg_cache
                    .borrow_mut()
                    .decorations
                    .get(
                        crate::decorations::Decoration::Rounded {
                            radii: clamped_r,
                            widths: if has_border { rec.border_widths } else { [0.0; 4] },
                            border: if has_border { uniform_border_argb } else { 0 },
                            background: rec.bg_argb,
                            padding_clip: false,
                            sub_x: rounded_sx,
                            sub_y: rounded_sy,
                        },
                        rounded_bounds.size.width.into(),
                        rounded_bounds.size.height.into(),
                        scale,
                    )
                    .is_some_and(|image| {
                        let mut ok = false;
                        paint_with_opacity(rec.opacity, rounded_bounds, window, cx, |window, _cx| {
                            ok = window.paint_image(rounded_bounds, Corners::all(px(0.0)), image, 0, false).is_ok();
                        });
                        ok
                    }),
            Some(_) if clamped_r.iter().any(|&r| r > 0.0) || rounded_sx > 0 || rounded_sy > 0 => svg_cache
                .borrow_mut()
                .decorations
                .get(
                    crate::decorations::Decoration::Rounded {
                        radii: clamped_r,
                        widths: rec.border_widths,
                        border: if has_border { uniform_border_argb } else { 0 },
                        background: if has_bg { rec.bg_argb } else { 0 },
                        padding_clip: true,
                        sub_x: rounded_sx,
                        sub_y: rounded_sy,
                    },
                    rounded_bounds.size.width.into(),
                    rounded_bounds.size.height.into(),
                    scale,
                )
                .is_some_and(|image| {
                    let mut ok = false;
                    paint_with_opacity(rec.opacity, rounded_bounds, window, cx, |window, _cx| {
                        ok = window
                            .paint_image(rounded_bounds, Corners::all(px(0.0)), image, 0, false)
                            .is_ok();
                    });
                    ok
                }),
            _ => false,
        };

    if general_xform {
        if has_bg {
            let bg: Background = if has_grad {
                let last_idx = rec.gradient.stop_count as usize - 1;
                let c0 = box_color(rec.gradient.colors[0]);
                let c1 = box_color(rec.gradient.colors[last_idx]);
                let s0 = rec.gradient.stops[0];
                let s1 = rec.gradient.stops[last_idx];
                linear_gradient(
                    rec.gradient.angle_deg,
                    linear_color_stop(c0, s0),
                    linear_color_stop(c1, s1),
                )
            } else {
                box_color(rec.bg_argb).into()
            };
            let (at, w, h, r) = match padding_box {
                Some(([t, r, b, l], inner)) => ((l, t), rec.bounds.w - l - r, rec.bounds.h - t - b, inner),
                None => ((0.0, 0.0), rec.bounds.w, rec.bounds.h, clamped_r.map(|r| [r, r])),
            };
            if let Some(fill_path) = build_transformed_ellipse_rect_path(origin, at, w, h, r, rec.transform, None) {
                window.paint_path(fill_path, bg);
            }
        }
        if has_border && !has_media_layer {
            let avg_bw = rec
                .border_widths
                .iter()
                .copied()
                .filter(|&w| w > 0.0)
                .fold(0.0f32, f32::max);
            if let Some(stroke_path) = build_transformed_rect_path(
                origin,
                (0.0, 0.0),
                rec.bounds.w,
                rec.bounds.h,
                clamped_r,
                rec.transform,
                Some(avg_bw),
            ) {
                window.paint_path(stroke_path, bc);
            }
        }
    } else if !painted_box && (has_bg || (has_border && !has_media_layer)) {
        let bg: Background = if has_grad {
            let last_idx = rec.gradient.stop_count as usize - 1;
            let c0 = box_color(rec.gradient.colors[0]);
            let c1 = box_color(rec.gradient.colors[last_idx]);
            let s0 = rec.gradient.stops[0];
            let s1 = rec.gradient.stops[last_idx];
            linear_gradient(
                rec.gradient.angle_deg,
                linear_color_stop(c0, s0),
                linear_color_stop(c1, s1),
            )
        } else if has_bg {
            box_color(rec.bg_argb).into()
        } else if has_border {
            border_only_quad_bg(bc).into()
        } else {
            gpui::transparent_black().into()
        };
        if rec.border_is_ring {
            let use_subpixel_ring = (rounded_sx > 0 || rounded_sy > 0)
                && !has_grad
                && !has_media_layer
                && !rec.opacity_group_has_ancestor_bg
                && uniform_border.is_some();
            if has_bg {
                let painted_sub_bg = use_subpixel_ring
                    && svg_cache
                        .borrow_mut()
                        .decorations
                        .get(
                            crate::decorations::Decoration::Rounded {
                                radii: clamped_r,
                                widths: [0.0; 4],
                                border: 0,
                                background: rec.bg_argb,
                                padding_clip: false,
                                sub_x: rounded_sx,
                                sub_y: rounded_sy,
                            },
                            rounded_bounds.size.width.into(),
                            rounded_bounds.size.height.into(),
                            scale,
                        )
                        .is_some_and(|image| {
                            let mut ok = false;
                            paint_with_opacity(rec.opacity, rounded_bounds, window, cx, |window, _cx| {
                                ok = window.paint_image(rounded_bounds, Corners::all(px(0.0)), image, 0, false).is_ok();
                            });
                            ok
                        });
                if !painted_sub_bg {
                    window.paint_quad(quad(
                        bounds,
                        corners,
                        bg,
                        Edges::all(px(0.0)),
                        gpui::transparent_black(),
                        bstyle,
                    ));
                }
            }
            if has_border && !has_media_layer {
                let ring_src = if rec.subpixel_transform { content_bounds } else { bounds };
                let (ring_bounds, ring_corners) =
                    ring_quad_bounds_and_corners(ring_src, rec.ring_radii, rec.border_widths);
                let (rb, rsx, rsy) = if rec.subpixel_transform {
                    subpixel_rounded(ring_bounds, scale)
                } else {
                    (ring_bounds, 0, 0)
                };
                let painted_sub_ring = use_subpixel_ring
                    && svg_cache
                        .borrow_mut()
                        .decorations
                        .get(
                            crate::decorations::Decoration::Rounded {
                                radii: [
                                    f32::from(ring_corners.top_left),
                                    f32::from(ring_corners.top_right),
                                    f32::from(ring_corners.bottom_right),
                                    f32::from(ring_corners.bottom_left),
                                ],
                                widths: rec.border_widths,
                                border: uniform_border_argb,
                                background: 0,
                                padding_clip: false,
                                sub_x: rsx,
                                sub_y: rsy,
                            },
                            rb.size.width.into(),
                            rb.size.height.into(),
                            scale,
                        )
                        .is_some_and(|image| {
                            let mut ok = false;
                            paint_with_opacity(rec.opacity, rb, window, cx, |window, _cx| {
                                ok = window.paint_image(rb, Corners::all(px(0.0)), image, 0, false).is_ok();
                            });
                            ok
                        });
                if !painted_sub_ring {
                    window.paint_quad(quad(
                        ring_bounds,
                        ring_corners,
                        border_only_quad_bg(bc),
                        borders,
                        bc,
                        bstyle,
                    ));
                }
            }
        } else {
            match padding_box {
                Some(([t, r, b, l], inner)) if has_bg => {
                    let iw = (f32::from(bounds.size.width) - l - r).max(0.0);
                    let ih = (f32::from(bounds.size.height) - t - b).max(0.0);
                    if inner.iter().all(|[x, y]| x == y) {
                        let inner_bounds = Bounds {
                            origin: point(bounds.origin.x + px(l), bounds.origin.y + px(t)),
                            size: size(px(iw), px(ih)),
                        };
                        let inner_corners = Corners {
                            top_left: px(inner[0][0]),
                            top_right: px(inner[1][0]),
                            bottom_right: px(inner[2][0]),
                            bottom_left: px(inner[3][0]),
                        };
                        window.paint_quad(quad(
                            inner_bounds,
                            inner_corners,
                            bg,
                            Edges::all(px(0.0)),
                            gpui::transparent_black(),
                            bstyle,
                        ));
                    } else if let Some(fill) = build_transformed_ellipse_rect_path(
                        bounds.origin,
                        (l, t),
                        iw,
                        ih,
                        inner,
                        Transform2D::IDENTITY,
                        None,
                    ) {
                        window.paint_path(fill, bg);
                    }
                    if has_border && !has_media_layer {
                        if uniform_border.is_some() {
                            window.paint_quad(quad(bounds, corners, border_only_quad_bg(bc), borders, bc, bstyle));
                        } else {
                            paint_own_side_borders(rec, bounds, &box_color, svg_cache, window, cx);
                        }
                    }
                }
                _ => {
                    if has_border && !has_media_layer && uniform_border.is_none() {
                        if has_bg {
                            window.paint_quad(quad(
                                bounds,
                                corners,
                                bg,
                                Edges::all(px(0.0)),
                                gpui::transparent_black(),
                                bstyle,
                            ));
                        }
                        paint_own_side_borders(rec, bounds, &box_color, svg_cache, window, cx);
                    } else {
                        let fill_only = has_media_layer
                            || !has_border
                            || (!has_grad && rec.bg_argb == uniform_border_argb && rec.bg_argb >> 24 == 255);
                        window.paint_quad(quad(
                            bounds,
                            corners,
                            bg,
                            if fill_only { Edges::all(px(0.0)) } else { borders },
                            if fill_only { gpui::transparent_black() } else { bc },
                            bstyle,
                        ));
                    }
                }
            }
        }
    }

    // 2b. CSS background-image
    if gradient_image {
        let (grad_bounds, grad_radii, origin_insets) = if let Some(([t, r, b, l], radii)) = padding_box {
            let w = (f32::from(bounds.size.width) - l - r).max(0.0);
            let h = (f32::from(bounds.size.height) - t - b).max(0.0);
            (
                Bounds::new(bounds.origin + point(px(l), px(t)), size(px(w), px(h))),
                radii.map(|[x, y]| x.min(y)),
                [0.0; 4],
            )
        } else {
            (bounds, clamped_r, rec.border.origin)
        };
        let image = svg_cache
            .borrow_mut()
            .decorations
            .get(
                crate::decorations::Decoration::Gradient {
                    bg: rec.css_background.clone(),
                    radii: grad_radii,
                    origin_insets,
                    background: rec.bg_argb,
                },
                grad_bounds.size.width.into(),
                grad_bounds.size.height.into(),
                window.scale_factor(),
            )
            .expect("gradient raster is infallible");
        paint_with_opacity(rec.opacity, grad_bounds, window, cx, |window, _cx| {
            let _ = window.paint_image(grad_bounds, Corners::all(px(0.0)), image, 0, false);
        });
    }
    if let Some(bg_img) = &rec.bg_image {
        paint_bg_image(bounds, corners, rec, bg_img, svg_cache, window, cx);
    }

    BoxSurfaceState {
        painted_effects,
        has_bg,
        has_border,
        has_media_layer,
        uniform_border,
        bc,
        borders,
        bstyle,
    }
}

pub(super) fn paint_box_overlays(
    rec: &PaintRecord,
    surface: &BoxSurfaceState,
    bounds: Bounds<Pixels>,
    clamped_r: [f32; 4],
    corners: Corners<Pixels>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let box_color = |argb: u32| -> Hsla { resolve_box_color(rec, argb) };
    // Re-stroke borders on top of media layers (<img> / CSS background-image) so rounded borders never get covered
    if surface.has_border && surface.has_media_layer {
        if surface.uniform_border.is_some() {
            let (b_bounds, b_corners) = if rec.border_is_ring {
                ring_quad_bounds_and_corners(bounds, rec.ring_radii, rec.border_widths)
            } else {
                (bounds, corners)
            };
            window.paint_quad(quad(
                b_bounds,
                b_corners,
                border_only_quad_bg(surface.bc),
                surface.borders,
                surface.bc,
                surface.bstyle,
            ));
        } else {
            paint_own_side_borders(rec, bounds, &box_color, svg_cache, window, cx);
        }
    }

    // Outer spread-only CSS ring (`focus-visible:ring-3`, etc.) alongside an explicit border
    if !surface.painted_effects && rec.ring_width > 0.0 && ((rec.ring_color_argb >> 24) & 0xFF) > 0 {
        let rc = argb_to_hsla(rec.ring_color_argb, rec.opacity);
        let rw = [rec.ring_width; 4];
        let (r_bounds, r_corners) = ring_quad_bounds_and_corners(bounds, rec.ring_radii, rw);
        window.paint_quad(quad(
            r_bounds,
            r_corners,
            border_only_quad_bg(rc),
            Edges::all(px(rec.ring_width)),
            rc,
            BorderStyle::Solid,
        ));
    }

    // Text entries match :focus-visible even after a click. Only Tab needs a default ring.
    let tab_field = matches!(rec.content, PaintContent::Control { tab_focus: true, .. });
    let show_ring = if tab_field {
        super::focus_ring::needs_field_ring(&rec.css_effects, rec.text_color_argb, surface.painted_effects)
    } else {
        rec.focus_visible && !matches!(rec.content, PaintContent::Control { .. })
    };
    if show_ring && rec.ring_width <= 0.0 && !rec.border_is_ring {
        let scale = window.scale_factor();
        let (snapped, borders) = (snapped_box(bounds, scale), rec.drawn_border_widths());
        // Use the two-tone neutral palette for fields on both desktop platforms.
        let windows = tab_field || cfg!(target_os = "windows");
        let offset = rec.css_effects.outline_offset as f32;
        for ring in focus_ring_quads(snapped, clamped_r, borders, offset, scale, windows, rec.dark_mode) {
            let stroke = argb_to_hsla(ring.argb, rec.opacity);
            window.paint_quad(quad(
                ring.bounds,
                ring.corners,
                border_only_quad_bg(stroke),
                Edges::all(ring.width),
                stroke,
                BorderStyle::Solid,
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drawn(widths: [f32; 4], color: u32, styles: [u8; 4]) -> bool {
        let border = BorderPaint::resolve(widths, [color; 4], styles, false, false, [[10.0; 2]; 4], None);
        raster_draws_border(&border)
    }

    #[test]
    fn a_box_without_a_border_is_rasterized_whatever_its_border_style() {
        // The core marks the sides of an inline box without a border as `none` (3).
        for style in 0..=3 {
            assert!(drawn([0.0; 4], 0, [style; 4]), "style {style}");
        }
    }

    #[test]
    fn a_visible_border_is_rasterized_only_when_it_is_solid() {
        assert!(drawn([1.0; 4], 0xFF00_0000, [0; 4]));
        assert!(!drawn([1.0; 4], 0xFF00_0000, [1; 4]));
        assert!(!drawn([1.0; 4], 0xFF00_0000, [2; 4]));
        // An inline box cut at a line end: its open side has no width and the style `none`.
        assert!(drawn([0.0, 1.0, 1.0, 1.0], 0xFF00_0000, [3, 0, 0, 0]));
        assert!(!drawn([0.0, 1.0, 1.0, 1.0], 0xFF00_0000, [3, 1, 1, 1]));
    }
}
