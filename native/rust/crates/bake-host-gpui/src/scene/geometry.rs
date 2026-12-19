//! Pure geometry, color compositing, opacity-group, transform classification, and clip math
//! for the GPUI scene builder. No `bake-core` DOM traversal or GPUI window dependency.

use bake_core::style::{Frame, GradientSpec, ShadowSpec, Transform2D};
use bake_core::tags::Tag;

use super::{OpacityGroup, PaintContent, PaintRecord};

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
/// Both host setters and the legacy scene supply transform origins in percent.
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

pub(super) fn clamp_radii_local(r: [f32; 4], w: f32, h: f32) -> [f32; 4] {
    if w <= 0.0 || h <= 0.0 {
        return [0.0; 4];
    }
    let cap = w.max(h);
    let out = r.map(|v| if v.is_finite() { v.clamp(0.0, cap) } else { cap });
    let fit = |len: f32, sum: f32| if sum > len { len / sum } else { 1.0 };
    let scale = fit(w, out[0] + out[1])
        .min(fit(w, out[2] + out[3]))
        .min(fit(h, out[0] + out[3]))
        .min(fit(h, out[1] + out[2]));
    out.map(|v| v * scale)
}

pub(super) fn composite_argb_over(src: u32, dst: u32) -> u32 {
    let sa = ((src >> 24) & 0xFF) as f32 / 255.0;
    if sa <= 0.0 {
        return dst;
    }
    if sa >= 1.0 {
        return src;
    }
    let sr = ((src >> 16) & 0xFF) as f32;
    let sg = ((src >> 8) & 0xFF) as f32;
    let sb = (src & 0xFF) as f32;
    let dr = ((dst >> 16) & 0xFF) as f32;
    let dg = ((dst >> 8) & 0xFF) as f32;
    let db = (dst & 0xFF) as f32;
    let r = (sr * sa + dr * (1.0 - sa)).round().clamp(0.0, 255.0) as u32;
    let g = (sg * sa + dg * (1.0 - sa)).round().clamp(0.0, 255.0) as u32;
    let b = (sb * sa + db * (1.0 - sa)).round().clamp(0.0, 255.0) as u32;
    0xFF00_0000 | (r << 16) | (g << 8) | b
}

pub(super) fn make_backdrop_record(vp: Frame, bg_argb: u32) -> PaintRecord {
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
        border_widths: [0.0; 4],
        border_colors: [0; 4],
        border_style: 0,
        border_is_ring: false,
        ring_width: 0.0,
        ring_color_argb: 0,
        background_clip: 0,
        opacity: 1.0,
        opacity_group: None,
        opacity_group_has_ancestor_bg: false,
        shadow: ShadowSpec::default(),
        handlers: 0,
        focus_visible: false,
        dark_mode: false,
        subpixel_transform: false,
        content: PaintContent::Box,
    }
}

/// Resolve the next opacity-group state for a node given its own opacity/background and parent state.
pub(super) fn resolve_opacity_group(
    parent_opacity_group: Option<OpacityGroup>,
    parent_group_has_bg: bool,
    parent_bg_argb: u32,
    parent_bg_solid: bool,
    node_opacity: f32,
    own_bg_alpha: u32,
) -> (Option<OpacityGroup>, bool, bool) {
    if let Some(g) = parent_opacity_group {
        (
            Some(OpacityGroup {
                backdrop_argb: g.backdrop_argb,
                group_opacity: g.group_opacity,
                inner_opacity: (g.inner_opacity * node_opacity).clamp(0.0, 1.0),
            }),
            parent_group_has_bg,
            parent_group_has_bg || own_bg_alpha > 0,
        )
    } else if node_opacity < 0.999 && parent_bg_solid && ((parent_bg_argb >> 24) & 0xFF) == 0xFF {
        (
            Some(OpacityGroup {
                backdrop_argb: parent_bg_argb,
                group_opacity: node_opacity,
                inner_opacity: 1.0,
            }),
            false,
            own_bg_alpha > 0,
        )
    } else {
        (None, false, false)
    }
}

/// Classify a node's world 2D transform into `(record_bounds, record_transform, scale_x, scale_y)`.
pub(super) fn classify_world_transform(
    raw_w: f32,
    raw_h: f32,
    world_mat: Transform2D,
) -> (Frame, Transform2D, f32, f32) {
    let is_pure_translate = (world_mat.a - 1.0).abs() <= 1e-4
        && world_mat.b.abs() <= 1e-4
        && world_mat.c.abs() <= 1e-4
        && (world_mat.d - 1.0).abs() <= 1e-4;
    let is_axis_pos_scale = !is_pure_translate
        && world_mat.b.abs() <= 1e-4
        && world_mat.c.abs() <= 1e-4
        && world_mat.a > 0.0
        && world_mat.d > 0.0;

    if is_pure_translate {
        (
            Frame {
                x: world_mat.tx,
                y: world_mat.ty,
                w: raw_w,
                h: raw_h,
            },
            Transform2D::IDENTITY,
            1.0,
            1.0,
        )
    } else if is_axis_pos_scale {
        (
            Frame {
                x: world_mat.tx,
                y: world_mat.ty,
                w: raw_w * world_mat.a,
                h: raw_h * world_mat.d,
            },
            Transform2D {
                a: world_mat.a,
                b: 0.0,
                c: 0.0,
                d: world_mat.d,
                tx: 0.0,
                ty: 0.0,
            },
            world_mat.a,
            world_mat.d,
        )
    } else {
        (
            Frame {
                x: 0.0,
                y: 0.0,
                w: raw_w,
                h: raw_h,
            },
            world_mat,
            1.0,
            1.0,
        )
    }
}

/// Propagate matching corner radii from a rounded overflow-clipping ancestor into a flush child box.
pub(super) fn apply_rounded_clip_to_radius(
    bounds: Frame,
    radius: &mut [f32; 4],
    rounded_clip: (Frame, [f32; 4]),
) {
    let (cf, cr) = rounded_clip;
    if (bounds.x - cf.x).abs() <= 0.5
        && (bounds.y - cf.y).abs() <= 0.5
        && cr[0] > 0.0
        && bounds.w >= cr[0]
        && bounds.h >= cr[0]
    {
        radius[0] = radius[0].max(cr[0]);
    }
    if ((bounds.x + bounds.w) - (cf.x + cf.w)).abs() <= 0.5
        && (bounds.y - cf.y).abs() <= 0.5
        && cr[1] > 0.0
        && bounds.w >= cr[1]
        && bounds.h >= cr[1]
    {
        radius[1] = radius[1].max(cr[1]);
    }
    if ((bounds.x + bounds.w) - (cf.x + cf.w)).abs() <= 0.5
        && ((bounds.y + bounds.h) - (cf.y + cf.h)).abs() <= 0.5
        && cr[2] > 0.0
        && bounds.w >= cr[2]
        && bounds.h >= cr[2]
    {
        radius[2] = radius[2].max(cr[2]);
    }
    if (bounds.x - cf.x).abs() <= 0.5
        && ((bounds.y + bounds.h) - (cf.y + cf.h)).abs() <= 0.5
        && cr[3] > 0.0
        && bounds.w >= cr[3]
        && bounds.h >= cr[3]
    {
        radius[3] = radius[3].max(cr[3]);
    }
}

/// Compute the centered viewport rect for a sheet of `(w, h)` inside viewport `vp`.
pub(super) fn center_rect_in_viewport(w: f32, h: f32, vp: Frame) -> Frame {
    let w = w.max(0.0);
    let h = h.max(0.0);
    let x = ((vp.w - w) * 0.5).max(0.0);
    let y = ((vp.h - h) * 0.5).max(0.0);
    Frame { x, y, w, h }
}

/// Resolve CSS logical/physical `text-align` to GPUI's physical alignment (`0 = left`, `1 = center`,
/// `2 = right`, `3 = justify`), honoring `direction: rtl` so `start` aligns right and `end` left
/// while preserving inline `StyleKey::TextAlign` overrides (where `raw_align` overrides `css_align`).
pub(crate) fn resolve_physical_text_align(
    raw_align: u8,
    css_align: Option<bake_css::CssTextAlign>,
    rtl: bool,
) -> u8 {
    use bake_css::CssTextAlign;
    match raw_align {
        1 => 1,
        3 => 3,
        0 => match css_align {
            Some(CssTextAlign::Left) => 0,
            _ if rtl => 2,
            _ => 0,
        },
        2 => match css_align {
            Some(CssTextAlign::End) if rtl => 0,
            _ => 2,
        },
        _ => raw_align,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_record() -> PaintRecord {
        make_backdrop_record(Frame::default(), 0)
    }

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
    fn clamp_radii_local_scales_proportionally_and_handles_zero_box() {
        assert_eq!(clamp_radii_local([10.0; 4], 0.0, 20.0), [0.0; 4]);
        // Sum on width = 120 > 60 -> factor 0.5
        let clamped = clamp_radii_local([80.0, 40.0, 40.0, 80.0], 60.0, 100.0);
        assert_eq!(clamped, [40.0, 20.0, 20.0, 40.0]);
    }

    #[test]
    fn composite_argb_over_handles_opaque_transparent_and_half_alpha() {
        assert_eq!(composite_argb_over(0x00FF_0000, 0xFF10_2030), 0xFF10_2030);
        assert_eq!(composite_argb_over(0xFFFF_0000, 0xFF10_2030), 0xFFFF_0000);
        // ~50% white over black -> mid-grey
        let blended = composite_argb_over(0x80FF_FFFF, 0xFF00_0000);
        assert_eq!((blended >> 24) & 0xFF, 0xFF);
        let r = (blended >> 16) & 0xFF;
        assert!((127..=129).contains(&r));
    }

    #[test]
    fn resolve_opacity_group_starts_nests_and_skips_non_solid() {
        // Non-solid parent cannot open a pre-blended opacity group
        let (grp, anc_bg, next_bg) = resolve_opacity_group(None, false, 0xFFFF_FFFF, false, 0.5, 0xFF);
        assert!(grp.is_none());
        assert!(!anc_bg && !next_bg);

        // Solid opaque parent opens an opacity group at node_opacity < 1
        let (grp, anc_bg, next_bg) = resolve_opacity_group(None, false, 0xFFFF_FFFF, true, 0.5, 0xFF);
        let g = grp.expect("should create group");
        assert_eq!(g.backdrop_argb, 0xFFFF_FFFF);
        assert!((g.group_opacity - 0.5).abs() < 1e-6);
        assert!((g.inner_opacity - 1.0).abs() < 1e-6);
        assert!(!anc_bg);
        assert!(next_bg);

        // Nested child multiplies inner_opacity and inherits ancestor_bg
        let (grp2, anc_bg2, next_bg2) = resolve_opacity_group(Some(g), next_bg, 0xFF11_2233, true, 0.4, 0);
        let g2 = grp2.expect("should keep group");
        assert_eq!(g2.backdrop_argb, 0xFFFF_FFFF);
        assert!((g2.inner_opacity - 0.4).abs() < 1e-6);
        assert!(anc_bg2);
        assert!(next_bg2);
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
    fn apply_rounded_clip_to_radius_inherits_flush_corners_only() {
        let clip = Frame { x: 10.0, y: 10.0, w: 100.0, h: 100.0 };
        let mut r = [0.0; 4];
        // Flush top strip: inherits TL & TR, not BR & BL
        let top_bar = Frame { x: 10.0, y: 10.0, w: 100.0, h: 30.0 };
        apply_rounded_clip_to_radius(top_bar, &mut r, (clip, [12.0, 12.0, 12.0, 12.0]));
        assert_eq!(r, [12.0, 12.0, 0.0, 0.0]);
    }

    #[test]
    fn uniform_border_color_distinguishes_mixed_and_transparent_sides() {
        let mut r = empty_record();
        assert!(!r.has_visible_border());
        assert_eq!(r.uniform_border_color(), Some(0));

        r.border_widths = [1.0, 0.0, 1.0, 0.0];
        r.border_colors = [0xFFE5_E5E5, 0, 0xFFE5_E5E5, 0];
        assert!(r.has_visible_border());
        assert_eq!(r.uniform_border_color(), Some(0xFFE5_E5E5));

        r.border_widths = [1.0, 0.0, 0.0, 3.0];
        r.border_colors = [0xFFE5_E5E5, 0, 0, 0x0000_0000];
        assert!(r.has_visible_border());
        assert_eq!(r.uniform_border_color(), None);

        r.border_colors = [0xFFE5_E5E5, 0, 0, 0xFF25_63EB];
        assert!(r.has_visible_border());
        assert_eq!(r.uniform_border_color(), None);

        r.border_colors = [0; 4];
        assert!(!r.has_visible_border());
        assert_eq!(r.uniform_border_color(), Some(0));
    }

    #[test]
    fn padding_box_subtracts_border_widths_from_radii() {
        let mut r = empty_record();
        r.background_clip = 1;
        r.border_widths = [2.0, 4.0, 2.0, 4.0];
        let (insets, radii) = r.padding_box([10.0, 10.0, 3.0, 1.0]).expect("padding_box");
        assert_eq!(insets, [2.0, 4.0, 2.0, 4.0]);
        assert_eq!(radii, [[6.0, 8.0], [6.0, 8.0], [0.0, 1.0], [0.0, 0.0]]);

        r.border_is_ring = true;
        assert!(r.padding_box([10.0; 4]).is_none());
    }

    #[test]
    fn resolve_physical_text_align_flips_start_and_end_under_rtl() {
        use bake_css::CssTextAlign;
        assert_eq!(resolve_physical_text_align(0, Some(CssTextAlign::Start), false), 0);
        assert_eq!(resolve_physical_text_align(0, Some(CssTextAlign::Start), true), 2);
        assert_eq!(resolve_physical_text_align(2, Some(CssTextAlign::End), false), 2);
        assert_eq!(resolve_physical_text_align(2, Some(CssTextAlign::End), true), 0);
        assert_eq!(resolve_physical_text_align(0, Some(CssTextAlign::Left), true), 0);
        assert_eq!(resolve_physical_text_align(2, Some(CssTextAlign::Right), true), 2);
        assert_eq!(resolve_physical_text_align(1, Some(CssTextAlign::Center), true), 1);
        assert_eq!(resolve_physical_text_align(1, Some(CssTextAlign::Start), false), 1);
        assert_eq!(resolve_physical_text_align(1, Some(CssTextAlign::Start), true), 1);
    }
}
