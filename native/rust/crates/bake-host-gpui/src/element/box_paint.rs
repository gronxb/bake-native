//! Box surface, shadow/effects, background, border, ring, and focus-visible ring painting.

use std::cell::RefCell;
use std::rc::Rc;

use bake_core::style::Transform2D;
use gpui::{
    App, Background, BorderStyle, Bounds, BoxShadow, Corners, Edges, Hsla, Interactivity,
    PathBuilder, Pixels, Point, Window, linear_color_stop, linear_gradient, point, px, quad, size,
};

use crate::images::SvgImageCache;
use crate::scene::{PaintContent, PaintRecord};

use super::geometry::{
    argb_to_hsla, border_only_quad_bg, build_transformed_ellipse_rect_path,
    build_transformed_rect_path, preblend_argb_over_backdrop, ring_quad_bounds_and_corners,
    snapped_box, subpixel_rounded, ua_focus_ring_strokes,
};
use super::media_chrome_paint::paint_bg_image;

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
    bstyle: BorderStyle,
    box_color: &impl Fn(u32) -> Hsla,
    window: &mut Window,
) {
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

/// Returns the `[top, right, bottom, left]` border widths that inset the CSS `padding-box`
/// (`background-origin: padding-box`), preserving transparent borders (`border: 4px solid transparent`)
/// while ignoring spread-only box-shadow rings and `border-style: none|hidden`.
pub(crate) fn border_insets_for_padding_box(rec: &PaintRecord) -> [f32; 4] {
    if !rec.border_is_ring && rec.border_style != 3 {
        rec.border_widths
    } else {
        [0.0; 4]
    }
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
    // 0. CSS `mask-image` compositing (icon tinting, gradient masks, effects, borders, bg-image,
    //    and masked child boxes via unified `bake_core::paint_effects`).
    if rec.css_background.mask.is_active() {
        let uniform_border = rec.uniform_border_color();
        crate::mask::paint_masked_box_surface(
            rec,
            content_bounds,
            bounds,
            clamped_r,
            svg_cache,
            window,
            cx,
        );
        return BoxSurfaceState {
            painted_effects: true,
            has_bg: false,
            has_border: false,
            has_media_layer: false,
            uniform_border,
            bc: gpui::transparent_black(),
            borders: Edges::all(px(0.0)),
            bstyle: BorderStyle::Solid,
        };
    }

    // 1. Unified CSS paint effects path (outer/multiple/inset `box-shadow`, `outline`,
    //    `filter` chain, and filtered child boxes) rasterized via Skia-parity `BoxCanvas`.
    let uniform_border = rec.uniform_border_color();
    let has_media_for_fx = rec.bg_image.is_some() || matches!(rec.content, PaintContent::Image { .. });
    let painted_effects = !general_xform
        && !has_media_for_fx
        && uniform_border.is_some()
        && rec.border_style == 0
        && !rec.opacity_group_has_ancestor_bg
        && crate::effects::has_box_effects(&rec.css_effects, rec.border_is_ring)
        && {
            let scale = window.scale_factor();
            let fx_src = if rec.subpixel_transform { content_bounds } else { bounds };
            let bw: f32 = fx_src.size.width.into();
            let bh: f32 = fx_src.size.height.into();
            let [ot, or, ob, ol] = crate::effects::effects_outsets(&rec.css_effects, scale);
            let real_border = rec.has_visible_border() && !rec.border_is_ring;
            let spec = crate::effects::BoxEffectSpec {
                w: bw,
                h: bh,
                radii: clamped_r,
                border_widths: border_insets_for_padding_box(rec),
                border_color: if real_border { uniform_border.unwrap_or(0) } else { 0 },
                bg_argb: rec.bg_argb,
                text_color_argb: rec.text_color_argb,
                background_clip: rec.background_clip,
                css_background: rec.css_background.clone(),
                css_effects: rec.css_effects.clone(),
                children: rec.effect_children.clone(),
                clip_children: rec.content_clip.is_some(),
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

    // 1b. Legacy fallback box shadow (RN numeric shadow / transformed box)
    if !painted_effects && (rec.shadow.radius > 0.0 || rec.shadow.elevation > 0.0 || rec.shadow.color_argb != 0) {
        let blur = if rec.shadow.radius > 0.0 {
            rec.shadow.radius
        } else {
            rec.shadow.elevation * 2.0
        };
        let shadow_opacity = if rec.shadow.opacity > 0.0 {
            rec.shadow.opacity
        } else {
            0.25
        };
        let shadow_rgb = if rec.shadow.opacity > 0.0 {
            rec.shadow.color_argb | 0xFF00_0000
        } else {
            rec.shadow.color_argb
        };
        let shadow = BoxShadow {
            color: argb_to_hsla(shadow_rgb, rec.opacity * shadow_opacity),
            offset: point(px(rec.shadow.offset_x), px(rec.shadow.offset_y)),
            blur_radius: px(blur),
            spread_radius: px(0.0),
        };
        window.paint_shadows(bounds, corners, &[shadow]);
    }

    // 2. Background (solid or CSS linear-gradient) + borders
    let gradient_image = !painted_effects && !general_xform && crate::gradients::needs_image(&rec.css_background);
    let has_grad = !painted_effects && !gradient_image && rec.gradient.is_active();
    let has_bg = !painted_effects && !gradient_image && (has_grad || ((rec.bg_argb >> 24) & 0xFF) > 0);
    let padding_box = rec.padding_box(clamped_r);
    let has_border = !painted_effects && rec.has_visible_border();
    let has_media_layer = gradient_image
        || rec.bg_image.is_some()
        || matches!(rec.content, PaintContent::Image { .. });
    let borders = Edges {
        top: px(rec.border_widths[0]),
        right: px(rec.border_widths[1]),
        bottom: px(rec.border_widths[2]),
        left: px(rec.border_widths[3]),
    };
    let bstyle = match rec.border_style {
        1 | 2 => BorderStyle::Dashed,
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
    let painted_box = (has_border || has_bg)
        && uniform_border.is_some()
        && rec.border_style == 0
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
                let last_idx = (rec.gradient.stop_count as usize).min(4) - 1;
                let c0 = box_color(rec.gradient.colors[0]);
                let c1 = box_color(rec.gradient.colors[last_idx]);
                let s0 = rec.gradient.stops[0].clamp(0.0, 1.0);
                let s1 = rec.gradient.stops[last_idx].clamp(0.0, 1.0);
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
            let last_idx = (rec.gradient.stop_count as usize).min(4) - 1;
            let c0 = box_color(rec.gradient.colors[0]);
            let c1 = box_color(rec.gradient.colors[last_idx]);
            let s0 = rec.gradient.stops[0].clamp(0.0, 1.0);
            let s1 = rec.gradient.stops[last_idx].clamp(0.0, 1.0);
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
                    ring_quad_bounds_and_corners(ring_src, clamped_r, rec.border_widths);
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
                            paint_per_side_borders(bounds, rec.border_widths, rec.border_colors, bstyle, &box_color, window);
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
                        paint_per_side_borders(bounds, rec.border_widths, rec.border_colors, bstyle, &box_color, window);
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
            (bounds, clamped_r, border_insets_for_padding_box(rec))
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
    window: &mut Window,
) {
    let box_color = |argb: u32| -> Hsla { resolve_box_color(rec, argb) };
    // Re-stroke borders on top of media layers (<img> / CSS background-image) so rounded borders never get covered
    if surface.has_border && surface.has_media_layer {
        if surface.uniform_border.is_some() {
            let (b_bounds, b_corners) = if rec.border_is_ring {
                ring_quad_bounds_and_corners(bounds, clamped_r, rec.border_widths)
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
            paint_per_side_borders(bounds, rec.border_widths, rec.border_colors, surface.bstyle, &box_color, window);
        }
    }

    // Outer spread-only CSS ring (`focus-visible:ring-3`, etc.) alongside an explicit border
    if !surface.painted_effects && rec.ring_width > 0.0 && ((rec.ring_color_argb >> 24) & 0xFF) > 0 {
        let rc = argb_to_hsla(rec.ring_color_argb, rec.opacity);
        let rw = [rec.ring_width; 4];
        let (r_bounds, r_corners) = ring_quad_bounds_and_corners(bounds, clamped_r, rw);
        window.paint_quad(quad(
            r_bounds,
            r_corners,
            border_only_quad_bg(rc),
            Edges::all(px(rec.ring_width)),
            rc,
            BorderStyle::Solid,
        ));
    }

    // Keyboard accessibility focus-visible ring on non-control interactive nodes (buttons, links, tabs)
    if rec.focus_visible
        && rec.ring_width <= 0.0
        && !rec.border_is_ring
        && !matches!(rec.content, PaintContent::Control { .. })
    {
        let snapped = snapped_box(bounds, window.scale_factor());
        for (spread, width, color) in ua_focus_ring_strokes(cfg!(target_os = "windows"), rec.dark_mode) {
            let (outer, radii) = ring_quad_bounds_and_corners(snapped, clamped_r, [spread; 4]);
            let stroke = argb_to_hsla(color, rec.opacity);
            window.paint_quad(quad(
                outer,
                radii,
                border_only_quad_bg(stroke),
                Edges::all(px(width)),
                stroke,
                BorderStyle::Solid,
            ));
        }
    }
}
