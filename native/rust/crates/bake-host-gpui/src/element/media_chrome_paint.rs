//! Media, SVG, Chart, and CSS background-image painting.

use std::cell::RefCell;
use std::rc::Rc;

use bake_core::style::{Frame, Transform2D};
use gpui::{
    App, BorderStyle, Bounds, ContentMask, Corners, Edges, PathBuilder, Pixels, Window, point, px,
    quad, size,
};

use crate::images::{DecodedMedia, SvgImageCache};
use crate::scene::{BgImagePaint, PaintRecord};

use super::box_paint::paint_with_opacity;
use super::enlarged_paint::image_for_size;
use super::geometry::{
    argb_to_hsla, compute_object_fit_box, inset_bounds, inset_corners, svg_bitmap,
};

pub(super) fn paint_bg_image(
    bounds: Bounds<Pixels>,
    corners: Corners<Pixels>,
    rec: &PaintRecord,
    bg_img: &BgImagePaint,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let bw = rec.bounds.w;
    let bh = rec.bounds.h;
    if bw <= 0.5 || bh <= 0.5 {
        return;
    }
    let media = svg_cache.borrow_mut().media_for_paint(&bg_img.url, || window.request_animation_frame());
    let Some(media) = media else {
        return;
    };
    let (nat_w, nat_h) = match &media {
        DecodedMedia::Raster { width, height, .. } => ((*width).max(1) as f32, (*height).max(1) as f32),
        DecodedMedia::Svg { natural_w, natural_h, .. } => (*natural_w, *natural_h),
    };
    let spec = &bg_img.spec;
    let [top, right, bottom, left] = rec.border.origin;
    let area_w = (bw - left - right).max(0.0);
    let area_h = (bh - top - bottom).max(0.0);
    let (draw_w, draw_h) = match spec.size_mode {
        1 => {
            let s = (area_w / nat_w).max(area_h / nat_h);
            (nat_w * s, nat_h * s)
        }
        2 => {
            let s = (area_w / nat_w).min(area_h / nat_h);
            (nat_w * s, nat_h * s)
        }
        _ => {
            let tw = if spec.width_auto == 0 {
                Some(area_w * spec.width_pct + spec.width_px)
            } else {
                None
            };
            let th = if spec.height_auto == 0 {
                Some(area_h * spec.height_pct + spec.height_px)
            } else {
                None
            };
            match (tw, th) {
                (Some(w), Some(h)) => (w, h),
                (Some(w), None) => (w, w * (nat_h / nat_w)),
                (None, Some(h)) => (h * (nat_w / nat_h), h),
                (None, None) => (nat_w, nat_h),
            }
        }
    };
    if draw_w < 0.5 || draw_h < 0.5 {
        return;
    }

    let scale = window.scale_factor();
    let origin_x = left + (area_w - draw_w) * spec.pos_x_pct + spec.pos_x_px;
    let origin_y = top + (area_h - draw_h) * spec.pos_y_pct + spec.pos_y_px;
    let rep_x = (spec.repeat_mode & 1) != 0;
    let rep_y = (spec.repeat_mode & 2) != 0;
    let single_full = !rep_x
        && !rep_y
        && origin_x.abs() < 0.5
        && origin_y.abs() < 0.5
        && (draw_w - bw).abs() < 0.5
        && (draw_h - bh).abs() < 0.5;
    let radii_css = [
        f32::from(corners.top_left),
        f32::from(corners.top_right),
        f32::from(corners.bottom_right),
        f32::from(corners.bottom_left),
    ];
    let has_rounded_clip = !single_full
        && bake_core::paint_effects::replay::bg_needs_rounded_clip(
            bw, bh, radii_css, origin_x, origin_y, draw_w, draw_h, rep_x, rep_y,
        );
    if has_rounded_clip {
        let radii_px = radii_css.map(|r| r * scale);
        if let DecodedMedia::Raster { bgra_pixels, width, height, .. } = &media {
            let pw = (bw * scale).round().max(1.0) as u32;
            let ph = (bh * scale).round().max(1.0) as u32;
            if let Some(cropped_img) = svg_cache.borrow_mut().get_or_crop_rounded_tiled_raster(
                &bg_img.url,
                bgra_pixels,
                *width,
                *height,
                pw,
                ph,
                bw,
                bh,
                origin_x,
                origin_y,
                draw_w,
                draw_h,
                radii_px,
                rep_x,
                rep_y,
            ) {
                paint_with_opacity(rec.opacity, bounds, window, cx, |window, _cx| {
                    let _ = window.paint_image(bounds, Corners::all(px(0.0)), cropped_img, 0, false);
                });
                return;
            }
        }
    }

    let img_opt = match &media {
        DecodedMedia::Raster { .. } => {
            image_for_size(&media, size(px(draw_w), px(draw_h)), svg_cache, window, cx)
        }
        DecodedMedia::Svg { xml, .. } => {
            let pw = (draw_w * scale).round().max(1.0) as u32;
            let ph = (draw_h * scale).round().max(1.0) as u32;
            svg_cache
                .borrow_mut()
                .get_or_rasterize_image(xml, draw_w, draw_h, pw, ph)
        }
    };
    let Some(img) = img_opt else {
        return;
    };

    let col_start = if rep_x { ((-origin_x) / draw_w).floor() as i32 } else { 0 };
    let col_end = if rep_x {
        (((bw - 0.001 - origin_x) / draw_w).floor() as i32).min(col_start + 256)
    } else {
        0
    };
    let row_start = if rep_y { ((-origin_y) / draw_h).floor() as i32 } else { 0 };
    let row_end = if rep_y {
        (((bh - 0.001 - origin_y) / draw_h).floor() as i32).min(row_start + 256)
    } else {
        0
    };

    let tile_corners = if single_full { corners } else { Corners::all(px(0.0)) };

    window.with_content_mask(Some(ContentMask { bounds }), |window| {
        paint_with_opacity(rec.opacity, bounds, window, cx, |window, _cx| {
            for r in row_start..=row_end {
                for c in col_start..=col_end {
                    let tile_bounds = Bounds {
                        origin: point(
                            bounds.origin.x + px(origin_x + (c as f32) * draw_w),
                            bounds.origin.y + px(origin_y + (r as f32) * draw_h),
                        ),
                        size: size(px(draw_w), px(draw_h)),
                    };
                    let _ = window.paint_image(tile_bounds, tile_corners, img.clone(), 0, false);
                }
            }
        });
    });
}

/// The width of a chart's line and the diameter of its end dot, as the iOS and Android hosts draw
/// them.
const CHART_LINE_WIDTH: f32 = 1.5;
const CHART_DOT_SIZE: f32 = 6.0;

/// A chart's line, in points from its box's top-left corner: the flat `x, y` pairs as they are
/// (no scaling, `y` grows downward), and the last pair, where the end dot goes. None for fewer
/// than two numbers or an odd count, which draw nothing.
pub(super) fn chart_line(points: &[f32]) -> Option<(Vec<(f32, f32)>, (f32, f32))> {
    if points.len() < 2 || points.len() % 2 != 0 {
        return None;
    }
    let line: Vec<(f32, f32)> = points.chunks_exact(2).map(|p| (p[0], p[1])).collect();
    let end = *line.last()?;
    Some((line, end))
}

pub(super) fn paint_chart_content(
    rec: &PaintRecord,
    bounds: Bounds<Pixels>,
    points: &[f32],
    line_color_argb: u32,
    window: &mut Window,
) {
    let Some((line, (ex, ey))) = chart_line(points) else { return };
    let color = argb_to_hsla(line_color_argb, rec.opacity);
    let at = |(x, y): (f32, f32)| point(bounds.origin.x + px(x), bounds.origin.y + px(y));
    if line.len() > 1 {
        let mut pb = PathBuilder::stroke(px(CHART_LINE_WIDTH));
        pb.move_to(at(line[0]));
        for &p in &line[1..] {
            pb.line_to(at(p));
        }
        if let Ok(path) = pb.build() {
            window.paint_path(path, color);
        }
    }
    let r = CHART_DOT_SIZE / 2.0;
    window.paint_quad(quad(
        Bounds { origin: at((ex - r, ey - r)), size: size(px(CHART_DOT_SIZE), px(CHART_DOT_SIZE)) },
        Corners::all(px(r)),
        color,
        Edges::all(px(0.0)),
        gpui::transparent_black(),
        BorderStyle::Solid,
    ));
}

#[cfg(test)]
mod chart_tests {
    use super::chart_line;

    #[test]
    fn a_chart_draws_its_pairs_as_given_and_ends_in_a_dot_on_the_last() {
        let (line, end) = chart_line(&[0.0, 40.0, 50.0, 10.0, 300.0, 90.0]).unwrap();
        assert_eq!(line, vec![(0.0, 40.0), (50.0, 10.0), (300.0, 90.0)]);
        assert_eq!(end, (300.0, 90.0));
    }

    #[test]
    fn fewer_than_two_numbers_or_an_odd_count_draws_nothing() {
        assert_eq!(chart_line(&[]), None);
        assert_eq!(chart_line(&[4.0]), None);
        assert_eq!(chart_line(&[0.0, 1.0, 2.0]), None);
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn paint_svg_content(
    rec: &PaintRecord,
    general_xform: bool,
    aabb: Frame,
    bounds: Bounds<Pixels>,
    corners: Corners<Pixels>,
    xml: &str,
    color_argb: u32,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let scale = window.scale_factor();
    if general_xform {
        let pw = (aabb.w * scale).round().max(1.0) as u32;
        let ph = (aabb.h * scale).round().max(1.0) as u32;
        let scaled_tr = Transform2D {
            a: rec.transform.a * scale,
            b: rec.transform.b * scale,
            c: rec.transform.c * scale,
            d: rec.transform.d * scale,
            tx: 0.0,
            ty: 0.0,
        };
        if let Some(img) = svg_cache.borrow_mut().get_or_rasterize_transformed(
            xml,
            rec.bounds.w,
            rec.bounds.h,
            pw,
            ph,
            Some(scaled_tr),
            color_argb,
        ) {
            paint_with_opacity(rec.opacity, bounds, window, cx, |window, _cx| {
                let _ = window.paint_image(bounds, Corners::all(px(0.0)), img, 0, false);
            });
        }
    } else {
        let (bounds, pw, ph, transform) = svg_bitmap(bounds, scale);
        if let Some(img) = svg_cache.borrow_mut().get_or_rasterize_transformed(
            xml,
            rec.bounds.w,
            rec.bounds.h,
            pw,
            ph,
            Some(transform),
            color_argb,
        ) {
            paint_with_opacity(rec.opacity, bounds, window, cx, |window, _cx| {
                let _ = window.paint_image(bounds, corners, img, 0, false);
            });
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn paint_image_content(
    rec: &PaintRecord,
    general_xform: bool,
    aabb: Frame,
    bounds: Bounds<Pixels>,
    corners: Corners<Pixels>,
    src: &str,
    object_fit: u8,
    pos_x_pct: f32,
    pos_x_px: f32,
    pos_y_pct: f32,
    pos_y_px: f32,
    insets: [f32; 4],
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    if general_xform {
        let media = svg_cache.borrow_mut().media_for_paint(src, || window.request_animation_frame());
        if let Some(media) = media {
            let scale = window.scale_factor();
            let pw = (aabb.w * scale).round().max(1.0) as u32;
            let ph = (aabb.h * scale).round().max(1.0) as u32;
            let img_opt = match media {
                DecodedMedia::Raster { bgra_pixels, width, height, .. } => {
                    let sx = (rec.bounds.w / (width.max(1) as f32)) * scale;
                    let sy = (rec.bounds.h / (height.max(1) as f32)) * scale;
                    let linear = Transform2D {
                        a: rec.transform.a * sx,
                        b: rec.transform.b * sx,
                        c: rec.transform.c * sy,
                        d: rec.transform.d * sy,
                        tx: 0.0,
                        ty: 0.0,
                    };
                    svg_cache.borrow_mut().get_or_transform_raster(
                        src,
                        &bgra_pixels,
                        width,
                        height,
                        pw,
                        ph,
                        linear,
                    )
                }
                DecodedMedia::Svg { xml, .. } => {
                    let scaled_tr = Transform2D {
                        a: rec.transform.a * scale,
                        b: rec.transform.b * scale,
                        c: rec.transform.c * scale,
                        d: rec.transform.d * scale,
                        tx: 0.0,
                        ty: 0.0,
                    };
                    svg_cache.borrow_mut().get_or_rasterize_transformed(
                        &xml,
                        rec.bounds.w,
                        rec.bounds.h,
                        pw,
                        ph,
                        Some(scaled_tr),
                        0xFF000000,
                    )
                }
            };
            if let Some(img) = img_opt {
                paint_with_opacity(rec.opacity, bounds, window, cx, |window, _cx| {
                    let _ = window.paint_image(bounds, Corners::all(px(0.0)), img, 0, false);
                });
            }
        }
        return;
    }

    let content_bounds = inset_bounds(bounds, insets);
    let cw: f32 = content_bounds.size.width.into();
    let ch: f32 = content_bounds.size.height.into();
    if cw <= 0.5 || ch <= 0.5 {
        return;
    }
    let media = svg_cache.borrow_mut().media_for_paint(src, || window.request_animation_frame());
    let Some(media) = media else {
        return;
    };
    let (nat_w, nat_h) = match &media {
        DecodedMedia::Raster { width, height, .. } => ((*width).max(1) as f32, (*height).max(1) as f32),
        DecodedMedia::Svg { natural_w, natural_h, .. } => (*natural_w, *natural_h),
    };
    let (raw_dx, raw_dy, raw_dw, raw_dh) = compute_object_fit_box(
        nat_w, nat_h, cw, ch, object_fit, pos_x_pct, pos_x_px, pos_y_pct, pos_y_px,
    );
    let scale = window.scale_factor();
    let dx = bake_core::doc::snap_edge(raw_dx, scale);
    let dy = bake_core::doc::snap_edge(raw_dy, scale);
    let dw = (bake_core::doc::snap_edge(raw_dx + raw_dw, scale) - dx).max(1.0 / scale);
    let dh = (bake_core::doc::snap_edge(raw_dy + raw_dh, scale) - dy).max(1.0 / scale);
    let draw_bounds = Bounds {
        origin: point(content_bounds.origin.x + px(dx), content_bounds.origin.y + px(dy)),
        size: size(px(dw), px(dh)),
    };
    let inner_r = inset_corners(corners, insets);
    let exact_box = dx.abs() < 0.5 && dy.abs() < 0.5 && (dw - cw).abs() < 0.5 && (dh - ch).abs() < 0.5;
    let inner_r_px = [
        f32::from(inner_r.top_left) * scale,
        f32::from(inner_r.top_right) * scale,
        f32::from(inner_r.bottom_right) * scale,
        f32::from(inner_r.bottom_left) * scale,
    ];
    let has_rounded_crop = !exact_box && inner_r_px.iter().any(|&r| r > 0.0);
    let cropped = if has_rounded_crop {
        if let DecodedMedia::Raster { bgra_pixels, width, height, .. } = &media {
            let pw = (cw * scale).round().max(1.0) as u32;
            let ph = (ch * scale).round().max(1.0) as u32;
            svg_cache.borrow_mut().get_or_crop_rounded_raster(
                src,
                bgra_pixels,
                *width,
                *height,
                pw,
                ph,
                cw,
                ch,
                dx,
                dy,
                dw,
                dh,
                inner_r_px,
            )
        } else {
            None
        }
    } else {
        None
    };
    if let Some(cropped_img) = cropped {
        paint_with_opacity(rec.opacity, content_bounds, window, cx, |window, _cx| {
            let _ = window.paint_image(content_bounds, Corners::all(px(0.0)), cropped_img, 0, false);
        });
    } else {
        let img_opt = match &media {
            DecodedMedia::Raster { .. } => {
                image_for_size(&media, draw_bounds.size, svg_cache, window, cx)
            }
            DecodedMedia::Svg { xml, .. } => {
                let pw = (dw * scale).round().max(1.0) as u32;
                let ph = (dh * scale).round().max(1.0) as u32;
                svg_cache
                    .borrow_mut()
                    .get_or_rasterize_image(xml, dw, dh, pw, ph)
            }
        };
        if let Some(img) = img_opt {
            let img_corners = if exact_box { inner_r } else { Corners::all(px(0.0)) };
            window.with_content_mask(Some(ContentMask { bounds: content_bounds }), |window| {
                paint_with_opacity(rec.opacity, draw_bounds, window, cx, |window, _cx| {
                    let _ = window.paint_image(draw_bounds, img_corners, img, 0, false);
                });
            });
        }
    }
}
