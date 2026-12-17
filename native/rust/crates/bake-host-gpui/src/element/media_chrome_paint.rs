//! Media, SVG, Chart, CSS background-image, and `<Header>` / `<TabBar>` chrome painting.

use std::cell::RefCell;
use std::rc::Rc;

use bake_core::style::{Frame, Transform2D};
use gpui::{
    App, BorderStyle, Bounds, ContentMask, Corners, Edges, FontWeight, PathBuilder, Pixels, Point,
    SharedString, TextRun, Window, point, px, quad, size,
};

use crate::header_icons::{lookup_header_icon_path, svg_xml_from_path};
use crate::images::{DecodedMedia, SvgImageCache};
use crate::scene::{BgImagePaint, HeaderPaint, PaintRecord, TabBarPaint};

use super::box_paint::paint_with_opacity;
use super::geometry::{
    argb_to_hsla, argb_to_u32_with_opacity, compute_object_fit_box, inset_bounds, inset_corners,
    svg_bitmap,
};

fn paint_svg_path_icon(
    path_data: &str,
    icon_bounds: Bounds<Pixels>,
    color_argb: u32,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
) {
    let xml = svg_xml_from_path(path_data, color_argb);
    let scale = window.scale_factor();
    let css_w: f32 = icon_bounds.size.width.into();
    let css_h: f32 = icon_bounds.size.height.into();
    let pw = (css_w * scale).round().max(1.0) as u32;
    let ph = (css_h * scale).round().max(1.0) as u32;
    if let Some(img) = svg_cache
        .borrow_mut()
        .get_or_rasterize_scaled(&xml, css_w, css_h, pw, ph)
    {
        let _ = window.paint_image(icon_bounds, Corners::all(px(0.0)), img, 0, false);
    }
}

fn paint_badge(
    anchor_right: Pixels,
    anchor_top: Pixels,
    text: &str,
    opacity: f32,
    window: &mut Window,
    cx: &mut App,
) {
    if text.is_empty() {
        return;
    }
    let mut font = window.text_style().font();
    font.weight = FontWeight::BOLD;
    let run = TextRun {
        len: text.len(),
        font,
        color: argb_to_hsla(0xFFFFFFFF, opacity),
        background_color: None,
        underline: None,
        strikethrough: None,
    };
    let shaped = window.text_system().shape_line(
        SharedString::from(text.to_owned()),
        px(10.5),
        &[run],
        None,
    );
    let sw: f32 = shaped.width.into();
    let pill_w = (sw + 8.0).max(16.0);
    let pill_h = 16.0f32;
    let pill_bounds = Bounds {
        origin: point(anchor_right - px(pill_w * 0.65), anchor_top),
        size: size(px(pill_w), px(pill_h)),
    };
    window.paint_quad(quad(
        pill_bounds,
        Corners::all(px(8.0)),
        argb_to_hsla(0xFFFF3B30, opacity),
        Edges::all(px(0.0)),
        gpui::transparent_black(),
        BorderStyle::Solid,
    ));
    let tx = pill_bounds.origin.x + px((pill_w - sw) * 0.5);
    let ty = pill_bounds.origin.y + px(1.5);
    let _ = shaped.paint(point(tx, ty), px(13.0), window, cx);
}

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
    let [top, right, bottom, left] = if rec.border_is_ring {
        [0.0; 4]
    } else {
        rec.border_widths.map(|width| width.max(0.0))
    };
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
        && bg_needs_rounded_clip(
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

    let img_opt = match media {
        DecodedMedia::Raster { image, .. } => Some(image),
        DecodedMedia::Svg { xml, .. } => {
            let pw = (draw_w * scale).round().max(1.0) as u32;
            let ph = (draw_h * scale).round().max(1.0) as u32;
            svg_cache
                .borrow_mut()
                .get_or_rasterize_image(&xml, draw_w, draw_h, pw, ph)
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

/// Returns true when the painted background-image region extends into any of the box's four
/// rounded-corner cutouts and therefore requires CPU rounded-rect clipping instead of direct
/// GPU `paint_image` quads.
#[allow(clippy::too_many_arguments)]
pub(super) fn bg_needs_rounded_clip(
    bw: f32,
    bh: f32,
    radii: [f32; 4],
    origin_x: f32,
    origin_y: f32,
    draw_w: f32,
    draw_h: f32,
    rep_x: bool,
    rep_y: bool,
) -> bool {
    if radii.iter().all(|&r| r <= 0.0) {
        return false;
    }
    let x0 = if rep_x { 0.0 } else { origin_x.max(0.0) };
    let x1 = if rep_x { bw } else { (origin_x + draw_w).min(bw) };
    let y0 = if rep_y { 0.0 } else { origin_y.max(0.0) };
    let y1 = if rep_y { bh } else { (origin_y + draw_h).min(bh) };
    if x1 <= x0 || y1 <= y0 {
        return false;
    }
    let [tl, tr, br, bl] = radii;
    let outside_arc = |dx: f32, dy: f32, r: f32| r > 0.0 && dx > 0.0 && dy > 0.0 && dx * dx + dy * dy > r * r;
    outside_arc(tl - x0, tl - y0, tl)
        || outside_arc(x1 - (bw - tr), tr - y0, tr)
        || outside_arc(x1 - (bw - br), y1 - (bh - br), br)
        || outside_arc(bl - x0, y1 - (bh - bl), bl)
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
    use super::{bg_needs_rounded_clip, chart_line};

    #[test]
    fn bg_needs_rounded_clip_skips_interior_contain_and_clips_cover_and_tile() {
        // .bg-contain: 68x52 box with 8px radius, 64x42.67 image centered at (2, 4.67) stays inside arcs.
        assert!(!bg_needs_rounded_clip(68.0, 52.0, [8.0; 4], 2.0, 4.67, 64.0, 42.67, false, false));
        // .bg-x: horizontal strip vertically centered at y=[22, 30] misses 8px top/bottom corners.
        assert!(!bg_needs_rounded_clip(68.0, 52.0, [8.0; 4], 2.0, 22.0, 8.0, 8.0, true, false));
        // .bg-cover: overflows left/right edges into corner cutouts.
        assert!(bg_needs_rounded_clip(68.0, 52.0, [8.0; 4], -2.0, 2.0, 72.0, 48.0, false, false));
        // .bg-tile: repeats both axes into all four corners.
        assert!(bg_needs_rounded_clip(68.0, 52.0, [8.0; 4], 2.0, 2.0, 8.0, 8.0, true, true));
        // Zero radii never need rounded clipping.
        assert!(!bg_needs_rounded_clip(68.0, 52.0, [0.0; 4], 0.0, 0.0, 8.0, 8.0, true, true));
    }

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
            1.0,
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
            1.0,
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
                        1.0,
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
        let img_opt = match media {
            DecodedMedia::Raster { image, .. } => Some(image),
            DecodedMedia::Svg { xml, .. } => {
                let pw = (dw * scale).round().max(1.0) as u32;
                let ph = (dh * scale).round().max(1.0) as u32;
                svg_cache
                    .borrow_mut()
                    .get_or_rasterize_image(&xml, dw, dh, pw, ph)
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

pub(super) fn paint_header_content(
    rec: &PaintRecord,
    hdr: &HeaderPaint,
    origin: Point<Pixels>,
    bounds: Bounds<Pixels>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    if hdr.shadow_visible {
        let line_b = Bounds {
            origin: point(bounds.origin.x, bounds.origin.y + bounds.size.height - px(1.0)),
            size: size(bounds.size.width, px(1.0)),
        };
        window.paint_quad(quad(
            line_b,
            Corners::all(px(0.0)),
            argb_to_hsla(hdr.divider_argb, rec.opacity),
            Edges::all(px(0.0)),
            gpui::transparent_black(),
            BorderStyle::Solid,
        ));
    }

    let large = hdr.large_title && !hdr.collapsed;
    let fs = if large { 26.0 } else { 17.0 };
    let mut font = window.text_style().font();
    font.weight = if large { FontWeight::BOLD } else { FontWeight::SEMIBOLD };
    let run = TextRun {
        len: hdr.title.len(),
        font,
        color: argb_to_hsla(hdr.title_argb, rec.opacity),
        background_color: None,
        underline: None,
        strikethrough: None,
    };
    let shaped = window.text_system().shape_line(
        SharedString::from(hdr.title.clone()),
        px(fs),
        &[run],
        None,
    );
    let lh = fs * 1.2;
    let tx = if large {
        bounds.origin.x + px(16.0)
    } else {
        let sw: f32 = shaped.width.into();
        bounds.origin.x + px(((rec.bounds.w - sw) * 0.5).max(16.0))
    };
    let ty = if hdr.subtitle.is_some() && !large {
        bounds.origin.y + px(4.0)
    } else {
        bounds.origin.y + px(((rec.bounds.h - lh) * 0.5).max(4.0))
    };
    let _ = shaped.paint(point(tx, ty), px(lh), window, cx);

    if let Some(sub) = &hdr.subtitle {
        if !large && !sub.is_empty() {
            let sub_run = TextRun {
                len: sub.len(),
                font: window.text_style().font(),
                color: argb_to_hsla(hdr.title_argb, rec.opacity * 0.7),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let sub_shaped = window.text_system().shape_line(
                SharedString::from(sub.clone()),
                px(11.5),
                &[sub_run],
                None,
            );
            let sw: f32 = sub_shaped.width.into();
            let sx = bounds.origin.x + px(((rec.bounds.w - sw) * 0.5).max(16.0));
            let _ = sub_shaped.paint(point(sx, bounds.origin.y + px(24.0)), px(14.0), window, cx);
        }
    }

    for item in hdr.left_items.iter().chain(hdr.right_items.iter()) {
        let ib = Bounds {
            origin: point(origin.x + px(item.hit_bounds.x), origin.y + px(item.hit_bounds.y)),
            size: size(px(item.hit_bounds.w), px(item.hit_bounds.h)),
        };
        let item_opacity = if item.disabled { rec.opacity * 0.4 } else { rec.opacity };
        let icon_argb = argb_to_u32_with_opacity(hdr.tint_argb, item_opacity);
        if let Some(path_data) = item.system_image.as_deref().and_then(lookup_header_icon_path) {
            let icon_sz = 20.0f32;
            let icon_b = Bounds {
                origin: point(
                    ib.origin.x + (ib.size.width - px(icon_sz)) * 0.5,
                    ib.origin.y + (ib.size.height - px(icon_sz)) * 0.5,
                ),
                size: size(px(icon_sz), px(icon_sz)),
            };
            paint_svg_path_icon(path_data, icon_b, icon_argb, svg_cache, window);
        } else if !item.title.is_empty() {
            let mut font = window.text_style().font();
            font.weight = FontWeight::MEDIUM;
            let run = TextRun {
                len: item.title.len(),
                font,
                color: argb_to_hsla(hdr.tint_argb, item_opacity),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let shaped = window.text_system().shape_line(
                SharedString::from(item.title.clone()),
                px(13.5),
                &[run],
                None,
            );
            let sw: f32 = shaped.width.into();
            let ix = ib.origin.x + px((item.hit_bounds.w - sw) * 0.5);
            let iy = ib.origin.y + px((item.hit_bounds.h - 17.0) * 0.5);
            let _ = shaped.paint(point(ix, iy), px(17.0), window, cx);
        }
        if let Some(badge) = &item.badge {
            paint_badge(
                ib.origin.x + ib.size.width - px(2.0),
                ib.origin.y,
                badge,
                item_opacity,
                window,
                cx,
            );
        }
    }
}

pub(super) fn paint_tabbar_content(
    rec: &PaintRecord,
    tb: &TabBarPaint,
    origin: Point<Pixels>,
    bounds: Bounds<Pixels>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let div_b = Bounds {
        origin: bounds.origin,
        size: size(bounds.size.width, px(1.0)),
    };
    window.paint_quad(quad(
        div_b,
        Corners::all(px(0.0)),
        argb_to_hsla(tb.divider_argb, rec.opacity),
        Edges::all(px(0.0)),
        gpui::transparent_black(),
        BorderStyle::Solid,
    ));
    for item in &tb.items {
        let ib = Bounds {
            origin: point(origin.x + px(item.hit_bounds.x), origin.y + px(item.hit_bounds.y)),
            size: size(px(item.hit_bounds.w), px(item.hit_bounds.h)),
        };
        let item_opacity = if item.disabled { rec.opacity * 0.4 } else { rec.opacity };
        let color = if item.selected { tb.tint_argb } else { tb.inactive_tint_argb };
        let path_data = if item.selected {
            item.selected_icon_path.as_deref().or(item.icon_path.as_deref())
        } else {
            item.icon_path.as_deref()
        };
        if let Some(d) = path_data {
            let icon_sz = 22.0f32;
            let iy_off = if tb.labeled { 6.0 } else { (item.hit_bounds.h - icon_sz) * 0.5 };
            let icon_b = Bounds {
                origin: point(ib.origin.x + (ib.size.width - px(icon_sz)) * 0.5, ib.origin.y + px(iy_off)),
                size: size(px(icon_sz), px(icon_sz)),
            };
            paint_svg_path_icon(d, icon_b, argb_to_u32_with_opacity(color, item_opacity), svg_cache, window);
            if let Some(badge) = &item.badge {
                paint_badge(
                    icon_b.origin.x + icon_b.size.width + px(4.0),
                    ib.origin.y + px(2.0),
                    badge,
                    item_opacity,
                    window,
                    cx,
                );
            }
        }
        if tb.labeled && !item.title.is_empty() {
            let mut font = window.text_style().font();
            font.weight = if item.selected { FontWeight::SEMIBOLD } else { FontWeight::NORMAL };
            let run = TextRun {
                len: item.title.len(),
                font,
                color: argb_to_hsla(color, item_opacity),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let shaped = window.text_system().shape_line(
                SharedString::from(item.title.clone()),
                px(11.0),
                &[run],
                None,
            );
            let sw: f32 = shaped.width.into();
            let tx = ib.origin.x + px((item.hit_bounds.w - sw) * 0.5);
            let ty = ib.origin.y + px(31.0);
            let _ = shaped.paint(point(tx, ty), px(14.0), window, cx);
        }
    }
}
