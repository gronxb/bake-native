//! Custom GPUI `Element` (`BakeGpuiRootElement`) rendering `bake-core`'s laid-out `SceneFrame`
//! directly onto Metal (macOS) / DirectX 11 (Windows) WITHOUT duplicating GPUI's Taffy layout.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use bake_core::controls::ControlKind;
use bake_core::style::Transform2D;
use gpui::{
    App, Background, BorderStyle, Bounds, BoxShadow, ContentMask, Corners, DispatchPhase, Edges,
    Element, ElementId, FocusHandle, FontStyle, FontWeight, GlobalElementId, GlyphId, Hitbox,
    HitboxBehavior, Hsla, InspectorElementId, Interactivity, IntoElement, LayoutId, MouseButton,
    MouseDownEvent, MouseExitEvent, MouseMoveEvent, MouseUpEvent, PathBuilder, Pixels, Point, ScrollDelta,
    ScrollWheelEvent, SharedString, Size, StrikethroughStyle, Style, TextRun, UnderlineStyle,
    Window, linear_color_stop, linear_gradient, point, px, quad, rgba, size,
};

pub use crate::images::{DecodedMedia, SvgImageCache};

use crate::header_icons::{lookup_header_icon_path, svg_xml_from_path};
use crate::host::{BakeDesktopHost, wrap_text_lines_styled};
use crate::scene::{BgImagePaint, PaintContent, PaintRecord, SceneFrame};

pub type ImeRegisterFn = Rc<dyn Fn(Bounds<Pixels>, &mut Window, &mut App)>;

pub struct BakeGpuiRootElement {
    pub host: Rc<RefCell<BakeDesktopHost>>,
    pub svg_cache: Rc<RefCell<SvgImageCache>>,
    pub drag_origin: Rc<RefCell<Option<(f32, f32)>>>,
    pub focus_handle: Option<FocusHandle>,
    pub ime_register: Option<ImeRegisterFn>,
}

impl IntoElement for BakeGpuiRootElement {
    type Element = Self;

    fn into_element(self) -> Self::Element {
        self
    }
}

pub struct BakePrepaintState {
    pub scene: SceneFrame,
    pub hitbox: Hitbox,
    views: HashMap<usize, gpui::AnyElement>,
}

impl BakePrepaintState {
    fn new(
        scene: SceneFrame,
        hitbox: Hitbox,
        host: &BakeDesktopHost,
        origin: Point<Pixels>,
        window: &mut Window,
        cx: &mut App,
    ) -> Self {
        let mut views = HashMap::new();
        if !host.views.is_empty() {
            for rec in &scene.records {
                let Some(mut element) = host.view_element(rec) else { continue };
                let bounds = rec.world_aabb();
                let mask = rec.content_clip.or(rec.clip_rect).map(|clip| ContentMask {
                    bounds: Bounds {
                        origin: point(origin.x + px(clip.x), origin.y + px(clip.y)),
                        size: size(px(clip.w), px(clip.h)),
                    },
                });
                window.with_content_mask(mask, |window| {
                    element.prepaint_as_root(
                        point(origin.x + px(bounds.x), origin.y + px(bounds.y)),
                        size(px(bounds.w), px(bounds.h)).into(),
                        window,
                        cx,
                    );
                });
                views.insert(rec.node_ptr, element);
            }
        }
        Self { scene, hitbox, views }
    }
}

/// Paint GPUI primitives (`window.paint_image`, etc.) with hardware GPU opacity via
/// `Interactivity`'s `base_style.opacity`, avoiding per-frame CPU pixel re-rasterization and
/// GPU sprite-atlas re-uploads during `fade-in` / opacity animations.
fn paint_with_opacity(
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

#[inline]
pub fn preblend_argb_over_backdrop(fg_argb: u32, backdrop_argb: u32, group_opacity: f32) -> u32 {
    let p = group_opacity.clamp(0.0, 1.0);
    let q = 1.0 - p;
    let a = (fg_argb >> 24) & 0xFF;
    let fr = ((fg_argb >> 16) & 0xFF) as f32;
    let fg = ((fg_argb >> 8) & 0xFF) as f32;
    let fb = (fg_argb & 0xFF) as f32;
    let br = ((backdrop_argb >> 16) & 0xFF) as f32;
    let bg = ((backdrop_argb >> 8) & 0xFF) as f32;
    let bb = (backdrop_argb & 0xFF) as f32;
    let r = (p * fr + q * br).round().clamp(0.0, 255.0) as u32;
    let g = (p * fg + q * bg).round().clamp(0.0, 255.0) as u32;
    let b = (p * fb + q * bb).round().clamp(0.0, 255.0) as u32;
    (a << 24) | (r << 16) | (g << 8) | b
}

#[inline]
pub(crate) fn argb_to_hsla(argb: u32, opacity: f32) -> Hsla {
    let a = ((argb >> 24) & 0xFF) as f32 / 255.0 * opacity;
    let r = (argb >> 16) & 0xFF;
    let g = (argb >> 8) & 0xFF;
    let b = argb & 0xFF;
    let rgba_u32 = (r << 24) | (g << 16) | (b << 8) | ((a.clamp(0.0, 1.0) * 255.0).round() as u32);
    rgba(rgba_u32).into()
}

#[inline]
pub(crate) fn font_weight_from_u16(w: u16) -> FontWeight {
    match w {
        0..=150 => FontWeight::THIN,
        151..=250 => FontWeight::EXTRA_LIGHT,
        251..=350 => FontWeight::LIGHT,
        351..=450 => FontWeight::NORMAL,
        451..=550 => FontWeight::MEDIUM,
        551..=650 => FontWeight::SEMIBOLD,
        651..=750 => FontWeight::BOLD,
        751..=850 => FontWeight::EXTRA_BOLD,
        _ => FontWeight::BLACK,
    }
}

fn inset_bounds(b: Bounds<Pixels>, insets: [f32; 4]) -> Bounds<Pixels> {
    let bw: f32 = b.size.width.into();
    let bh: f32 = b.size.height.into();
    // The text line can extend above and below the inline box. Its vertical
    // insets include signed half-leading from the core's line_box_frame.
    let t = insets[0];
    let r = insets[1].max(0.0);
    let bot = insets[2];
    let l = insets[3].max(0.0);
    Bounds {
        origin: point(b.origin.x + px(l), b.origin.y + px(t)),
        size: size(px((bw - l - r).max(0.0)), px((bh - t - bot).max(0.0))),
    }
}

pub(crate) fn clamp_css_radii(r: [f32; 4], w: f32, h: f32) -> [f32; 4] {
    if w <= 0.0 || h <= 0.0 {
        return [0.0; 4];
    }
    let cap = w.max(h);
    let mut out = [
        if r[0].is_finite() { r[0].clamp(0.0, cap) } else { cap },
        if r[1].is_finite() { r[1].clamp(0.0, cap) } else { cap },
        if r[2].is_finite() { r[2].clamp(0.0, cap) } else { cap },
        if r[3].is_finite() { r[3].clamp(0.0, cap) } else { cap },
    ];
    let mut scale = 1.0f32;
    let top = out[0] + out[1];
    if top > w {
        scale = scale.min(w / top);
    }
    let bot = out[2] + out[3];
    if bot > w {
        scale = scale.min(w / bot);
    }
    let left = out[0] + out[3];
    if left > h {
        scale = scale.min(h / left);
    }
    let right = out[1] + out[2];
    if right > h {
        scale = scale.min(h / right);
    }
    if scale < 1.0 {
        for v in &mut out {
            *v *= scale;
        }
    }
    out
}

fn inset_corners(c: Corners<Pixels>, insets: [f32; 4]) -> Corners<Pixels> {
    let [t, r, b, l] = insets.map(|v| v.max(0.0));
    Corners {
        top_left: px((f32::from(c.top_left) - t.max(l)).max(0.0)),
        top_right: px((f32::from(c.top_right) - t.max(r)).max(0.0)),
        bottom_right: px((f32::from(c.bottom_right) - b.max(r)).max(0.0)),
        bottom_left: px((f32::from(c.bottom_left) - b.max(l)).max(0.0)),
    }
}

fn compute_object_fit_box(
    nat_w: f32,
    nat_h: f32,
    cw: f32,
    ch: f32,
    object_fit: u8,
    pos_x_pct: f32,
    pos_x_px: f32,
    pos_y_pct: f32,
    pos_y_px: f32,
) -> (f32, f32, f32, f32) {
    let nw = nat_w.max(1.0);
    let nh = nat_h.max(1.0);
    let (dw, dh) = match object_fit {
        // contain
        1 => {
            let s = (cw / nw).min(ch / nh);
            (nw * s, nh * s)
        }
        // fill
        2 => (cw, ch),
        // none
        3 => (nw, nh),
        // scale-down
        4 => {
            let s = 1.0f32.min((cw / nw).min(ch / nh));
            (nw * s, nh * s)
        }
        // cover (0 / default)
        _ => {
            let s = (cw / nw).max(ch / nh);
            (nw * s, nh * s)
        }
    };
    let dx = (cw - dw) * pos_x_pct + pos_x_px;
    let dy = (ch - dh) * pos_y_pct + pos_y_px;
    (dx, dy, dw, dh)
}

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

fn paint_bg_image(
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
    // CSS positions and sizes the tile in the padding box, then repeats it to the clip edge.
    let [top, right, bottom, left] = if rec.border_is_ring {
        [0.0; 4]
    } else {
        rec.border_widths.map(|width| width.max(0.0))
    };
    let area_w = (bw - left - right).max(0.0);
    let area_h = (bh - top - bottom).max(0.0);
    let (draw_w, draw_h) = match spec.size_mode {
        // cover
        1 => {
            let s = (area_w / nat_w).max(area_h / nat_h);
            (nat_w * s, nat_h * s)
        }
        // contain
        2 => {
            let s = (area_w / nat_w).min(area_h / nat_h);
            (nat_w * s, nat_h * s)
        }
        // explicit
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
    let img_opt = match media {
        DecodedMedia::Raster { image, .. } => Some(image),
        DecodedMedia::Svg { xml, .. } => {
            let pw = (draw_w * scale).round().max(1.0) as u32;
            let ph = (draw_h * scale).round().max(1.0) as u32;
            svg_cache
                .borrow_mut()
                .get_or_rasterize_scaled(&xml, draw_w, draw_h, pw, ph)
        }
    };
    let Some(img) = img_opt else {
        return;
    };

    let origin_x = left + (area_w - draw_w) * spec.pos_x_pct + spec.pos_x_px;
    let origin_y = top + (area_h - draw_h) * spec.pos_y_pct + spec.pos_y_px;
    let rep_x = (spec.repeat_mode & 1) != 0;
    let rep_y = (spec.repeat_mode & 2) != 0;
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

    let single_full = !rep_x
        && !rep_y
        && origin_x.abs() < 0.5
        && origin_y.abs() < 0.5
        && (draw_w - bw).abs() < 0.5
        && (draw_h - bh).abs() < 0.5;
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

fn map_transformed_pt(origin: Point<Pixels>, t: Transform2D, x: f32, y: f32) -> Point<Pixels> {
    let wx = t.a * x + t.c * y + t.tx;
    let wy = t.b * x + t.d * y + t.ty;
    point(origin.x + px(wx), origin.y + px(wy))
}

/// Elliptical corner radii (tl, tr, br, bl, each [horizontal, vertical]) scaled down together
/// until adjacent radii fit each side (CSS Backgrounds 3 §5.5).
fn clamp_css_radii_xy(r: [[f32; 2]; 4], w: f32, h: f32) -> [[f32; 2]; 4] {
    if w <= 0.0 || h <= 0.0 {
        return [[0.0; 2]; 4];
    }
    let r = r.map(|c| c.map(|v| if v.is_finite() { v.max(0.0) } else { w.max(h) }));
    let fit = |len: f32, sum: f32| if sum > len { len / sum } else { 1.0 };
    let scale = fit(w, r[0][0] + r[1][0])
        .min(fit(w, r[3][0] + r[2][0]))
        .min(fit(h, r[0][1] + r[3][1]))
        .min(fit(h, r[1][1] + r[2][1]));
    r.map(|c| c.map(|v| v * scale))
}

/// The rounded rect `w` x `h` at local `at` (x, y) of a transformed box, as a path.
fn build_transformed_rect_path(
    origin: Point<Pixels>,
    at: (f32, f32),
    w: f32,
    h: f32,
    radii: [f32; 4],
    t: Transform2D,
    stroke_width: Option<f32>,
) -> Option<gpui::Path<Pixels>> {
    build_transformed_ellipse_rect_path(origin, at, w, h, radii.map(|r| [r, r]), t, stroke_width)
}

/// The rect `w` x `h` at local `at` (x, y) of a transformed box with elliptical corners (tl, tr,
/// br, bl, each [horizontal, vertical] radius), as a path.
fn build_transformed_ellipse_rect_path(
    origin: Point<Pixels>,
    at: (f32, f32),
    w: f32,
    h: f32,
    radii: [[f32; 2]; 4],
    t: Transform2D,
    stroke_width: Option<f32>,
) -> Option<gpui::Path<Pixels>> {
    if w <= 0.1 || h <= 0.1 {
        return None;
    }
    let [[tlx, tly], [trx, try_], [brx, bry], [blx, bly]] = clamp_css_radii_xy(radii, w, h);
    let mut pb = match stroke_width {
        Some(sw) => PathBuilder::stroke(px(sw)),
        None => PathBuilder::fill(),
    };
    let pt = |x: f32, y: f32| map_transformed_pt(origin, t, at.0 + x, at.1 + y);
    // A quarter ellipse as one cubic: control points at K of each radius from the end points.
    const K: f32 = 0.552_284_8;

    pb.move_to(pt(tlx, 0.0));
    pb.line_to(pt(w - trx, 0.0));
    if trx > 0.0 && try_ > 0.0 {
        pb.cubic_bezier_to(pt(w, try_), pt(w - trx * (1.0 - K), 0.0), pt(w, try_ * (1.0 - K)));
    }
    pb.line_to(pt(w, h - bry));
    if brx > 0.0 && bry > 0.0 {
        pb.cubic_bezier_to(pt(w - brx, h), pt(w, h - bry * (1.0 - K)), pt(w - brx * (1.0 - K), h));
    }
    pb.line_to(pt(blx, h));
    if blx > 0.0 && bly > 0.0 {
        pb.cubic_bezier_to(pt(0.0, h - bly), pt(blx * (1.0 - K), h), pt(0.0, h - bly * (1.0 - K)));
    }
    pb.line_to(pt(0.0, tly));
    if tlx > 0.0 && tly > 0.0 {
        pb.cubic_bezier_to(pt(tlx, 0.0), pt(0.0, tly * (1.0 - K)), pt(tlx * (1.0 - K), 0.0));
    }
    pb.close();
    pb.build().ok()
}

/// Transparent background carrying `bc`'s RGB so GPUI's `quad_fragment` shader
/// (`mix(background_color, over(background_color, border_color), inner_aa)`) does not blend RGB
/// toward black along anti-aliased inner rounded corners.
#[inline]
pub fn border_only_quad_bg(bc: Hsla) -> Hsla {
    Hsla { a: 0.0, ..bc }
}

/// Outer bounds and corner radii for a CSS spread-only `box-shadow` (Tailwind `ring-*`):
/// expands outward by `[top, right, bottom, left]` and adds the adjacent spread width to each
/// non-zero corner radius (CSS Backgrounds & Borders 3 §7.1).
pub fn ring_quad_bounds_and_corners(
    bounds: Bounds<Pixels>,
    clamped_r: [f32; 4],
    widths: [f32; 4],
) -> (Bounds<Pixels>, Corners<Pixels>) {
    let [t, r, b, l] = widths.map(|w| w.max(0.0));
    let ring_bounds = Bounds {
        origin: point(bounds.origin.x - px(l), bounds.origin.y - px(t)),
        size: size(bounds.size.width + px(l + r), bounds.size.height + px(t + b)),
    };
    let spread = |rad: f32, wa: f32, wb: f32| -> Pixels {
        if rad > 0.0 { px(rad + wa.max(wb)) } else { px(0.0) }
    };
    let ring_corners = Corners {
        top_left: spread(clamped_r[0], t, l),
        top_right: spread(clamped_r[1], t, r),
        bottom_right: spread(clamped_r[2], b, r),
        bottom_left: spread(clamped_r[3], b, l),
    };
    (ring_bounds, ring_corners)
}

/// Compute the `origin.y` passed to `ShapedLine::paint(_, lh, ...)` so GPUI places the baseline
/// at Blink's exact device-pixel baseline (`round_device(y_line_top + half_leading_above + asc_r)`).
///
/// GPUI's `paint_line` places glyphs at `origin.y + (lh + shaped_asc - shaped_desc) * 0.5`, using
/// unrounded font metrics and floating-point half-leading; worse, on macOS GPUI 0.2.2 any non-zero
/// `subpixel_variant.y` shifts CoreGraphics glyphs in the wrong vertical direction. Pinning the
/// resulting baseline onto the exact Blink integer device pixel (+1/1024 device-px epsilon so
/// float subtraction never underflows an integer boundary) guarantees `subpixel_variant.y == 0`
/// and exact Blink baseline parity across 1x/2x/3x.
pub fn blink_aligned_paint_y(
    y_line_top: f32,
    lh: f32,
    font_asc: f32,
    font_desc: f32,
    shaped_asc: f32,
    shaped_desc: f32,
    scale: f32,
) -> f32 {
    let s = if scale > 0.0 && scale.is_finite() { scale as f64 } else { 1.0 };
    let asc_r = bake_text::round_device(f64::from(font_asc.abs()), s) as f32;
    let desc_r = bake_text::round_device(f64::from(font_desc.abs()), s) as f32;
    let content_area = asc_r + desc_r;
    let above = bake_core::doc::half_leading_above(lh - content_area, s as f32);
    let target_baseline = bake_text::round_device(f64::from(y_line_top + above + asc_r), s) as f32;
    let gpui_baseline = (lh + shaped_asc - shaped_desc) * 0.5;
    target_baseline - gpui_baseline + (1.0 / (1024.0 * s as f32))
}

/// Compute a glyph's horizontal position when CSS `letter-spacing` is non-zero while preserving
/// full CoreText/DirectWrite shaping (including `GPOS` kerning pairs like `Ac` in `"Accordion"`).
/// Construct a `gpui::GlyphId` (`#[repr(C)] pub struct GlyphId(pub(crate) u32)`) from a raw
/// OpenType `cmap` glyph index so macOS inserted ellipses can bypass CoreText's mandatory `en`
/// `locl` substitution and match Blink's Common-script ellipsis glyph.
#[inline]
pub(crate) fn raw_glyph_id(gid: u32) -> GlyphId {
    const _: () = assert!(
        std::mem::size_of::<GlyphId>() == std::mem::size_of::<u32>()
            && std::mem::align_of::<GlyphId>() == std::mem::align_of::<u32>()
    );
    // SAFETY: `gpui::GlyphId` is `#[repr(C)] struct GlyphId(u32)` (verified by const assert above).
    unsafe { std::mem::transmute::<u32, GlyphId>(gid) }
}

pub(crate) fn letter_spaced_glyph_x(
    text: &str,
    glyph_byte_index: usize,
    shaped_x: f32,
    letter_spacing: f32,
) -> f32 {
    let clamped = glyph_byte_index.min(text.len());
    let char_idx = text[..clamped].chars().count();
    shaped_x + letter_spacing * (char_idx as f32)
}

/// Compensate for GPUI 0.2.2's linear sRGB (`BGRA8Unorm`) blending of `kCGImageAlphaOnly`
/// monochrome glyph masks on macOS when painting light text over a darker background.
///
/// CoreGraphics / Skia composites glyph coverage `c` with gamma-2.0 blending
/// (`sqrt((1-c)*bg^2 + c*fg^2)`), which makes edge pixels brighter than linear sRGB
/// (`(1-c)*bg + c*fg`) whenever `fg > bg`. Painting a second aligned pass with opacity `k`
/// produces effective coverage `c + k*c*(1-c)` (0 at c=0, 1 at c=1, pure fg/bg blend with
/// zero centroid shift). Returns `0.0` for dark-on-light text.
pub(crate) fn light_on_dark_gamma_boost(fg_argb: u32, bg_argb: u32) -> f32 {
    let srgb_lum = |argb: u32| -> f32 {
        let r = ((argb >> 16) & 0xFF) as f32 / 255.0;
        let g = ((argb >> 8) & 0xFF) as f32 / 255.0;
        let b = (argb & 0xFF) as f32 / 255.0;
        0.2126 * r + 0.7152 * g + 0.0722 * b
    };
    let l_fg = srgb_lum(fg_argb);
    let l_bg = srgb_lum(bg_argb);
    let diff = l_fg - l_bg;
    if diff <= 0.15 {
        return 0.0;
    }
    let out_gamma = (0.5 * l_fg * l_fg + 0.5 * l_bg * l_bg).sqrt();
    let out_lin = 0.5 * (l_fg + l_bg);
    let delta_c = ((out_gamma - out_lin) / diff).max(0.0);
    (delta_c * 2.8).clamp(0.0, 0.55)
}

fn snapped_box(bounds: Bounds<Pixels>, scale: f32) -> Bounds<Pixels> {
    let snap = |v: Pixels| px(bake_core::doc::snap_edge(f32::from(v), scale));
    let start = bounds.origin.map(snap);
    let end = bounds.bottom_right().map(snap);
    Bounds { origin: start, size: size(end.x - start.x, end.y - start.y) }
}

// Blink snaps the SVG viewport origin while retaining the path's fractional dimensions.
fn svg_bitmap(bounds: Bounds<Pixels>, scale: f32) -> (Bounds<Pixels>, u32, u32, Transform2D) {
    let axis = |start: Pixels, length: Pixels| {
        let w = f32::from(length) * scale;
        let pixels = w.ceil().max(1.0);
        (px(bake_core::doc::snap_edge(f32::from(start), scale)), pixels as u32, (w - pixels) * 0.5)
    };
    let (x, w, tx) = axis(bounds.origin.x, bounds.size.width);
    let (y, h, ty) = axis(bounds.origin.y, bounds.size.height);
    let bitmap = Bounds { origin: point(x, y), size: size(px(w as f32 / scale), px(h as f32 / scale)) };
    (bitmap, w, h, Transform2D { a: scale, d: scale, tx, ty, ..Transform2D::IDENTITY })
}

/// Paint CSS per-side borders when the four sides do not share one uniform color
/// (e.g. `border-top: 1px solid #ccc; border-left: 3px solid transparent;` or an accent left bar).
/// Each visible side is drawn as its exact CSS mitered trapezoid (or a fast quad when its adjacent
/// border widths are zero).
fn paint_per_side_borders(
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

fn paint_record(
    rec: &PaintRecord,
    view: Option<&mut gpui::AnyElement>,
    origin: Point<Pixels>,
    default_font: Option<&str>,
    single_face_font: bool,
    ellipsis_cmap_glyph: Option<u32>,
    app_fonts: &Rc<RefCell<crate::fonts::AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let general_xform = rec.has_general_transform();
    let aabb = rec.world_aabb();
    let bounds = if general_xform {
        Bounds {
            origin: point(origin.x + px(aabb.x), origin.y + px(aabb.y)),
            size: size(px(aabb.w.max(0.0)), px(aabb.h.max(0.0))),
        }
    } else {
        Bounds {
            origin: point(origin.x + px(rec.bounds.x), origin.y + px(rec.bounds.y)),
            size: size(px(rec.bounds.w.max(0.0)), px(rec.bounds.h.max(0.0))),
        }
    };
    let clamped_r = clamp_css_radii(rec.radius, rec.bounds.w.max(0.0), rec.bounds.h.max(0.0));
    let corners = Corners {
        top_left: px(clamped_r[0]),
        top_right: px(clamped_r[1]),
        bottom_right: px(clamped_r[2]),
        bottom_left: px(clamped_r[3]),
    };

    let draw_inner = |window: &mut Window, cx: &mut App| {
        // Snap both box edges independently. Text keeps its fractional layout origin.
        let content_bounds = bounds;
        let bounds = if general_xform { bounds } else { snapped_box(bounds, window.scale_factor()) };
        let subpixel_rounded = |b: Bounds<Pixels>, s: f32| -> (Bounds<Pixels>, u8, u8) {
            let s = s.max(1.0);
            let qx = (f32::from(b.origin.x) * s * 4.0).round() as i32;
            let qy = (f32::from(b.origin.y) * s * 4.0).round() as i32;
            let sub_x = qx.rem_euclid(4) as u8;
            let sub_y = qy.rem_euclid(4) as u8;
            if sub_x == 0 && sub_y == 0 {
                return (b, 0, 0);
            }
            let ox = (qx - sub_x as i32) as f32 / (4.0 * s);
            let oy = (qy - sub_y as i32) as f32 / (4.0 * s);
            let pw = if sub_x > 0 { 1.0 / s } else { 0.0 };
            let ph = if sub_y > 0 { 1.0 / s } else { 0.0 };
            (
                Bounds {
                    origin: point(px(ox), px(oy)),
                    size: size(b.size.width + px(pw), b.size.height + px(ph)),
                },
                sub_x,
                sub_y,
            )
        };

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
                    border_widths: if real_border { rec.border_widths } else { [0.0; 4] },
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
            // `ShadowSpec` carries RGB in `color_argb` and effective opacity in `opacity` (for
            // CSS `box-shadow`, `css_bridge` stores `s.color.a` in both). Strip `color_argb`'s
            // alpha byte when `opacity > 0` so alpha is never squared (`0.1 * 0.1 = 0.01`).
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
        let box_color = |argb: u32| -> Hsla {
            if rec.opacity_group_has_ancestor_bg {
                if let Some(grp) = rec.opacity_group {
                    return argb_to_hsla(
                        preblend_argb_over_backdrop(argb, grp.backdrop_argb, grp.group_opacity),
                        grp.inner_opacity,
                    );
                }
            }
            argb_to_hsla(argb, rec.opacity)
        };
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
        // GPUI's distance field differs from Chromium/Skia along rounded corners and rings.
        // Rasterize opaque rounded boxes (including `background-clip: padding-box` with a
        // transparent border) through `DecorationCache` so corners and fractional subpixel
        // positions (e.g. `-translate-y-1/2` modals at `.5px` on 1x) match Chromium pixel-for-pixel.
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
                    && svg_cache.borrow_mut().decorations.get(
                        crate::decorations::Decoration::Rounded {
                            radii: clamped_r,
                            widths: if has_border { rec.border_widths } else { [0.0; 4] },
                            border: if has_border { uniform_border_argb } else { 0 },
                            background: rec.bg_argb,
                            padding_clip: false,
                            sub_x: rounded_sx,
                            sub_y: rounded_sy,
                        },
                        rounded_bounds.size.width.into(), rounded_bounds.size.height.into(), scale,
                    ).is_some_and(|image| {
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
                // `background-clip: padding-box`: the padding box, inside the border.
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
                    // `background-clip: padding-box`: the background inside the border, then the
                    // border over nothing (a translucent border shows what is behind the box).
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
                            // An elliptical inner corner (unequal adjacent borders): a quad's corners
                            // are circular, so the padding box is a path.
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
                            // Matching opaque fill and border form a single silhouette. With group
                            // opacity, painting both at the edge would composite it twice.
                            let fill_only = has_media_layer || !has_border || (!has_grad && rec.bg_argb == uniform_border_argb
                                && rec.bg_argb >> 24 == 255);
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
            let (grad_bounds, grad_radii) = if let Some(([t, r, b, l], radii)) = padding_box {
                let w = (f32::from(bounds.size.width) - l - r).max(0.0);
                let h = (f32::from(bounds.size.height) - t - b).max(0.0);
                (
                    Bounds::new(bounds.origin + point(px(l), px(t)), size(px(w), px(h))),
                    radii.map(|[x, y]| x.min(y)),
                )
            } else {
                (bounds, clamped_r)
            };
            let image = svg_cache.borrow_mut().decorations.get(
                crate::decorations::Decoration::Gradient {
                    bg: rec.css_background.clone(),
                    radii: grad_radii,
                    background: rec.bg_argb,
                },
                grad_bounds.size.width.into(), grad_bounds.size.height.into(), window.scale_factor(),
            ).expect("gradient raster is infallible");
            paint_with_opacity(rec.opacity, grad_bounds, window, cx, |window, _cx| {
                let _ = window.paint_image(grad_bounds, Corners::all(px(0.0)), image, 0, false);
            });
        }
        if let Some(bg_img) = &rec.bg_image {
            paint_bg_image(bounds, corners, rec, bg_img, svg_cache, window, cx);
        }

        // 3. Leaf content
        let bounds = content_bounds;
        let paint_content = |window: &mut Window, cx: &mut App| match &rec.content {
            PaintContent::Box => {}
            PaintContent::Text {
                text,
                color_argb,
                font_size,
                font_family,
                font_weight,
                font_synthesis_weight,
                font_synthesis_style,
                smoothing,
                italic,
                line_height,
                text_align,
                max_lines,
                ellipsis,
                preserve_spaces,
                nowrap,
                word_break,
                rtl,
                bg_argb,
                text_decoration,
                letter_spacing,
                insets,
                ..
            } => {
                if !text.is_empty() {
                    let text_bounds = inset_bounds(bounds, *insets);
                    let content_w: f32 = text_bounds.size.width.into();
                    let content_h: f32 = text_bounds.size.height.into();
                    let use_bake_text_win = cfg!(target_os = "windows")
                        && bake_text::TextSystem::installed().is_some();
                    let use_custom_faces = content_w > 0.5
                        && content_h > 0.5
                        && (use_bake_text_win
                            || (cfg!(target_os = "macos")
                                && app_fonts
                                    .borrow()
                                    .should_use_custom_faces(font_family, default_font, Some(text), *rtl)));
                    if use_custom_faces {
                        let scale = window.scale_factor();
                        let s = f64::from(scale).max(1.0);
                        let (font_asc, font_desc, natural_lh) = app_fonts
                            .borrow_mut()
                            .line_metrics(font_family, default_font, *font_size, *font_weight, *italic)
                            .unwrap_or((*font_size * 0.8, *font_size * 0.2, *font_size * 1.2));
                        let lh_f = if *line_height > 0.0 { *line_height } else { natural_lh };
                        let lh = px(lh_f);
                        let ls = *letter_spacing;
                        let has_ls = ls.abs() > 0.01;
                        let single_w = if !text.contains('\n') {
                            let base = app_fonts
                                .borrow_mut()
                                .measure_line_width(text, font_family, default_font, *font_size, *font_weight, *italic)
                                .unwrap_or(0.0);
                            if has_ls {
                                (base + ls * (text.chars().count() as f32)).max(0.0)
                            } else {
                                base
                            }
                        } else {
                            f32::INFINITY
                        };
                        let fits_single = !text.contains('\n')
                            && !*ellipsis
                            && (content_w <= 0.0
                                || single_w <= content_w
                                || (*max_lines != 1
                                    && content_h <= lh_f * 1.65
                                    && single_w <= content_w + 8.0));
                        let wrapped = if fits_single {
                            vec![(text.to_owned(), false)]
                        } else {
                            wrap_text_lines_styled(
                                text,
                                content_w,
                                *max_lines,
                                *ellipsis,
                                *preserve_spaces,
                                *nowrap,
                                *word_break,
                                |seg| {
                                    if seg.is_empty() {
                                        return 0.0;
                                    }
                                    if *ellipsis && seg == "…" {
                                        return app_fonts
                                            .borrow_mut()
                                            .ellipsis_width(font_family, default_font, *font_size, *font_weight, *italic)
                                            .unwrap_or(0.0);
                                    }
                                    let base = app_fonts
                                        .borrow_mut()
                                        .measure_line_width(seg, font_family, default_font, *font_size, *font_weight, *italic)
                                        .unwrap_or(0.0);
                                    if has_ls {
                                        (base + ls * (seg.chars().count() as f32)).max(0.0)
                                    } else {
                                        base
                                    }
                                },
                            )
                        };
                        let center_y = matches!(
                            rec.tag,
                            bake_core::tags::Tag::Button
                                | bake_core::tags::Tag::Td
                                | bake_core::tags::Tag::Th
                        );
                        let total_h = lh * (wrapped.len() as f32);
                        let y_start = if center_y && wrapped.len() <= 1 {
                            ((text_bounds.size.height - total_h) * 0.5).max(px(0.0))
                        } else {
                            px(0.0)
                        };
                        let asc_r = bake_text::round_device(f64::from(font_asc.abs()), s) as f32;
                        let desc_r = bake_text::round_device(f64::from(font_desc.abs()), s) as f32;
                        let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), s as f32);
                        let smooth_u8 = match smoothing {
                            bake_css::CssFontSmoothing::Auto => 0,
                            bake_css::CssFontSmoothing::Antialiased => 1,
                            bake_css::CssFontSmoothing::SubpixelAntialiased => 2,
                            bake_css::CssFontSmoothing::None => 3,
                        };
                        let own_bg_painted = ((rec.bg_argb >> 24) & 0xFF) > 0;
                        let eff_argb = if let Some(grp) = rec
                            .opacity_group
                            .filter(|_| rec.opacity_group_has_ancestor_bg || own_bg_painted)
                        {
                            preblend_argb_over_backdrop(*color_argb, grp.backdrop_argb, grp.group_opacity)
                        } else {
                            *color_argb
                        };
                        let eff_opacity = if let Some(grp) = rec
                            .opacity_group
                            .filter(|_| rec.opacity_group_has_ancestor_bg || own_bg_painted)
                        {
                            grp.inner_opacity
                        } else {
                            rec.opacity
                        };
                        for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
                            if line.is_empty() && !*has_ell {
                                continue;
                            }
                            let align_str = if matches!(*text_align, 1 | 2) && !*has_ell {
                                line.trim_end_matches(' ')
                            } else {
                                line.as_str()
                            };
                            let base_line_w = if align_str.is_empty() {
                                0.0
                            } else {
                                app_fonts
                                    .borrow_mut()
                                    .measure_line_width(align_str, font_family, default_font, *font_size, *font_weight, *italic)
                                    .unwrap_or(0.0)
                            };
                            let ell_w = if *has_ell {
                                app_fonts
                                    .borrow_mut()
                                    .ellipsis_width(font_family, default_font, *font_size, *font_weight, *italic)
                                    .unwrap_or(0.0)
                            } else {
                                0.0
                            };
                            let line_w = (if has_ls {
                                (base_line_w + ls * (align_str.chars().count() as f32)).max(0.0)
                            } else {
                                base_line_w
                            }) + ell_w;
                            let x_off = match *text_align {
                                1 => ((content_w - line_w) * 0.5).max(0.0),
                                2 => (content_w - line_w).max(0.0),
                                _ => 0.0,
                            };
                            let x_pos = f32::from(text_bounds.origin.x) + x_off;
                            let y_pos = f32::from(text_bounds.origin.y + y_start + lh * (idx as f32));
                            let target_baseline =
                                bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
                            let x_snapped = (x_pos * scale * 4.0).round() * 0.25;
                            let quarter_x = ((x_snapped - x_snapped.floor()) * 4.0).floor() as u8;
                            if !rec.css_effects.text_shadow.is_empty() {
                                // Blink paints blurred shadows via `SkDropShadowImageFilter` over the
                                // foreground mask (`*color_argb`), while unblurred (`blur == 0`) shadows
                                // paint directly with the shadow's own color (`SkTMaskGamma` bucket).
                                for shadow in rec.css_effects.text_shadow.iter().rev() {
                                    let shadow_mask_argb = if shadow.blur > 0.0 {
                                        *color_argb
                                    } else {
                                        let sr = (shadow.color.r.clamp(0.0, 1.0) * 255.0).round() as u32;
                                        let sg = (shadow.color.g.clamp(0.0, 1.0) * 255.0).round() as u32;
                                        let sb = (shadow.color.b.clamp(0.0, 1.0) * 255.0).round() as u32;
                                        0xFF00_0000 | (sr << 16) | (sg << 8) | sb
                                    };
                                    if let Some(rl) = app_fonts.borrow_mut().raster_line(
                                        line.as_str(),
                                        *has_ell,
                                        font_family,
                                        default_font,
                                        *font_size,
                                        *font_weight,
                                        *italic,
                                        *font_synthesis_weight,
                                        *font_synthesis_style,
                                        0xFFFF_FFFF,
                                        shadow_mask_argb,
                                        *smoothing,
                                        scale,
                                        quarter_x,
                                        ls,
                                        *rtl,
                                    ) {
                                        let cw = rl.image.width();
                                        let ch = rl.image.height();
                                        let combined: Vec<u8> = rl.image.pixels().map(|p| p[3]).collect();
                                        if let Some((simg, ox, oy)) = crate::effects::raster_text_shadows(
                                            &combined,
                                            cw,
                                            ch,
                                            std::slice::from_ref(shadow),
                                            scale,
                                        ) {
                                            let sw = simg.width() as f32 / scale;
                                            let sh = simg.height() as f32 / scale;
                                            let render_img = std::sync::Arc::new(gpui::RenderImage::new(
                                                smallvec::smallvec![image::Frame::new(simg)],
                                            ));
                                            let min_x = (x_snapped.floor() + rl.offset_x * scale).round() as i32;
                                            let min_y = ((target_baseline + rl.offset_y) * scale).round() as i32;
                                            let s_bounds = Bounds {
                                                origin: point(
                                                    px((min_x + ox) as f32 / scale),
                                                    px((min_y + oy) as f32 / scale),
                                                ),
                                                size: size(px(sw), px(sh)),
                                            };
                                            paint_with_opacity(eff_opacity, s_bounds, window, cx, |window, _cx| {
                                                let _ = window.paint_image(
                                                    s_bounds,
                                                    Corners::all(px(0.0)),
                                                    render_img,
                                                    0,
                                                    false,
                                                );
                                            });
                                        }
                                    }
                                }
                            }
                            let key = crate::fonts::FontLineKey {
                                text: line.clone(),
                                has_ell: *has_ell,
                                families: font_family.as_ref().clone(),
                                font_size_bits: font_size.to_bits(),
                                weight: *font_weight,
                                italic: *italic,
                                font_synthesis_weight: *font_synthesis_weight,
                                font_synthesis_style: *font_synthesis_style,
                                argb: eff_argb,
                                mask_argb: *color_argb,
                                smoothing: smooth_u8,
                                scale_bits: scale.to_bits(),
                                quarter_x,
                                letter_spacing_bits: ls.to_bits(),
                                rtl: *rtl,
                            };
                            if let Some((img, ox, oy, iw, ih, _, _, _)) =
                                svg_cache.borrow_mut().get_or_raster_font_line(key, || {
                                    app_fonts.borrow_mut().raster_line(
                                        line.as_str(),
                                        *has_ell,
                                        font_family,
                                        default_font,
                                        *font_size,
                                        *font_weight,
                                        *italic,
                                        *font_synthesis_weight,
                                        *font_synthesis_style,
                                        eff_argb,
                                        *color_argb,
                                        *smoothing,
                                        scale,
                                        quarter_x,
                                        ls,
                                        *rtl,
                                    )
                                })
                            {
                                let img_bounds = Bounds {
                                    origin: point(
                                        px(x_snapped.floor() / scale + ox),
                                        px(target_baseline + oy),
                                    ),
                                    size: size(px(iw), px(ih)),
                                };
                                paint_with_opacity(eff_opacity, img_bounds, window, cx, |window, _cx| {
                                    let _ = window.paint_image(
                                        img_bounds,
                                        Corners::all(px(0.0)),
                                        img,
                                        0,
                                        false,
                                    );
                                });
                            }
                            if (*text_decoration & 3) != 0 && line_w > 0.5 {
                                let deco_color = argb_to_hsla(eff_argb, eff_opacity);
                                let thickness = (1.0 / scale).max(1.0);
                                if (*text_decoration & 1) != 0 {
                                    let uy = target_baseline + (desc_r * 0.35).max(1.0);
                                    window.paint_quad(quad(
                                        Bounds::new(point(px(x_pos), px(uy)), size(px(line_w), px(thickness))),
                                        Corners::all(px(0.0)),
                                        deco_color,
                                        Edges::all(px(0.0)),
                                        gpui::transparent_black(),
                                        BorderStyle::Solid,
                                    ));
                                }
                                if (*text_decoration & 2) != 0 {
                                    let sy = target_baseline - asc_r * 0.35;
                                    window.paint_quad(quad(
                                        Bounds::new(point(px(x_pos), px(sy)), size(px(line_w), px(thickness))),
                                        Corners::all(px(0.0)),
                                        deco_color,
                                        Edges::all(px(0.0)),
                                        gpui::transparent_black(),
                                        BorderStyle::Solid,
                                    ));
                                }
                            }
                        }
                    } else if content_w > 0.5 && content_h > 0.5 {
                        let own_bg_painted = ((rec.bg_argb >> 24) & 0xFF) > 0;
                        let (color, eff_fg_argb, eff_bg_argb) =
                            if let Some(grp) = rec.opacity_group.filter(|_| rec.opacity_group_has_ancestor_bg || own_bg_painted) {
                                let fg = preblend_argb_over_backdrop(*color_argb, grp.backdrop_argb, grp.group_opacity);
                                let bg = preblend_argb_over_backdrop(*bg_argb, grp.backdrop_argb, grp.group_opacity);
                                (argb_to_hsla(fg, grp.inner_opacity), fg, bg)
                            } else {
                                (argb_to_hsla(*color_argb, rec.opacity), *color_argb, *bg_argb)
                            };
                        // Only the fallback atlas needs an additional pass for light smoothed text.
                        let gamma_boost = if cfg!(target_os = "macos") && matches!(
                            smoothing, bake_css::CssFontSmoothing::Auto | bake_css::CssFontSmoothing::SubpixelAntialiased
                        ) {
                            light_on_dark_gamma_boost(eff_fg_argb, eff_bg_argb)
                        } else {
                            0.0
                        };
                        let mut font = window.text_style().font();
                        if let Some(fam) = default_font {
                            font.family = SharedString::from(fam.to_owned());
                        }
                        font.weight = if single_face_font {
                            FontWeight::NORMAL
                        } else {
                            font_weight_from_u16(*font_weight)
                        };
                        font.style = if *italic { FontStyle::Italic } else { FontStyle::Normal };
                        let scale = window.scale_factor();
                        let (resolved_fid, font_asc, font_desc, natural_lh) = {
                            let fid = window.text_system().resolve_font(&font);
                            let asc: f32 = window.text_system().ascent(fid, px(*font_size)).into();
                            let desc: f32 = window.text_system().descent(fid, px(*font_size)).into();
                            let s = f64::from(scale).max(1.0);
                            let nl = (bake_text::round_device(f64::from(asc.abs()), s)
                                + bake_text::round_device(f64::from(desc.abs()), s))
                            .max(1.0) as f32;
                            (fid, asc.abs(), desc.abs(), nl)
                        };
                        let lh = px(if *line_height > 0.0 {
                            *line_height
                        } else {
                            natural_lh
                        });
                        let ls = *letter_spacing;
                        let has_ls = ls.abs() > 0.01;
                        let underline = ((*text_decoration & 1) != 0).then_some(UnderlineStyle {
                            thickness: px(1.0),
                            color: Some(color),
                            wavy: false,
                        });
                        let strikethrough =
                            ((*text_decoration & 2) != 0).then_some(StrikethroughStyle {
                                thickness: px(1.0),
                                color: Some(color),
                            });

                        let shape_single = |s: &str, window: &mut Window| {
                            let run = TextRun {
                                len: s.len(),
                                font: font.clone(),
                                color,
                                background_color: None,
                                underline: underline.clone(),
                                strikethrough: strikethrough.clone(),
                            };
                            window.text_system().shape_line(
                                SharedString::from(s.to_owned()),
                                px(*font_size),
                                &[run],
                                None,
                            )
                        };

                        let paint_glyph = |window: &mut Window, pos, face, glyph, size| {
                            #[cfg(target_os = "macos")]
                            {
                                let mut cache = svg_cache.borrow_mut();
                                let SvgImageCache { glyphs, base_dir, .. } = &mut *cache;
                                if glyphs.paint(window, base_dir.as_deref(), pos, face, glyph, size, color, *smoothing).is_some() {
                                    return;
                                }
                            }
                            let _ = window.paint_glyph(pos, face, glyph, size, color);
                            if gamma_boost > 0.01 {
                                let _ = window.paint_glyph(pos, face, glyph, size, color.opacity(gamma_boost));
                            }
                        };
                        let paint_segment = |seg_text: &str,
                                             shaped: &gpui::ShapedLine,
                                             seg_x: Pixels,
                                             y_f: f32,
                                             lh_f: f32,
                                             apply_ls: bool,
                                             seg_w: f32,
                                             window: &mut Window,
                                             cx: &mut App| {
                            let draw_y = blink_aligned_paint_y(
                                y_f,
                                lh_f,
                                font_asc,
                                font_desc,
                                f32::from(shaped.ascent),
                                f32::from(shaped.descent),
                                scale,
                            );
                            let baseline_y =
                                draw_y + (lh_f + f32::from(shaped.ascent) - f32::from(shaped.descent)) * 0.5;
                            if !apply_ls && !cfg!(target_os = "macos") {
                                let _ = shaped.paint(point(seg_x, px(draw_y)), lh, window, cx);
                            } else {
                                if let Some(ref ul) = underline {
                                    let ul_y = px(baseline_y) + shaped.descent * 0.618;
                                    window.paint_underline(point(seg_x, ul_y), px(seg_w), ul);
                                }
                                if let Some(ref st) = strikethrough {
                                    let st_y = px(draw_y)
                                        + ((shaped.ascent * 0.5)
                                            + px(baseline_y - draw_y))
                                            * 0.5;
                                    window.paint_strikethrough(point(seg_x, st_y), px(seg_w), st);
                                }
                                #[cfg(target_os = "macos")]
                                if !rec.css_effects.text_shadow.is_empty() {
                                    let mut masks: Vec<(i32, i32, u32, u32, Vec<u8>)> = Vec::new();
                                    let (mut min_x, mut min_y) = (i32::MAX, i32::MAX);
                                    let (mut max_x, mut max_y) = (i32::MIN, i32::MIN);
                                    {
                                        let mut cache = svg_cache.borrow_mut();
                                        let SvgImageCache { glyphs, base_dir, .. } = &mut *cache;
                                        for run in &shaped.runs {
                                            for glyph in &run.glyphs {
                                                if glyph.is_emoji {
                                                    continue;
                                                }
                                                let gx = seg_x
                                                    + px(letter_spaced_glyph_x(
                                                        seg_text,
                                                        glyph.index,
                                                        f32::from(glyph.position.x),
                                                        ls,
                                                    ));
                                                let pos = point(gx, px(baseline_y));
                                                if let Some((lx, ty, gw, gh, alpha)) = glyphs.glyph_alpha(
                                                    window,
                                                    base_dir.as_deref(),
                                                    pos,
                                                    run.font_id,
                                                    glyph.id,
                                                    shaped.font_size,
                                                    *smoothing,
                                                ) {
                                                    min_x = min_x.min(lx);
                                                    min_y = min_y.min(ty);
                                                    max_x = max_x.max(lx + gw as i32);
                                                    max_y = max_y.max(ty + gh as i32);
                                                    masks.push((lx, ty, gw, gh, alpha));
                                                }
                                            }
                                        }
                                    }
                                    if !masks.is_empty() && max_x > min_x && max_y > min_y {
                                        let cw = (max_x - min_x) as u32;
                                        let ch = (max_y - min_y) as u32;
                                        let mut combined = vec![0u8; (cw as usize) * (ch as usize)];
                                        for (lx, ty, gw, gh, alpha) in masks {
                                            for row in 0..gh {
                                                let dy = (ty - min_y) as u32 + row;
                                                for col in 0..gw {
                                                    let dx = (lx - min_x) as u32 + col;
                                                    let dst_i = (dy * cw + dx) as usize;
                                                    let a = alpha[(row * gw + col) as usize];
                                                    if a > combined[dst_i] {
                                                        combined[dst_i] = a;
                                                    }
                                                }
                                            }
                                        }
                                        if let Some((img, ox, oy)) = crate::effects::raster_text_shadows(
                                            &combined,
                                            cw,
                                            ch,
                                            &rec.css_effects.text_shadow,
                                            scale,
                                        ) {
                                            let sw = img.width() as f32 / scale;
                                            let sh = img.height() as f32 / scale;
                                            let render_img = std::sync::Arc::new(gpui::RenderImage::new(
                                                smallvec::smallvec![image::Frame::new(img)],
                                            ));
                                            let s_bounds = Bounds {
                                                origin: point(
                                                    px((min_x + ox) as f32 / scale),
                                                    px((min_y + oy) as f32 / scale),
                                                ),
                                                size: size(px(sw), px(sh)),
                                            };
                                            let _ = window.paint_image(
                                                s_bounds,
                                                Corners::all(px(0.0)),
                                                render_img,
                                                0,
                                                false,
                                            );
                                        }
                                    }
                                }
                                for run in &shaped.runs {
                                    for glyph in &run.glyphs {
                                        let gx = seg_x
                                            + px(letter_spaced_glyph_x(
                                                seg_text,
                                                glyph.index,
                                                f32::from(glyph.position.x),
                                                ls,
                                            ));
                                        let pos = point(gx, px(baseline_y));
                                        if glyph.is_emoji {
                                            let _ = window.paint_emoji(
                                                pos,
                                                run.font_id,
                                                glyph.id,
                                                shaped.font_size,
                                            );
                                        } else {
                                            paint_glyph(window, pos, run.font_id, glyph.id, shaped.font_size);
                                        }
                                    }
                                }
                            }
                        };

                        let paint_line_str = |s: &str,
                                              has_ell: bool,
                                              y_pos: Pixels,
                                              window: &mut Window,
                                              cx: &mut App| {
                            let lh_f: f32 = lh.into();
                            let y_f: f32 = y_pos.into();
                            let shaped = shape_single(s, window);
                            let base_w: f32 = shaped.width.into();
                            let s_w = if has_ls {
                                (base_w + ls * (s.chars().count() as f32)).max(0.0)
                            } else {
                                base_w
                            };
                            let raw_ell_gid = if cfg!(target_os = "macos") && has_ell {
                                ellipsis_cmap_glyph
                            } else {
                                None
                            };
                            let ell_shaped = (has_ell && raw_ell_gid.is_none())
                                .then(|| shape_single("…", window));
                            let ell_w = if let Some(_gid) = raw_ell_gid {
                                window
                                    .text_system()
                                    .advance(resolved_fid, px(*font_size), '…')
                                    .map(|sz| f32::from(sz.width))
                                    .unwrap_or_else(|_| f32::from(shape_single("…", window).width))
                            } else {
                                ell_shaped.as_ref().map_or(0.0, |e| f32::from(e.width))
                            };
                            // CSS Text 3 §4.1.3: preserved trailing spaces at the end of a wrapped
                            // line hang and do not shift `text-align: center | right`.
                            let align_w = if (*text_align == 1 || *text_align == 2) && !has_ell {
                                let trimmed = s.trim_end_matches([' ', '\t']);
                                if trimmed.len() < s.len() {
                                    let t_base: f32 = shape_single(trimmed, window).width.into();
                                    if has_ls {
                                        (t_base + ls * (trimmed.chars().count() as f32)).max(0.0)
                                    } else {
                                        t_base
                                    }
                                } else {
                                    s_w
                                }
                            } else {
                                s_w
                            };
                            let total_w = align_w + ell_w;
                            let extra_w = (f32::from(text_bounds.size.width) - total_w).max(0.0);
                            let x_off = match *text_align {
                                1 => px(extra_w * 0.5),
                                2 => px(extra_w),
                                _ => px(0.0),
                            };
                            if !s.is_empty() {
                                paint_segment(
                                    s,
                                    &shaped,
                                    text_bounds.origin.x + x_off,
                                    y_f,
                                    lh_f,
                                    has_ls,
                                    s_w,
                                    window,
                                    cx,
                                );
                            }
                            if let Some(gid) = raw_ell_gid {
                                let draw_y = blink_aligned_paint_y(
                                    y_f,
                                    lh_f,
                                    font_asc,
                                    font_desc,
                                    font_asc,
                                    font_desc,
                                    scale,
                                );
                                let baseline_y =
                                    draw_y + (lh_f + font_asc - font_desc) * 0.5;
                                let pos = point(
                                    text_bounds.origin.x + x_off + px(s_w),
                                    px(baseline_y),
                                );
                                paint_glyph(window, pos, resolved_fid, raw_glyph_id(gid), px(*font_size));
                            } else if let Some(ref ell) = ell_shaped {
                                paint_segment(
                                    "…",
                                    ell,
                                    text_bounds.origin.x + x_off + px(s_w),
                                    y_f,
                                    lh_f,
                                    false,
                                    ell_w,
                                    window,
                                    cx,
                                );
                            }
                        };

                        let single_shaped = if !text.contains('\n') {
                            Some(shape_single(text, window))
                        } else {
                            None
                        };
                        let sw = single_shaped
                            .as_ref()
                            .map(|sh| {
                                let base: f32 = sh.width.into();
                                if has_ls {
                                    (base + ls * (text.chars().count() as f32)).max(0.0)
                                } else {
                                    base
                                }
                            })
                            .unwrap_or(f32::INFINITY);
                        // A fractional overflow can move an entire word to the second line.
                        // Only absorb shaping differences when layout allocated a single line.
                        let fits_single = single_shaped.is_some()
                            && (content_w <= 0.0
                                || sw <= content_w
                                || (*max_lines != 1
                                    && content_h <= f32::from(lh) * 1.65
                                    && sw <= content_w + 8.0));

                        let center_y = matches!(
                            rec.tag,
                            bake_core::tags::Tag::Button
                                | bake_core::tags::Tag::Td
                                | bake_core::tags::Tag::Th
                        );
                        if fits_single {
                            let y_off = if center_y {
                                (text_bounds.size.height - lh) * 0.5
                            } else {
                                px(0.0)
                            };
                            paint_line_str(text, false, text_bounds.origin.y + y_off, window, cx);
                        } else {
                            let text_sys = window.text_system().clone();
                            let f_for_measure = font.clone();
                            let fs_px = px(*font_size);
                            let wrapped = wrap_text_lines_styled(
                                text,
                                content_w,
                                *max_lines,
                                *ellipsis,
                                *preserve_spaces,
                                *nowrap,
                                *word_break,
                                |s| {
                                    if s.is_empty() {
                                        return 0.0;
                                    }
                                    let run = TextRun {
                                        len: s.len(),
                                        font: f_for_measure.clone(),
                                        color,
                                        background_color: None,
                                        underline: None,
                                        strikethrough: None,
                                    };
                                    let base = f32::from(
                                        text_sys
                                            .shape_line(
                                                SharedString::from(s.to_owned()),
                                                fs_px,
                                                &[run],
                                                None,
                                            )
                                            .width,
                                    );
                                    if has_ls && s != "…" {
                                        (base + ls * (s.chars().count() as f32)).max(0.0)
                                    } else {
                                        base
                                    }
                                },
                            );
                            let total_h = lh * (wrapped.len() as f32);
                            let y_start = if center_y && wrapped.len() <= 1 {
                                ((text_bounds.size.height - total_h) * 0.5).max(px(0.0))
                            } else {
                                px(0.0)
                            };
                            for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
                                if line.is_empty() && !*has_ell {
                                    continue;
                                }
                                let y_pos = text_bounds.origin.y + y_start + lh * (idx as f32);
                                paint_line_str(line, *has_ell, y_pos, window, cx);
                            }
                        }
                    }
                }
            }
            PaintContent::Chart {
                points,
                line_color_argb,
            } => {
                if points.len() >= 4 && points.len() % 2 == 0 && rec.bounds.w > 1.0 && rec.bounds.h > 1.0 {
                    let mut max_x = 1.0f32;
                    let mut max_y = 1.0f32;
                    for pair in points.chunks_exact(2) {
                        max_x = max_x.max(pair[0]);
                        max_y = max_y.max(pair[1]);
                    }
                    let sx = rec.bounds.w / max_x.max(96.0);
                    let sy = rec.bounds.h / max_y.max(32.0);
                    let mut pb = PathBuilder::stroke(px(2.0));
                    for (i, pair) in points.chunks_exact(2).enumerate() {
                        let px_x = bounds.origin.x + px(pair[0] * sx);
                        let px_y = bounds.origin.y + px(pair[1] * sy);
                        if i == 0 {
                            pb.move_to(point(px_x, px_y));
                        } else {
                            pb.line_to(point(px_x, px_y));
                        }
                    }
                    if let Ok(path) = pb.build() {
                        window.paint_path(path, argb_to_hsla(*line_color_argb, rec.opacity));
                    }
                } else if points.len() >= 2 && rec.bounds.w > 1.0 && rec.bounds.h > 1.0 {
                    let mut min_v = f32::INFINITY;
                    let mut max_v = f32::NEG_INFINITY;
                    for &v in points {
                        min_v = min_v.min(v);
                        max_v = max_v.max(v);
                    }
                    let span = (max_v - min_v).max(1e-5);
                    let mut pb = PathBuilder::stroke(px(2.0));
                    let step_x = rec.bounds.w / (points.len() - 1) as f32;
                    for (i, &v) in points.iter().enumerate() {
                        let px_x = bounds.origin.x + px(i as f32 * step_x);
                        let norm = (v - min_v) / span;
                        let px_y = bounds.origin.y + px(rec.bounds.h * (1.0 - norm));
                        if i == 0 {
                            pb.move_to(point(px_x, px_y));
                        } else {
                            pb.line_to(point(px_x, px_y));
                        }
                    }
                    if let Ok(path) = pb.build() {
                        window.paint_path(path, argb_to_hsla(*line_color_argb, rec.opacity));
                    }
                }
            }
            PaintContent::Svg { xml, color_argb } => {
                let scale = window.scale_factor();
                // Always rasterize SVG at full opacity (1.0) so the parsed SVG & GPU atlas
                // texture are reused across every frame of opacity/fade-in animations, and apply
                // `rec.opacity` on the GPU via `paint_with_opacity`.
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
                        *color_argb,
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
                        *color_argb,
                        1.0,
                    ) {
                        paint_with_opacity(rec.opacity, bounds, window, cx, |window, _cx| {
                            let _ = window.paint_image(bounds, corners, img, 0, false);
                        });
                    }
                }
            }
            PaintContent::Control {
                kind,
                fraction,
                select_arrow,
                accent,
                value,
                placeholder,
                checked,
                disabled,
                secure,
                focused,
                focus_visible: _,
                cursor_utf8,
                selection_utf8,
                marked_utf8,
                color_argb,
                font_size,
                font_weight,
                text_align,
                letter_spacing,
                insets,
                dark_mode,
            } => {
                let ctrl_opacity = if *disabled { rec.opacity * 0.45 } else { rec.opacity };
                let accent_color = accent.unwrap_or(if *dark_mode { 0xFF99C8FF } else { 0xFF0075FF });
                match kind {
                    ControlKind::Slider | ControlKind::Progress | ControlKind::Meter => {
                        crate::control_paint::paint_track(
                            window, bounds, *kind, *fraction, accent_color, *dark_mode, ctrl_opacity,
                        );
                    }
                    ControlKind::Color => {
                        crate::control_paint::paint_swatch(window, bounds, value, *insets, ctrl_opacity);
                    }
                    ControlKind::Toggle => {
                        let w = rec.bounds.w.max(0.0);
                        let h = rec.bounds.h.max(0.0);
                        if w > 2.0 && h > 2.0 {
                            let track_r = Corners::all(px(h * 0.5));
                            if !has_bg {
                                let track_argb = if *checked {
                                    accent.unwrap_or(0xFF34C759)
                                } else if *dark_mode {
                                    0xFF3F3F46
                                } else {
                                    0xFFD4D4D8
                                };
                                window.paint_quad(quad(
                                    bounds,
                                    track_r,
                                    argb_to_hsla(track_argb, ctrl_opacity),
                                    Edges::all(px(0.0)),
                                    gpui::transparent_black(),
                                    BorderStyle::Solid,
                                ));
                            }
                            let pad = (h * 0.1).clamp(2.0, 3.0);
                            let knob_d = (h - pad * 2.0).max(6.0).min(w - pad * 2.0);
                            let knob_x = if *checked {
                                (w - knob_d - pad).max(pad)
                            } else {
                                pad
                            };
                            let knob_y = (h - knob_d) * 0.5;
                            let knob_bounds = Bounds {
                                origin: point(bounds.origin.x + px(knob_x), bounds.origin.y + px(knob_y)),
                                size: size(px(knob_d), px(knob_d)),
                            };
                            let knob_corners = Corners::all(px(knob_d * 0.5));
                            let knob_shadow = BoxShadow {
                                color: argb_to_hsla(0xFF000000, ctrl_opacity * 0.18),
                                offset: point(px(0.0), px(1.0)),
                                blur_radius: px(2.0),
                                spread_radius: px(0.0),
                            };
                            window.paint_shadows(knob_bounds, knob_corners, &[knob_shadow]);
                            window.paint_quad(quad(
                                knob_bounds,
                                knob_corners,
                                argb_to_hsla(0xFFFFFFFF, ctrl_opacity),
                                Edges::all(px(0.0)),
                                gpui::transparent_black(),
                                BorderStyle::Solid,
                            ));
                        }
                    }
                    ControlKind::Checkbox => {
                        let w = rec.bounds.w.max(0.0);
                        let h = rec.bounds.h.max(0.0);
                        if w > 2.0 && h > 2.0 {
                            let box_r = if clamped_r.iter().any(|&v| v > 0.0) {
                                corners
                            } else {
                                Corners::all(px(2.0))
                            };
                            if *checked {
                                let fill_argb = if has_bg { rec.bg_argb } else { accent_color };
                                window.paint_quad(quad(
                                    bounds,
                                    box_r,
                                    argb_to_hsla(fill_argb, ctrl_opacity),
                                    Edges::all(px(0.0)),
                                    gpui::transparent_black(),
                                    BorderStyle::Solid,
                                ));
                                let mut pb = PathBuilder::stroke(px((w.min(h) * 0.12).clamp(1.5, 2.5)));
                                pb.move_to(point(
                                    bounds.origin.x + px(w * 0.24),
                                    bounds.origin.y + px(h * 0.52),
                                ));
                                pb.line_to(point(
                                    bounds.origin.x + px(w * 0.44),
                                    bounds.origin.y + px(h * 0.72),
                                ));
                                pb.line_to(point(
                                    bounds.origin.x + px(w * 0.78),
                                    bounds.origin.y + px(h * 0.30),
                                ));
                                if let Ok(path) = pb.build() {
                                    let tick = crate::control_paint::contrasting_ink(fill_argb);
                                    window.paint_path(path, argb_to_hsla(tick, ctrl_opacity));
                                }
                            } else if !has_border {
                                let border_argb = if *dark_mode { 0xFF52525B } else { 0xFF767676 };
                                window.paint_quad(quad(
                                    bounds,
                                    box_r,
                                    gpui::transparent_black(),
                                    Edges::all(px(1.0)),
                                    argb_to_hsla(border_argb, ctrl_opacity),
                                    BorderStyle::Solid,
                                ));
                            }
                        }
                    }
                    ControlKind::Radio => {
                        let w = rec.bounds.w.max(0.0);
                        let h = rec.bounds.h.max(0.0);
                        let d = w.min(h);
                        if d > 2.0 {
                            let ring_r = Corners::all(px(d * 0.5));
                            let ring_color = if *checked {
                                accent_color
                            } else if *dark_mode {
                                0xFF52525B
                            } else {
                                0xFFA1A1AA
                            };
                            window.paint_quad(quad(
                                bounds,
                                ring_r,
                                gpui::transparent_black(),
                                Edges::all(px(1.5)),
                                argb_to_hsla(ring_color, ctrl_opacity),
                                BorderStyle::Solid,
                            ));
                            if *checked {
                                let dot_d = (d * 0.48).max(4.0);
                                let dot_bounds = Bounds {
                                    origin: point(
                                        bounds.origin.x + px((w - dot_d) * 0.5),
                                        bounds.origin.y + px((h - dot_d) * 0.5),
                                    ),
                                    size: size(px(dot_d), px(dot_d)),
                                };
                                window.paint_quad(quad(
                                    dot_bounds,
                                    Corners::all(px(dot_d * 0.5)),
                                    argb_to_hsla(accent_color, ctrl_opacity),
                                    Edges::all(px(0.0)),
                                    gpui::transparent_black(),
                                    BorderStyle::Solid,
                                ));
                            }
                        }
                    }
                    _ => {
                        let fs = if *font_size > 0.0 { *font_size } else { 14.0 };
                        let resolved_color = if ((*color_argb >> 24) & 0xFF) > 0 {
                            *color_argb
                        } else if *dark_mode {
                            0xFFF4F4F5
                        } else {
                            0xFF111111
                        };
                        let eff_insets = if *select_arrow {
                            let cx = bounds.origin.x + bounds.size.width - px(9.0);
                            let cy = bounds.origin.y + bounds.size.height * 0.5;
                            let mut arrow = PathBuilder::stroke(px(2.0));
                            arrow.move_to(point(cx - px(4.0), cy - px(2.0)));
                            arrow.line_to(point(cx, cy + px(2.0)));
                            arrow.line_to(point(cx + px(4.0), cy - px(2.0)));
                            if let Ok(path) = arrow.build() {
                                window.paint_path(path, argb_to_hsla(resolved_color, ctrl_opacity));
                            }
                            [insets[0], insets[1] + 16.0, insets[2], insets[3] + 4.0]
                        } else if insets.iter().any(|&v| v > 0.0) {
                            *insets
                        } else {
                            [6.0, 8.0, 6.0, 8.0]
                        };
                        let inner = inset_bounds(bounds, eff_insets);
                        let lh_val = (fs * 1.25).ceil();
                        let lh = px(lh_val);
                        let mut font = window.text_style().font();
                        if let Some(fam) = default_font {
                            font.family = SharedString::from(fam.to_owned());
                        }
                        font.weight = if single_face_font {
                            FontWeight::NORMAL
                        } else {
                            font_weight_from_u16(*font_weight)
                        };
                        let align_x = |line_w: f32| -> Pixels {
                            let inner_w: f32 = inner.size.width.into();
                            let extra = (inner_w - line_w).max(0.0);
                            match *text_align {
                                1 => inner.origin.x + px(extra * 0.5),
                                2 => inner.origin.x + px(extra),
                                _ => inner.origin.x,
                            }
                        };
                        let is_multiline = matches!(kind, ControlKind::TextArea);
                        let base_y = if is_multiline {
                            inner.origin.y
                        } else {
                            inner.origin.y + (inner.size.height - lh) * 0.5
                        };

                        let ls = *letter_spacing;
                        let has_ls = ls.abs() > 0.01;
                        let measure_prefix = |s: &str, font: &gpui::Font, window: &Window| -> f32 {
                            if s.is_empty() {
                                return 0.0;
                            }
                            if !has_ls {
                                let run = TextRun {
                                    len: s.len(),
                                    font: font.clone(),
                                    color: gpui::black(),
                                    background_color: None,
                                    underline: None,
                                    strikethrough: None,
                                };
                                return f32::from(
                                    window
                                        .text_system()
                                        .shape_line(
                                            SharedString::from(s.to_owned()),
                                            px(fs),
                                            &[run],
                                            None,
                                        )
                                        .width,
                                );
                            }
                            let mut total = 0.0f32;
                            let mut buf = [0u8; 4];
                            for ch in s.chars() {
                                let cs = ch.encode_utf8(&mut buf);
                                let run = TextRun {
                                    len: cs.len(),
                                    font: font.clone(),
                                    color: gpui::black(),
                                    background_color: None,
                                    underline: None,
                                    strikethrough: None,
                                };
                                let w = f32::from(
                                    window
                                        .text_system()
                                        .shape_line(
                                            SharedString::from(cs.to_owned()),
                                            px(fs),
                                            &[run],
                                            None,
                                        )
                                        .width,
                                );
                                total += w + ls;
                            }
                            total.max(0.0)
                        };
                        let paint_tracked = |s: &str,
                                             origin_x: Pixels,
                                             y_pos: Pixels,
                                             color: Hsla,
                                             font: &gpui::Font,
                                             window: &mut Window,
                                             cx: &mut App| {
                            if s.is_empty() {
                                return;
                            }
                            if !has_ls {
                                let run = TextRun {
                                    len: s.len(),
                                    font: font.clone(),
                                    color,
                                    background_color: None,
                                    underline: None,
                                    strikethrough: None,
                                };
                                let shaped = window.text_system().shape_line(
                                    SharedString::from(s.to_owned()),
                                    px(fs),
                                    &[run],
                                    None,
                                );
                                let _ = shaped.paint(point(origin_x, y_pos), lh, window, cx);
                                return;
                            }
                            let mut cur_x: f32 = origin_x.into();
                            let mut buf = [0u8; 4];
                            for ch in s.chars() {
                                let cs = ch.encode_utf8(&mut buf);
                                let run = TextRun {
                                    len: cs.len(),
                                    font: font.clone(),
                                    color,
                                    background_color: None,
                                    underline: None,
                                    strikethrough: None,
                                };
                                let shaped = window.text_system().shape_line(
                                    SharedString::from(cs.to_owned()),
                                    px(fs),
                                    &[run],
                                    None,
                                );
                                let w: f32 = shaped.width.into();
                                let _ = shaped.paint(point(px(cur_x), y_pos), lh, window, cx);
                                cur_x += w + ls;
                            }
                        };

                        window.with_content_mask(Some(ContentMask { bounds: inner }), |window| {
                            if value.is_empty() {
                                if !placeholder.is_empty() {
                                    let ph_w = measure_prefix(placeholder, &font, window);
                                    let ph_x = align_x(ph_w);
                                    paint_tracked(
                                        placeholder,
                                        ph_x,
                                        base_y,
                                        argb_to_hsla(resolved_color, ctrl_opacity * 0.5),
                                        &font,
                                        window,
                                        cx,
                                    );
                                }
                                if *focused && !*disabled {
                                    let caret_x = align_x(0.0);
                                    let caret_b = Bounds {
                                        origin: point(caret_x, base_y + px(1.0)),
                                        size: size(px(1.5), px((lh_val - 2.0).max(8.0))),
                                    };
                                    window.paint_quad(quad(
                                        caret_b,
                                        Corners::all(px(0.5)),
                                        argb_to_hsla(resolved_color, ctrl_opacity),
                                        Edges::all(px(0.0)),
                                        gpui::transparent_black(),
                                        BorderStyle::Solid,
                                    ));
                                }
                            } else {
                                let display_full = if *secure {
                                    "•".repeat(value.chars().count())
                                } else {
                                    value.clone()
                                };
                                // Map original value UTF-8 offset into display_full UTF-8 offset (handles secure bullets)
                                let map_offset = |raw_off: usize| -> usize {
                                    if !*secure {
                                        crate::text_edit::clamp_char_boundary(&display_full, raw_off)
                                    } else {
                                        let clamped = crate::text_edit::clamp_char_boundary(value, raw_off);
                                        let n_chars = value[..clamped].chars().count();
                                        n_chars * "•".len()
                                    }
                                };
                                let sel_start = map_offset(selection_utf8.0);
                                let sel_end = map_offset(selection_utf8.1);
                                let cur_off = map_offset(*cursor_utf8);
                                let mk_range = marked_utf8
                                    .map(|(ms, me)| (map_offset(ms), map_offset(me)));

                                let mut line_byte_start = 0usize;
                                for (line_idx, line_str) in display_full.split('\n').enumerate() {
                                    let line_byte_end = line_byte_start + line_str.len();
                                    let ly = base_y + px((line_idx as f32) * lh_val);
                                    let line_w = measure_prefix(line_str, &font, window);
                                    let line_origin_x = align_x(line_w);

                                    // Selection highlight on this line
                                    if *focused && sel_start < sel_end {
                                        let hs = sel_start.max(line_byte_start);
                                        let he = sel_end.min(line_byte_end);
                                        if hs < he {
                                            let x0 = measure_prefix(
                                                &line_str[..(hs - line_byte_start)],
                                                &font,
                                                window,
                                            );
                                            let x1 = measure_prefix(
                                                &line_str[..(he - line_byte_start)],
                                                &font,
                                                window,
                                            );
                                            let sel_b = Bounds {
                                                origin: point(line_origin_x + px(x0), ly),
                                                size: size(px((x1 - x0).max(2.0)), lh),
                                            };
                                            window.paint_quad(quad(
                                                sel_b,
                                                Corners::all(px(2.0)),
                                                rgba(0x3B82F64D),
                                                Edges::all(px(0.0)),
                                                gpui::transparent_black(),
                                                BorderStyle::Solid,
                                            ));
                                        }
                                    }

                                    // Line glyphs
                                    if !line_str.is_empty() {
                                        paint_tracked(
                                            line_str,
                                            line_origin_x,
                                            ly,
                                            argb_to_hsla(resolved_color, ctrl_opacity),
                                            &font,
                                            window,
                                            cx,
                                        );
                                    }

                                    // IME preedit / marked text underline
                                    if let Some((ms, me)) = mk_range {
                                        let us = ms.max(line_byte_start);
                                        let ue = me.min(line_byte_end);
                                        if us < ue {
                                            let x0 = measure_prefix(
                                                &line_str[..(us - line_byte_start)],
                                                &font,
                                                window,
                                            );
                                            let x1 = measure_prefix(
                                                &line_str[..(ue - line_byte_start)],
                                                &font,
                                                window,
                                            );
                                            let ul_b = Bounds {
                                                origin: point(
                                                    line_origin_x + px(x0),
                                                    ly + lh - px(2.0),
                                                ),
                                                size: size(px((x1 - x0).max(2.0)), px(2.0)),
                                            };
                                            window.paint_quad(quad(
                                                ul_b,
                                                Corners::all(px(0.0)),
                                                argb_to_hsla(0xFF3B82F6, ctrl_opacity),
                                                Edges::all(px(0.0)),
                                                gpui::transparent_black(),
                                                BorderStyle::Solid,
                                            ));
                                        }
                                    }

                                    // Caret beam when cursor lies on this line
                                    if *focused
                                        && !*disabled
                                        && cur_off >= line_byte_start
                                        && cur_off <= line_byte_end
                                    {
                                        let cx_off = measure_prefix(
                                            &line_str[..(cur_off - line_byte_start)],
                                            &font,
                                            window,
                                        );
                                        let caret_b = Bounds {
                                            origin: point(line_origin_x + px(cx_off), ly + px(1.0)),
                                            size: size(px(1.5), px((lh_val - 2.0).max(8.0))),
                                        };
                                        window.paint_quad(quad(
                                            caret_b,
                                            Corners::all(px(0.5)),
                                            argb_to_hsla(resolved_color, ctrl_opacity),
                                            Edges::all(px(0.0)),
                                            gpui::transparent_black(),
                                            BorderStyle::Solid,
                                        ));
                                    }

                                    line_byte_start = line_byte_end + 1;
                                    if !is_multiline {
                                        break;
                                    }
                                }
                            }
                        });
                    }
                }
                if *focused && rec.ring_width <= 0.0 && !rec.border_is_ring {
                    let focus_r = if matches!(kind, ControlKind::Toggle | ControlKind::Radio) {
                        Corners::all(px(rec.bounds.h.min(rec.bounds.w).max(0.0) * 0.5))
                    } else {
                        corners
                    };
                    window.paint_quad(quad(
                        bounds,
                        focus_r,
                        gpui::transparent_black(),
                        Edges::all(px(2.0)),
                        argb_to_hsla(0xFF3B82F6, rec.opacity),
                        BorderStyle::Solid,
                    ));
                }
            }
            PaintContent::Image {
                src,
                object_fit,
                pos_x_pct,
                pos_x_px,
                pos_y_pct,
                pos_y_px,
                insets,
            } => {
                if general_xform {
                    let media = svg_cache.borrow_mut().media_for_paint(src, || window.request_animation_frame());
                    if let Some(media) = media {
                        let scale = window.scale_factor();
                        let pw = (aabb.w * scale).round().max(1.0) as u32;
                        let ph = (aabb.h * scale).round().max(1.0) as u32;
                        let img_opt = match media {
                            DecodedMedia::Raster {
                                bgra_pixels,
                                width,
                                height,
                                ..
                            } => {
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
                } else {
                    let content_bounds = inset_bounds(bounds, *insets);
                    let cw: f32 = content_bounds.size.width.into();
                    let ch: f32 = content_bounds.size.height.into();
                    if cw > 0.5 && ch > 0.5 {
                        let media = svg_cache.borrow_mut().media_for_paint(src, || window.request_animation_frame());
                        if let Some(media) = media {
                            let (nat_w, nat_h) = match &media {
                                DecodedMedia::Raster { width, height, .. } => {
                                    ((*width).max(1) as f32, (*height).max(1) as f32)
                                }
                                DecodedMedia::Svg { natural_w, natural_h, .. } => (*natural_w, *natural_h),
                            };
                            let (dx, dy, dw, dh) = compute_object_fit_box(
                                nat_w, nat_h, cw, ch, *object_fit, *pos_x_pct, *pos_x_px, *pos_y_pct, *pos_y_px,
                            );
                            let draw_bounds = Bounds {
                                origin: point(content_bounds.origin.x + px(dx), content_bounds.origin.y + px(dy)),
                                size: size(px(dw), px(dh)),
                            };
                            let scale = window.scale_factor();
                            let inner_r = inset_corners(corners, *insets);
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
                                            .get_or_rasterize_scaled(&xml, dw, dh, pw, ph)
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
                    }
                }
            }
            PaintContent::Header(hdr) => {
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

                // Title & subtitle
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

                // Header action buttons (left + right)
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
            PaintContent::TabBar(tb) => {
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
            PaintContent::Canvas(frame) => {
                let image = svg_cache.borrow_mut().canvas_image(frame);
                paint_with_opacity(rec.opacity, bounds, window, cx, |window, _cx| {
                    let _ = window.paint_image(bounds, corners, image, 0, false);
                });
            }
            PaintContent::Custom { .. } => {
                if let Some(element) = view {
                    paint_with_opacity(rec.opacity, bounds, window, cx, |window, cx| {
                        element.paint(window, cx);
                    });
                }
            }
        };
        if let Some(c) = rec.content_clip {
            let mask_bounds = Bounds {
                origin: point(origin.x + px(c.x), origin.y + px(c.y)),
                size: size(px(c.w.max(0.0)), px(c.h.max(0.0))),
            };
            window.with_content_mask(Some(ContentMask { bounds: mask_bounds }), |window| {
                paint_content(window, cx)
            });
        } else {
            paint_content(window, cx);
        }

        // Re-stroke borders on top of media layers (<img> / CSS background-image) so rounded borders never get covered
        if has_border && has_media_layer {
            if uniform_border.is_some() {
                let (b_bounds, b_corners) = if rec.border_is_ring {
                    ring_quad_bounds_and_corners(bounds, clamped_r, rec.border_widths)
                } else {
                    (bounds, corners)
                };
                window.paint_quad(quad(
                    b_bounds,
                    b_corners,
                    border_only_quad_bg(bc),
                    borders,
                    bc,
                    bstyle,
                ));
            } else {
                paint_per_side_borders(bounds, rec.border_widths, rec.border_colors, bstyle, &box_color, window);
            }
        }

        // Outer spread-only CSS ring (`focus-visible:ring-3`, etc.) alongside an explicit border
        if !painted_effects && rec.ring_width > 0.0 && ((rec.ring_color_argb >> 24) & 0xFF) > 0 {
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
            // Chromium's auto outline straddles the snapped border edge. On Windows Blink
            // (`LayoutThemeDefault::SystemFocusRingColor`) draws `#101010` + `#FFFFFF` halo in
            // light mode (inverted in dark mode), whereas macOS draws `#005FCC` + `#FFFFFF` halo.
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
    };

    if let Some(c) = rec.clip_rect {
        let mask_bounds = Bounds {
            origin: point(origin.x + px(c.x), origin.y + px(c.y)),
            size: size(px(c.w.max(0.0)), px(c.h.max(0.0))),
        };
        window.with_content_mask(Some(ContentMask { bounds: mask_bounds }), |window| {
            draw_inner(window, cx);
        });
    } else {
        draw_inner(window, cx);
    }
}

/// Chromium UA `:focus-visible` auto-outline stroke layers `(spread, width, argb)` ordered
/// back-to-front: outer 1px halo `[+1..+2]` plus 2px primary ring straddling `[-1..+1]`.
#[inline]
fn ua_focus_ring_strokes(is_windows: bool, dark_mode: bool) -> [(f32, f32, u32); 2] {
    if is_windows {
        if dark_mode {
            [(2.0, 1.0, 0xFF10_1010), (1.0, 2.0, 0xFFFF_FFFF)]
        } else {
            [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF10_1010)]
        }
    } else {
        [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF00_5FCC)]
    }
}

#[inline]
fn argb_to_u32_with_opacity(argb: u32, opacity: f32) -> u32 {
    let a = ((((argb >> 24) & 0xFF) as f32) * opacity).round().clamp(0.0, 255.0) as u32;
    (argb & 0x00FF_FFFF) | (a << 24)
}

impl Element for BakeGpuiRootElement {
    type RequestLayoutState = ();
    type PrepaintState = BakePrepaintState;

    fn id(&self) -> Option<ElementId> {
        Some(ElementId::Name(SharedString::from("bn-gpui-root")))
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        let mut style = Style::default();
        style.size = Size {
            width: gpui::relative(1.0).into(),
            height: gpui::relative(1.0).into(),
        };
        let layout_id = window.request_layout(style, [], cx);
        (layout_id, ())
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        let w: f32 = bounds.size.width.into();
        let h: f32 = bounds.size.height.into();
        let dpr = window.scale_factor();
        let mut h_mut = self.host.borrow_mut();
        h_mut.ensure_text_system(window.text_system().clone());
        let include_modals = !h_mut.separate_modal_layer();
        let scene = h_mut.build_scene_split(w, h, dpr, include_modals);
        drop(h_mut);
        let hitbox = window.insert_hitbox(bounds, HitboxBehavior::Normal);
        BakePrepaintState::new(scene, hitbox, &self.host.borrow(), bounds.origin, window, cx)
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        #[cfg(target_os = "macos")]
        self.svg_cache.borrow_mut().glyphs.begin_frame(window);
        self.svg_cache.borrow_mut().decorations.begin_frame(window);
        self.svg_cache.borrow_mut().backdrops.begin_frame(window);
        self.svg_cache.borrow_mut().release_canvas_frames(window);
        let origin = bounds.origin;
        let (default_font, single_face, ellipsis_gid, app_fonts, root_bg_argb, separate_modals, cursor_style) = {
            let h = self.host.borrow();
            (
                h.default_font_family().map(ToOwned::to_owned),
                h.is_single_face_font(),
                h.ellipsis_cmap_glyph(),
                h.app_fonts(),
                unsafe { h.doc.canvas_argb() },
                h.separate_modal_layer(),
                h.hovered_cursor_style(),
            )
        };
        if !separate_modals {
            window.set_cursor_style(cursor_style, &prepaint.hitbox);
        }
        if ((root_bg_argb >> 24) & 0xFF) > 0 {
            window.paint_quad(quad(
                bounds,
                Corners::all(px(0.0)),
                argb_to_hsla(root_bg_argb, 1.0),
                Edges::all(px(0.0)),
                gpui::transparent_black(),
                BorderStyle::Solid,
            ));
        }
        for (rec_idx, rec) in prepaint.scene.records.iter().enumerate() {
            if let Some(blur_css) = crate::backdrop::backdrop_blur_css_px(rec) {
                crate::backdrop::paint_backdrop_blur(
                    &prepaint.scene.records[..rec_idx],
                    rec,
                    blur_css,
                    root_bg_argb,
                    bounds,
                    origin,
                    default_font.as_deref(),
                    single_face,
                    ellipsis_gid,
                    &app_fonts,
                    &self.svg_cache,
                    window,
                    cx,
                );
            }
            paint_record(
                rec,
                prepaint.views.get_mut(&rec.node_ptr),
                origin,
                default_font.as_deref(),
                single_face,
                ellipsis_gid,
                &app_fonts,
                &self.svg_cache,
                window,
                cx,
            );
        }

        if !separate_modals {
            // Register native OS IME (`EntityInputHandler`) with GPUI when a text field is focused
            if let Some(register) = &self.ime_register {
                if self.host.borrow().focused_is_text_input() {
                    register(bounds, window, cx);
                }
            }

            // Mouse down -> focus GPUI window handle, pointerdown, double/triple-click selection
            let host_down = self.host.clone();
            let hitbox_down = prepaint.hitbox.clone();
            let drag_down = self.drag_origin.clone();
            let focus_down = self.focus_handle.clone();
            window.on_mouse_event(move |ev: &MouseDownEvent, phase, window, _cx| {
                if phase == DispatchPhase::Bubble
                    && ev.button == MouseButton::Left
                    && hitbox_down.is_hovered(window)
                {
                    if let Some(fh) = &focus_down {
                        window.focus(fh);
                    }
                    let x: f32 = (ev.position.x - origin.x).into();
                    let y: f32 = (ev.position.y - origin.y).into();
                    if y < 0.0 {
                        return;
                    }
                    *drag_down.borrow_mut() = Some((x, y));
                    let mut h = host_down.borrow_mut();
                    let mut changed = h.handle_pointer_down(x, y);
                    if ev.click_count >= 2 && h.place_caret_at_point(x, y, false, ev.click_count) {
                        changed = true;
                    }
                    if changed {
                        window.refresh();
                    }
                }
            });

            // Mouse move -> bake-core hover (:hover / CSS transitions), pointermove, & drag text selection
            let host_move = self.host.clone();
            let hitbox_move = prepaint.hitbox.clone();
            let drag_move = self.drag_origin.clone();
            window.on_mouse_event(move |ev: &MouseMoveEvent, phase, window, _cx| {
                if phase == DispatchPhase::Bubble && !bounds.contains(&ev.position) {
                    // Over the window but off the page (a title bar): the mouse left the page.
                    let x: f32 = (ev.position.x - origin.x).into();
                    let y: f32 = (ev.position.y - origin.y).into();
                    if host_move.borrow_mut().handle_pointer_exit(x, y) {
                        window.refresh();
                    }
                    return;
                }
                if phase == DispatchPhase::Bubble && hitbox_move.is_hovered(window) {
                    let x: f32 = (ev.position.x - origin.x).into();
                    let y: f32 = (ev.position.y - origin.y).into();
                    if y < 0.0 {
                        return;
                    }
                    let pressed = ev.pressed_button.is_some();
                    let mut h = host_move.borrow_mut();
                    let mut changed = h.handle_pointer_move(x, y, pressed);
                    if pressed && drag_move.borrow().is_some() && h.focused_is_text_input() {
                        if h.place_caret_at_point(x, y, true, 1) {
                            changed = true;
                        }
                    }
                    if changed {
                        window.refresh();
                    }
                }
            });

            // Mouse leaves the window -> :hover clears, pointerout/pointerleave
            let host_exit = self.host.clone();
            window.on_mouse_event(move |ev: &MouseExitEvent, phase, window, _cx| {
                if phase == DispatchPhase::Bubble {
                    let x: f32 = (ev.position.x - origin.x).into();
                    let y: f32 = (ev.position.y - origin.y).into();
                    if host_exit.borrow_mut().handle_pointer_exit(x, y) {
                        window.refresh();
                    }
                }
            });

            // Mouse up -> bake-core pointerup + click when travel <= 6px
            let host_up = self.host.clone();
            let drag_up = self.drag_origin.clone();
            window.on_mouse_event(move |ev: &MouseUpEvent, phase, window, _cx| {
                if phase == DispatchPhase::Bubble && ev.button == MouseButton::Left {
                    let x: f32 = (ev.position.x - origin.x).into();
                    let y: f32 = (ev.position.y - origin.y).into();
                    let start = drag_up.borrow_mut().take();
                    let mut h = host_up.borrow_mut();
                    let mut changed = h.handle_pointer_up(x, y);
                    if let Some((sx, sy)) = start {
                        let dist_sq = (x - sx) * (x - sx) + (y - sy) * (y - sy);
                        if y >= 0.0 && dist_sq <= 36.0 && h.handle_click(x, y) {
                            changed = true;
                        }
                    }
                    if changed {
                        window.refresh();
                    }
                }
            });

            // Scroll wheel -> bake-core virtualized List / ScrollView
            let host_scroll = self.host.clone();
            let hitbox_scroll = prepaint.hitbox.clone();
            window.on_mouse_event(move |ev: &ScrollWheelEvent, phase, window, _cx| {
                if phase == DispatchPhase::Bubble && hitbox_scroll.is_hovered(window) {
                    let x: f32 = (ev.position.x - origin.x).into();
                    let y: f32 = (ev.position.y - origin.y).into();
                    if y < 0.0 {
                        return;
                    }
                    let (dx, dy) = match ev.delta {
                        ScrollDelta::Pixels(p) => (f32::from(p.x), f32::from(p.y)),
                        ScrollDelta::Lines(p) => (p.x * 24.0, p.y * 24.0),
                    };
                    if host_scroll.borrow_mut().handle_scroll(x, y, -dx, -dy) {
                        window.refresh();
                    }
                }
            });
        }
    }
}

/// Full-window GPUI element rendering top-layer modal dialogs + `::backdrop` ABOVE the
/// integrated custom titlebar so `dialog.showModal()` covers the entire window `(0, 0, w, h)`
/// with full-window hit-testing coordinates.
pub struct BakeGpuiModalOverlayElement {
    pub host: Rc<RefCell<BakeDesktopHost>>,
    pub svg_cache: Rc<RefCell<SvgImageCache>>,
    pub drag_origin: Rc<RefCell<Option<(f32, f32)>>>,
    pub focus_handle: Option<FocusHandle>,
    pub ime_register: Option<ImeRegisterFn>,
}

impl IntoElement for BakeGpuiModalOverlayElement {
    type Element = Self;

    fn into_element(self) -> Self::Element {
        self
    }
}

impl Element for BakeGpuiModalOverlayElement {
    type RequestLayoutState = ();
    type PrepaintState = BakePrepaintState;

    fn id(&self) -> Option<ElementId> {
        Some(ElementId::Name(SharedString::from("bn-gpui-modal-overlay")))
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        let mut style = Style::default();
        style.size = Size {
            width: gpui::relative(1.0).into(),
            height: gpui::relative(1.0).into(),
        };
        let layout_id = window.request_layout(style, [], cx);
        (layout_id, ())
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        let w: f32 = bounds.size.width.into();
        let h: f32 = bounds.size.height.into();
        let mut h_mut = self.host.borrow_mut();
        h_mut.ensure_text_system(window.text_system().clone());
        let scene = h_mut.build_modal_scene(w, h);
        drop(h_mut);
        let hitbox = window.insert_hitbox(bounds, HitboxBehavior::BlockMouse);
        BakePrepaintState::new(scene, hitbox, &self.host.borrow(), bounds.origin, window, cx)
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        let origin = bounds.origin;
        let (default_font, single_face, ellipsis_gid, app_fonts, cursor_style) = {
            let h = self.host.borrow();
            (
                h.default_font_family().map(ToOwned::to_owned),
                h.is_single_face_font(),
                h.ellipsis_cmap_glyph(),
                h.app_fonts(),
                h.hovered_cursor_style(),
            )
        };
        window.set_cursor_style(cursor_style, &prepaint.hitbox);
        for rec in &prepaint.scene.records {
            paint_record(
                rec,
                prepaint.views.get_mut(&rec.node_ptr),
                origin,
                default_font.as_deref(),
                single_face,
                ellipsis_gid,
                &app_fonts,
                &self.svg_cache,
                window,
                cx,
            );
        }

        // Register native OS IME (`EntityInputHandler`) in full-window coordinates when a text
        // field inside the modal dialog is focused.
        if let Some(register) = &self.ime_register {
            if self.host.borrow().focused_is_text_input() {
                register(bounds, window, cx);
            }
        }

        // Full-window modal pointer / click / scroll handlers (not shifted by TITLEBAR_HEIGHT)
        let host_down = self.host.clone();
        let hitbox_down = prepaint.hitbox.clone();
        let drag_down = self.drag_origin.clone();
        let focus_down = self.focus_handle.clone();
        window.on_mouse_event(move |ev: &MouseDownEvent, phase, window, _cx| {
            if phase == DispatchPhase::Bubble
                && ev.button == MouseButton::Left
                && hitbox_down.is_hovered(window)
            {
                if let Some(fh) = &focus_down {
                    window.focus(fh);
                }
                let x: f32 = (ev.position.x - origin.x).into();
                let y: f32 = (ev.position.y - origin.y).into();
                *drag_down.borrow_mut() = Some((x, y));
                let mut h = host_down.borrow_mut();
                let mut changed = h.handle_pointer_down(x, y);
                if ev.click_count >= 2 && h.place_caret_at_point(x, y, false, ev.click_count) {
                    changed = true;
                }
                if changed {
                    window.refresh();
                }
            }
        });

        let host_exit = self.host.clone();
        window.on_mouse_event(move |ev: &MouseExitEvent, phase, window, _cx| {
            if phase == DispatchPhase::Bubble {
                let x: f32 = (ev.position.x - origin.x).into();
                let y: f32 = (ev.position.y - origin.y).into();
                if host_exit.borrow_mut().handle_pointer_exit(x, y) {
                    window.refresh();
                }
            }
        });

        let host_move = self.host.clone();
        let hitbox_move = prepaint.hitbox.clone();
        let drag_move = self.drag_origin.clone();
        window.on_mouse_event(move |ev: &MouseMoveEvent, phase, window, _cx| {
            if phase == DispatchPhase::Bubble && hitbox_move.is_hovered(window) {
                let x: f32 = (ev.position.x - origin.x).into();
                let y: f32 = (ev.position.y - origin.y).into();
                let pressed = ev.pressed_button.is_some();
                let mut h = host_move.borrow_mut();
                let mut changed = h.handle_pointer_move(x, y, pressed);
                if pressed && drag_move.borrow().is_some() && h.focused_is_text_input() {
                    if h.place_caret_at_point(x, y, true, 1) {
                        changed = true;
                    }
                }
                if changed {
                    window.refresh();
                }
            }
        });

        let host_up = self.host.clone();
        let drag_up = self.drag_origin.clone();
        window.on_mouse_event(move |ev: &MouseUpEvent, phase, window, _cx| {
            if phase == DispatchPhase::Bubble && ev.button == MouseButton::Left {
                let x: f32 = (ev.position.x - origin.x).into();
                let y: f32 = (ev.position.y - origin.y).into();
                let start = drag_up.borrow_mut().take();
                let mut h = host_up.borrow_mut();
                let mut changed = h.handle_pointer_up(x, y);
                if let Some((sx, sy)) = start {
                    let dist_sq = (x - sx) * (x - sx) + (y - sy) * (y - sy);
                    if dist_sq <= 36.0 && h.handle_click(x, y) {
                        changed = true;
                    }
                }
                if changed {
                    window.refresh();
                }
            }
        });

        let host_scroll = self.host.clone();
        let hitbox_scroll = prepaint.hitbox.clone();
        window.on_mouse_event(move |ev: &ScrollWheelEvent, phase, window, _cx| {
            if phase == DispatchPhase::Bubble && hitbox_scroll.is_hovered(window) {
                let x: f32 = (ev.position.x - origin.x).into();
                let y: f32 = (ev.position.y - origin.y).into();
                let (dx, dy) = match ev.delta {
                    ScrollDelta::Pixels(p) => (f32::from(p.x), f32::from(p.y)),
                    ScrollDelta::Lines(p) => (p.x * 24.0, p.y * 24.0),
                };
                if host_scroll.borrow_mut().handle_scroll(x, y, -dx, -dy) {
                    window.refresh();
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_text_uses_the_line_box_even_when_leading_extends_outside_the_ink() {
        // At 13px the font's content area is 19px. The core supplies the signed
        // distances from that box back to the line edges, including odd leading.
        for (top, bottom, height) in [(0.0, -1.796875, 20.796875), (-2.0, -3.0, 24.0), (1.0, 0.0, 18.0)] {
            let ink = Bounds::new(point(px(24.0), px(199.0 - top)), size(px(80.0), px(19.0)));
            let line = inset_bounds(ink, [top, 0.0, bottom, 0.0]);
            assert_eq!(line.origin.y, px(199.0));
            assert_eq!(line.size.height, px(height));
        }
    }

    /// Verify `blink_aligned_paint_y` pins GPUI's `paint_line` baseline onto the exact Blink
    /// device-pixel baseline with `subpixel_variant.y == 0` across every font size / line-height
    /// pair from parity5 (Bake Parity Sans: upm=2048, asc=2376, desc=590).
    #[test]
    fn blink_aligned_paint_y_matches_chromium_baseline_with_zero_subpixel_y() {
        let upm = 2048.0f32;
        let asc_for = |fs: f32| 2376.0 * fs / upm;
        let desc_for = |fs: f32| 590.0 * fs / upm;

        // (scale, y_line_top, fs, lh, expected_blink_baseline)
        let cases: [(f32, f32, f32, f32, f32); 10] = [
            // react-view-defaults: 15px/20px (negative odd leading: -1 -> floor(-0.5) = -1 -> 16)
            (1.0, 16.0, 15.0, 20.0, 32.0),
            // react-view-defaults: 20px/24px (negative odd leading: -5 -> floor(-2.5) = -3 -> 20)
            (1.0, 396.0, 20.0, 24.0, 416.0),
            // react-view-defaults: 14px/20px (zero leading -> 16)
            (1.0, 240.0, 14.0, 20.0, 256.0),
            // rn-parity-suite: 16px/normal=24px (raw GPUI was 18.9765 -> floor 18, Blink is 19)
            (1.0, 23.0, 16.0, 24.0, 42.0),
            // react-shadcn: 16px/22px Notifications/Components (raw GPUI was 17.9765 -> 17.25, Blink is 18)
            (1.0, 120.0, 16.0, 22.0, 138.0),
            // rn-parity-suite: 12px/normal=17px Fixed (raw GPUI was 13.732 -> 13.5, Blink is 14)
            (1.0, 62.0, 12.0, 17.0, 76.0),
            // rn-parity-suite: 12px/normal=17px 2:1 centered at y=206.5 (Blink snaps 206.5+14=220.5 -> 221)
            (1.0, 206.5, 12.0, 17.0, 221.0),
            // rn-parity-suite: 13px/18px Clamped (negative odd leading: -1 -> 14)
            (1.0, 155.0, 13.0, 18.0, 169.0),
            // 2x Retina: 15px/20px (asc_r=17.5, desc_r=4.5, area=22, leading=-2, above=-1 -> 16.5)
            (2.0, 16.0, 15.0, 20.0, 32.5),
            // 2x Retina: 16px/22px (asc_r=18.5, desc_r=4.5, area=23, leading=-1, above=-0.5 -> 18.0)
            (2.0, 120.0, 16.0, 22.0, 138.0),
        ];

        for (scale, y_top, fs, lh, want_baseline) in cases {
            let fa = asc_for(fs);
            let fd = desc_for(fs);
            let paint_y = blink_aligned_paint_y(y_top, lh, fa, fd, fa, fd, scale);
            // Simulate GPUI's `paint_line` + `paint_glyph` math verbatim.
            let gpui_baseline = paint_y + (lh + fa - fd) * 0.5;
            let device_y = gpui_baseline * scale;
            let snapped = device_y.floor();
            let subpixel_variant_y = (device_y.fract() * 4.0).floor() as u8;
            assert_eq!(
                subpixel_variant_y, 0,
                "@{scale}x fs={fs} lh={lh} y={y_top}: subpixel_variant.y must be 0, got {subpixel_variant_y} (device_y={device_y})"
            );
            assert!(
                (snapped / scale - want_baseline).abs() < 1e-4,
                "@{scale}x fs={fs} lh={lh} y={y_top}: landed at {}, want {want_baseline}",
                snapped / scale
            );
        }
    }

    #[test]
    fn ring_quad_expands_outward_and_spreads_nonzero_radii() {
        let bounds = Bounds {
            origin: point(px(24.0), px(104.0)),
            size: size(px(342.0), px(134.0)),
        };
        let (rb, rc) = ring_quad_bounds_and_corners(bounds, [12.0, 12.0, 0.0, 8.0], [1.0, 1.0, 1.0, 1.0]);
        assert_eq!(f32::from(rb.origin.x), 23.0);
        assert_eq!(f32::from(rb.origin.y), 103.0);
        assert_eq!(f32::from(rb.size.width), 344.0);
        assert_eq!(f32::from(rb.size.height), 136.0);
        assert_eq!(f32::from(rc.top_left), 13.0);
        assert_eq!(f32::from(rc.top_right), 13.0);
        assert_eq!(f32::from(rc.bottom_right), 0.0);
        assert_eq!(f32::from(rc.bottom_left), 9.0);
    }

    #[test]
    fn border_only_quad_bg_preserves_border_rgb_with_zero_alpha() {
        let bc = argb_to_hsla(0xFFE5_E5E5, 1.0);
        let bg = border_only_quad_bg(bc);
        assert_eq!(bg.a, 0.0);
        assert_eq!(bg.h, bc.h);
        assert_eq!(bg.s, bc.s);
        assert_eq!(bg.l, bc.l);
    }

    #[test]
    fn letter_spaced_glyph_x_preserves_kerning_and_applies_tracking() {
        // Suppose "Ac" has shaped x positions [0.0, 14.5] (1.5px kerned tighter than 16.0).
        // With tracking-tight (-0.6px), 'A' stays at 0.0 and 'c' lands at 14.5 - 0.6 = 13.9,
        // preserving the -1.5px kerning delta instead of discarding it.
        assert!((letter_spaced_glyph_x("Accordion", 0, 0.0, -0.6) - 0.0).abs() < 1e-5);
        assert!((letter_spaced_glyph_x("Accordion", 1, 14.5, -0.6) - 13.9).abs() < 1e-5);
        // UTF-8 multi-byte prefix counts chars, not bytes.
        assert!((letter_spaced_glyph_x("éa", "é".len(), 10.0, -0.5) - 9.5).abs() < 1e-5);
    }

    #[test]
    fn svg_bitmap_snaps_the_origin_without_stretching_the_paths() {
        let bounds = Bounds {
            origin: point(px(155.0), px(215.25)),
            size: size(px(80.0), px(102.84375)),
        };
        let (image, w, h, transform) = svg_bitmap(bounds, 1.0);
        assert_eq!(image.origin, point(px(155.0), px(215.0)));
        assert_eq!((w, h), (80, 103));
        assert_eq!(transform.a, transform.d);
        assert_eq!((h as f32 - 102.84375 * transform.d) * 0.5 + transform.ty, 0.0);
    }

    #[test]
    fn adjacent_cards_share_a_pixel_edge_even_with_fractional_line_heights() {
        let first = Bounds {
            origin: point(px(24.0), px(668.09375)),
            size: size(px(342.0), px(97.453125)),
        };
        let next = Bounds { origin: first.bottom_left(), ..first };
        let card = snapped_box(first, 1.0);
        assert_eq!(card.origin.y, px(668.0));
        assert_eq!(card.size.height, px(98.0));
        assert_eq!(card.bottom_left(), snapped_box(next, 1.0).origin);
        assert_eq!(snapped_box(first, 2.0).bottom_left().y, px(765.5));
    }

    #[test]
    fn light_on_dark_gamma_boost_only_applies_to_light_on_dark_text() {
        assert_eq!(light_on_dark_gamma_boost(0xFF0A_0A0A, 0xFFFF_FFFF), 0.0);
        assert_eq!(light_on_dark_gamma_boost(0xFF73_7373, 0xFFFF_FFFF), 0.0);
        let modal = light_on_dark_gamma_boost(0xFFFF_FFFF, 0xFF0F_172A);
        let fixed = light_on_dark_gamma_boost(0xFFFF_FFFF, 0xFF1D_4ED8);
        assert!(modal > 0.35 && modal <= 0.55, "unexpected Open Modal boost: {modal}");
        assert!(fixed > 0.25 && fixed <= 0.55, "unexpected Fixed boost: {fixed}");
        assert!(modal > fixed, "darker background should have larger gamma-2.0 boost");
    }

    #[test]
    fn ua_focus_ring_strokes_match_platform_and_color_scheme() {
        assert_eq!(
            ua_focus_ring_strokes(false, false),
            [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF00_5FCC)]
        );
        assert_eq!(
            ua_focus_ring_strokes(false, true),
            [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF00_5FCC)]
        );
        assert_eq!(
            ua_focus_ring_strokes(true, false),
            [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF10_1010)]
        );
        assert_eq!(
            ua_focus_ring_strokes(true, true),
            [(2.0, 1.0, 0xFF10_1010), (1.0, 2.0, 0xFFFF_FFFF)]
        );
    }
}
