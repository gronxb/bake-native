//! Pure geometry, color compositing, opacity-group, transform classification, and clip math
//! for the GPUI scene builder. No `bake-core` DOM traversal or GPUI window dependency.

pub(crate) use bake_core::paint_effects::replay::{blend_rgb, composite_argb_over};
use bake_core::style::{Frame, GradientSpec, ShadowSpec, TextAlignWord, Transform2D};
use bake_core::tags::Tag;

use super::{PaintContent, PaintRecord};

pub(super) fn intersect(a: Frame, b: Frame) -> Frame {
    let x1 = a.x.max(b.x);
    let y1 = a.y.max(b.y);
    let x2 = (a.x + a.w).min(b.x + b.w);
    let y2 = (a.y + a.h).min(b.y + b.h);
    Frame {
        x: x1,
        y: y1,
        w: (x2 - x1).max(0.0),
        h: (y2 - y1).max(0.0),
    }
}

/// Compose the local box origin and scroll adjustment with a CSS transform.
/// Host setters supply transform origins in percent.
pub(super) fn world_transform(
    parent: Transform2D,
    frame: Frame,
    shift: (f32, f32),
    t: Transform2D,
    origin: (f32, f32),
) -> Transform2D {
    let ox = frame.w * (origin.0 * 0.01);
    let oy = frame.h * (origin.1 * 0.01);
    let local = Transform2D {
        tx: frame.x + shift.0 + t.tx + ox - (t.a * ox + t.c * oy),
        ty: frame.y + shift.1 + t.ty + oy - (t.b * ox + t.d * oy),
        ..t
    };
    Transform2D::multiply(parent, local)
}

pub(super) fn transform_aabb(w: f32, h: f32, m: Transform2D) -> Frame {
    let map = |x: f32, y: f32| (m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty);
    let pts = [map(0.0, 0.0), map(w, 0.0), map(w, h), map(0.0, h)];
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for (x, y) in pts {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    Frame {
        x: min_x,
        y: min_y,
        w: (max_x - min_x).max(0.0),
        h: (max_y - min_y).max(0.0),
    }
}

pub(crate) fn layer_record(vp: Frame, bg_argb: u32) -> PaintRecord {
    PaintRecord {
        node_ptr: 0,
        tag: Tag::View,
        bounds: vp,
        transform: Transform2D::IDENTITY,
        clip_rect: Some(vp),
        content_clip: None,
        bg_argb,
        bg_image: None,
        gradient: GradientSpec::default(),
        css_background: bake_css::Rare::new(),
        css_effects: bake_css::Rare::new(),
        text_color_argb: 0,
        radius: [0.0; 4],
        radius_y: None,
        border: Default::default(),
        border_widths: [0.0; 4],
        border_colors: [0; 4],
        border_styles: [0; 4],
        border_is_ring: false,
        ring_width: 0.0,
        ring_radii: [0.; 4],
        ring_color_argb: 0,
        background_clip: 0,
        opacity: 1.0,
        opacity_group: None,
        opacity_group_has_ancestor_bg: false,
        shadow: ShadowSpec::default(),
        shadow_spread: 0.,
        shadow_inset: false,
        handlers: 0,
        focus_visible: false,
        dark_mode: false,
        subpixel_transform: false,
        content: PaintContent::Box,
    }
}

/// Classify a node's world 2D transform into `(record_bounds, record_transform, scale_x, scale_y)`.
pub(super) fn classify_world_transform(
    raw_w: f32,
    raw_h: f32,
    world_mat: Transform2D,
) -> (Frame, Transform2D, f32, f32) {
    let local = Frame { w: raw_w, h: raw_h, ..Frame::default() };
    let Transform2D { a, b, c, d, tx, ty } = world_mat;
    if !(b.abs() <= 1e-4 && c.abs() <= 1e-4 && a > 0. && d > 0.) {
        return (local, world_mat, 1., 1.);
    }
    let bounds = Frame { x: tx, y: ty, ..local };
    if (a - 1.).abs() <= 1e-4 && (d - 1.).abs() <= 1e-4 {
        return (bounds, Transform2D::IDENTITY, 1., 1.);
    }
    (
        Frame { w: raw_w * a, h: raw_h * d, ..bounds },
        Transform2D { a, d, ..Transform2D::IDENTITY },
        a,
        d,
    )
}

/// Compute the centered viewport rect for a sheet of `(w, h)` inside viewport `vp`.
pub(super) fn center_rect_in_viewport(w: f32, h: f32, vp: Frame) -> Frame {
    let w = w.max(0.0);
    let h = h.max(0.0);
    let x = ((vp.w - w) * 0.5).max(0.0);
    let y = ((vp.h - h) * 0.5).max(0.0);
    Frame { x, y, w, h }
}

/// The side of a text (`0 = left`, `1 = center`, `2 = right`, `3 = justify`) from the number that all hosts get: 0 is
/// the start of the direction and 2 its end. Only the 0 and the 2 of older JavaScript in rtl can each be two sides. There
/// the stylesheet says which, as it always has here.
pub(crate) fn resolve_physical_text_align(
    align: u8,
    word: TextAlignWord,
    css_align: Option<bake_css::CssTextAlign>,
    rtl: bool,
) -> u8 {
    use bake_css::CssTextAlign;
    match (align, word) {
        (0, TextAlignWord::LeftOrStart | TextAlignWord::MatchedLeft) if rtl => if css_align == Some(CssTextAlign::Left) { 0 } else { 2 },
        (2, TextAlignWord::RightOrEnd | TextAlignWord::MatchedRight) if rtl => if css_align == Some(CssTextAlign::End) { 0 } else { 2 },
        (0 | 2, _) if rtl => 2 - align,
        _ => align,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn intersect_overlapping_and_disjoint_rects() {
        let a = Frame { x: 10.0, y: 20.0, w: 100.0, h: 80.0 };
        let b = Frame { x: 50.0, y: 40.0, w: 100.0, h: 100.0 };
        let hit = intersect(a, b);
        assert_eq!((hit.x, hit.y, hit.w, hit.h), (50.0, 40.0, 60.0, 60.0));

        let c = Frame { x: 200.0, y: 200.0, w: 20.0, h: 20.0 };
        let miss = intersect(a, c);
        assert_eq!((miss.w, miss.h), (0.0, 0.0));
    }

    #[test]
    fn world_transform_scales_about_percentage_origin_before_parent_translation() {
        let parent = Transform2D { tx: 3., ty: 8., ..Default::default() };
        let frame = Frame { x: 10., y: 20., w: 40., h: 12. };
        let scale = Transform2D { a: 2., d: 3., ..Default::default() };
        let m = world_transform(parent, frame, (1., -2.), scale, (25., 50.));
        assert_eq!((m.tx, m.ty), (4., 14.));
    }

    #[test]
    fn transform_aabb_handles_rotation_and_translation() {
        // 90-degree clockwise rotation around origin: (x, y) -> (-y, x), translated by (10, 20)
        let m = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 10.0, ty: 20.0 };
        let box_ = transform_aabb(40.0, 10.0, m);
        assert!((box_.x - 0.0).abs() < 1e-4);
        assert!((box_.y - 20.0).abs() < 1e-4);
        assert!((box_.w - 10.0).abs() < 1e-4);
        assert!((box_.h - 40.0).abs() < 1e-4);
    }

    #[test]
    fn classify_world_transform_distinguishes_translate_scale_and_general() {
        let t = Transform2D { a: 1.0, b: 0.0, c: 0.0, d: 1.0, tx: 15.0, ty: 25.0 };
        let (b, mat, sx, sy) = classify_world_transform(100.0, 50.0, t);
        assert_eq!((b.x, b.y, b.w, b.h), (15.0, 25.0, 100.0, 50.0));
        assert_eq!(mat, Transform2D::IDENTITY);
        assert_eq!((sx, sy), (1.0, 1.0));

        let s = Transform2D { a: 2.0, b: 0.0, c: 0.0, d: 0.5, tx: 10.0, ty: 20.0 };
        let (b, mat, sx, sy) = classify_world_transform(100.0, 50.0, s);
        assert_eq!((b.x, b.y, b.w, b.h), (10.0, 20.0, 200.0, 25.0));
        assert_eq!((mat.a, mat.d, mat.tx, mat.ty), (2.0, 0.5, 0.0, 0.0));
        assert_eq!((sx, sy), (2.0, 0.5));

        let rot = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 5.0, ty: 6.0 };
        let (b, mat, sx, sy) = classify_world_transform(100.0, 50.0, rot);
        assert_eq!((b.x, b.y, b.w, b.h), (0.0, 0.0, 100.0, 50.0));
        assert_eq!(mat, rot);
        assert_eq!((sx, sy), (1.0, 1.0));
    }

    #[test]
    fn resolve_physical_text_align_flips_start_and_end_under_rtl() {
        use bake_css::CssTextAlign;
        let all = [None, Some(CssTextAlign::Start), Some(CssTextAlign::Left), Some(CssTextAlign::Right), Some(CssTextAlign::End)];
        let sides = |word, css, rtl| [0, 1, 2, 3].map(|align| resolve_physical_text_align(align, word, css, rtl));
        for css in all {
            // The side comes from the number alone, whatever the style says: `left` in rtl arrives as 2.
            for word in [TextAlignWord::Start, TextAlignWord::End, TextAlignWord::Side] {
                assert_eq!(sides(word, css, false), [0, 1, 2, 3], "{css:?}");
                assert_eq!(sides(word, css, true), [2, 1, 0, 3], "{css:?}");
            }
            // The numbers of older JavaScript keep their sides, which the stylesheet decides in rtl.
            let left = css == Some(CssTextAlign::Left);
            let end = css == Some(CssTextAlign::End);
            assert_eq!(sides(TextAlignWord::LeftOrStart, css, false)[0], 0, "{css:?}");
            assert_eq!(sides(TextAlignWord::RightOrEnd, css, false)[2], 2, "{css:?}");
            assert_eq!(sides(TextAlignWord::LeftOrStart, css, true)[0], if left { 0 } else { 2 }, "{css:?}");
            assert_eq!(sides(TextAlignWord::RightOrEnd, css, true)[2], if end { 0 } else { 2 }, "{css:?}");
        }
    }
}
