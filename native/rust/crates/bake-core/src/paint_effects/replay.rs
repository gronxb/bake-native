//! Paint state evaluated at replay time after direct opacity and scroll updates.
use crate::style::Frame;

/// CSS `opacity < 1` stacking-context compositing state when the group sits over a known solid
/// opaque backdrop `D`.
///
/// Painting foreground content (text, borders, child boxes) directly over an already-faded group
/// background `p*B + (1-p)*D` with alpha `p` double-blends the background. Pre-blending foreground
/// RGB as `p*F + (1-p)*D` and painting at `inner_opacity * a_f` yields
/// `p * [c*F + (1-c)*a_b*B] + (1 - p*(c + (1-c)*a_b)) * D`, which is algebraically identical to an
/// offscreen compositing group for every alpha `a_b`, `a_f` and glyph AA coverage `c`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OpacityGroup {
    pub backdrop_argb: u32,
    pub group_opacity: f32,
    pub inner_opacity: f32,
}

pub fn composite_argb_over(src: u32, dst: u32) -> u32 {
    let sa = ((src >> 24) & 0xFF) as f32 / 255.0;
    if sa <= 0.0 {
        return dst;
    }
    if sa >= 1.0 {
        return src;
    }
    blend_rgb(src, dst, sa) | 0xff00_0000
}

/// Blend color channels only. The caller chooses the output alpha.
pub fn blend_rgb(src: u32, dst: u32, opacity: f32) -> u32 {
    let channel = |shift: u32| {
        let fg = ((src >> shift) & 255) as f32;
        let bg = ((dst >> shift) & 255) as f32;
        ((fg * opacity + bg * (1. - opacity)).round() as u8 as u32) << shift
    };
    channel(16) | channel(8) | channel(0)
}

/// Resolve the next opacity-group state for a node given its own opacity/background and parent state.
fn resolve_opacity_group(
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

/// Propagate matching corner radii from a rounded overflow-clipping ancestor into a flush child box.
fn apply_rounded_clip_to_radius(
    bounds: Frame,
    radius: &mut [f32; 4],
    rounded_clip: (Frame, [f32; 4]),
) {
    let (cf, cr) = rounded_clip;
    let left = (bounds.x - cf.x).abs() <= 0.5;
    let right = ((bounds.x + bounds.w) - (cf.x + cf.w)).abs() <= 0.5;
    let top = (bounds.y - cf.y).abs() <= 0.5;
    let bottom = ((bounds.y + bounds.h) - (cf.y + cf.h)).abs() <= 0.5;
    let flush = [left && top, right && top, right && bottom, left && bottom];
    for (i, r) in cr.into_iter().enumerate() {
        if flush[i] && r > 0. && bounds.w >= r && bounds.h >= r {
            radius[i] = radius[i].max(r);
        }
    }
}

#[derive(Clone, Copy, Default)]
pub struct PaintBackdrop {
    pub color: u32,
    pub solid: bool,
    pub group: Option<OpacityGroup>,
    pub group_has_bg: bool,
}

impl PaintBackdrop {
    pub fn child(self, fill: u32, opacity: f32, non_solid: bool) -> (Self, bool) {
        let alpha = fill >> 24;
        let (group, ancestor_bg, group_has_bg) = resolve_opacity_group(
            self.group,
            self.group_has_bg,
            self.color,
            self.solid,
            opacity,
            alpha,
        );
        (
            Self {
                color: composite_argb_over(fill, self.color),
                solid: !non_solid && (self.solid || (alpha == 255 && opacity >= 0.999)),
                group,
                group_has_bg,
            },
            ancestor_bg,
        )
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct BorderPaint {
    pub visible: bool,
    pub uniform: Option<u32>,
    /// Every side that is drawn is solid. The style of a side that is not drawn says nothing: a
    /// box cut at a line end has the style `none` there.
    pub solid: bool,
    pub origin: [f32; 4],
    pub padding: Option<([f32; 4], [[f32; 2]; 4])>,
}

pub fn inner_corners(outer: [[f32; 2]; 4], [t, r, b, l]: [f32; 4]) -> [[f32; 2]; 4] {
    let edges = [[l, t], [r, t], [r, b], [l, b]];
    std::array::from_fn(|i| std::array::from_fn(|j| (outer[i][j] - edges[i][j]).max(0.)))
}

impl BorderPaint {
    pub fn resolve(
        widths: [f32; 4],
        colors: [u32; 4],
        styles: [u8; 4],
        ring: bool,
        padding: bool,
        corners: [[f32; 2]; 4],
        contour: Option<[[f32; 2]; 4]>,
    ) -> Self {
        let mut sides = (0..4).filter(|&i| widths[i] > 0.);
        let first = sides.next().map_or(0, |i| colors[i]);
        // A side of width 0 has no say, so a solid box cut at a line end stays uniform. A dashed
        // or dotted one still needs four equal styles: hosts draw those as they always did.
        let same_style =
            styles == [styles[0]; 4] || (0..4).all(|i| widths[i] <= 0. || styles[i] == 0);
        Self {
            visible: (0..4).any(|i| styles[i] != 3 && widths[i] > 0. && colors[i] >> 24 != 0),
            uniform: (same_style && sides.all(|i| colors[i] == first)).then_some(first),
            solid: (0..4).all(|i| widths[i] <= 0. || matches!(styles[i], 0 | 3)),
            origin: std::array::from_fn(|i| {
                if ring || styles[i] == 3 {
                    0.
                } else {
                    widths[i]
                }
            }),
            padding: (padding && !ring && widths.iter().any(|&w| w > 0.)).then(|| {
                (
                    widths,
                    contour.unwrap_or_else(|| inner_corners(corners, widths)),
                )
            }),
        }
    }
}

pub type RoundedClip = (Frame, [f32; 4]);

pub fn clip_box(
    bounds: Frame,
    radius: &mut [f32; 4],
    parent: Option<RoundedClip>,
    overflow: bool,
    insets: [f32; 4],
) -> (Option<Frame>, Option<RoundedClip>) {
    if let Some(clip) = parent {
        apply_rounded_clip_to_radius(bounds, radius, clip);
    }
    if !overflow {
        return (None, parent);
    }
    let [t, r, b, l] = insets;
    let rect = Frame {
        x: bounds.x + l,
        y: bounds.y + t,
        w: (bounds.w - l - r).max(0.),
        h: (bounds.h - t - b).max(0.),
    };
    let inner = super::radii::inset_radii(*radius, insets);
    (
        Some(rect),
        inner
            .iter()
            .any(|&r| r > 0.)
            .then_some((rect, inner))
            .or(parent),
    )
}

/// Returns true when the painted background-image region extends into any of the box's four
/// rounded-corner cutouts and therefore requires CPU rounded-rect clipping instead of direct
/// GPU `paint_image` quads.
#[allow(clippy::too_many_arguments)]
pub fn bg_needs_rounded_clip(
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
    let x1 = if rep_x {
        bw
    } else {
        (origin_x + draw_w).min(bw)
    };
    let y0 = if rep_y { 0.0 } else { origin_y.max(0.0) };
    let y1 = if rep_y {
        bh
    } else {
        (origin_y + draw_h).min(bh)
    };
    if x1 <= x0 || y1 <= y0 {
        return false;
    }
    let [tl, tr, br, bl] = radii;
    let outside_arc =
        |dx: f32, dy: f32, r: f32| r > 0.0 && dx > 0.0 && dy > 0.0 && dx * dx + dy * dy > r * r;
    outside_arc(tl - x0, tl - y0, tl)
        || outside_arc(x1 - (bw - tr), tr - y0, tr)
        || outside_arc(x1 - (bw - br), y1 - (bh - br), br)
        || outside_arc(bl - x0, y1 - (bh - bl), bl)
}

#[cfg(test)]
mod tests {
    use super::*;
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
        let (grp, anc_bg, next_bg) =
            resolve_opacity_group(None, false, 0xFFFF_FFFF, false, 0.5, 0xFF);
        assert!(grp.is_none());
        assert!(!anc_bg && !next_bg);

        // Solid opaque parent opens an opacity group at node_opacity < 1
        let (grp, anc_bg, next_bg) =
            resolve_opacity_group(None, false, 0xFFFF_FFFF, true, 0.5, 0xFF);
        let g = grp.expect("should create group");
        assert_eq!(g.backdrop_argb, 0xFFFF_FFFF);
        assert!((g.group_opacity - 0.5).abs() < 1e-6);
        assert!((g.inner_opacity - 1.0).abs() < 1e-6);
        assert!(!anc_bg);
        assert!(next_bg);

        // Nested child multiplies inner_opacity and inherits ancestor_bg
        let (grp2, anc_bg2, next_bg2) =
            resolve_opacity_group(Some(g), next_bg, 0xFF11_2233, true, 0.4, 0);
        let g2 = grp2.expect("should keep group");
        assert_eq!(g2.backdrop_argb, 0xFFFF_FFFF);
        assert!((g2.inner_opacity - 0.4).abs() < 1e-6);
        assert!(anc_bg2);
        assert!(next_bg2);
    }

    #[test]
    fn apply_rounded_clip_to_radius_inherits_flush_corners_only() {
        let clip = Frame {
            x: 10.0,
            y: 10.0,
            w: 100.0,
            h: 100.0,
        };
        let mut r = [0.0; 4];
        // Flush top strip: inherits TL & TR, not BR & BL
        let top_bar = Frame {
            x: 10.0,
            y: 10.0,
            w: 100.0,
            h: 30.0,
        };
        apply_rounded_clip_to_radius(top_bar, &mut r, (clip, [12.0, 12.0, 12.0, 12.0]));
        assert_eq!(r, [12.0, 12.0, 0.0, 0.0]);
    }

    #[test]
    fn bg_needs_rounded_clip_skips_interior_contain_and_clips_cover_and_tile() {
        // .bg-contain: 68x52 box with 8px radius, 64x42.67 image centered at (2, 4.67) stays inside arcs.
        assert!(!bg_needs_rounded_clip(
            68.0, 52.0, [8.0; 4], 2.0, 4.67, 64.0, 42.67, false, false
        ));
        // .bg-x: horizontal strip vertically centered at y=[22, 30] misses 8px top/bottom corners.
        assert!(!bg_needs_rounded_clip(
            68.0, 52.0, [8.0; 4], 2.0, 22.0, 8.0, 8.0, true, false
        ));
        // .bg-cover: overflows left/right edges into corner cutouts.
        assert!(bg_needs_rounded_clip(
            68.0, 52.0, [8.0; 4], -2.0, 2.0, 72.0, 48.0, false, false
        ));
        // .bg-tile: repeats both axes into all four corners.
        assert!(bg_needs_rounded_clip(
            68.0, 52.0, [8.0; 4], 2.0, 2.0, 8.0, 8.0, true, true
        ));
        // Zero radii never need rounded clipping.
        assert!(!bg_needs_rounded_clip(
            68.0, 52.0, [0.0; 4], 0.0, 0.0, 8.0, 8.0, true, true
        ));
    }

    #[test]
    fn border_keeps_transparent_edges_in_padding_and_distinguishes_mixed_colors() {
        let corners = [10., 10., 3., 1.].map(|r| [r, r]);
        let border = |colors, ring| {
            BorderPaint::resolve([2., 4., 2., 4.], colors, [0; 4], ring, true, corners, None)
        };
        let mixed = border([u32::MAX, 0, 0, 0], false);
        assert!(mixed.visible);
        assert_eq!(mixed.uniform, None);
        assert_eq!(
            mixed.padding,
            Some(([2., 4., 2., 4.], [[6., 8.], [6., 8.], [0., 1.], [0., 0.]]))
        );
        assert!(!border([0; 4], false).visible);
        assert_eq!(border([0; 4], false).uniform, Some(0));
        assert_eq!(border([u32::MAX; 4], true).padding, None);
    }

    #[test]
    fn a_border_is_solid_when_every_drawn_side_is() {
        let solid = |widths, styles| {
            BorderPaint::resolve(
                widths,
                [u32::MAX; 4],
                styles,
                false,
                false,
                [[10.; 2]; 4],
                None,
            )
            .solid
        };
        for cut in 0..4 {
            let widths = std::array::from_fn(|i| if i == cut { 0. } else { 2. });
            let of = |style| std::array::from_fn(|i| if i == cut { 3 } else { style });
            assert!(solid(widths, of(0)), "a solid box without side {cut}");
            assert!(!solid(widths, of(1)), "a dashed box without side {cut}");
            assert!(!solid(widths, of(2)), "a dotted box without side {cut}");
        }
        assert!(solid([0.; 4], [1; 4]), "nothing is drawn");
        assert!(!solid([2.; 4], [0, 0, 1, 0]), "one dashed side");
    }

    #[test]
    fn a_solid_box_cut_at_a_line_end_is_uniform_and_a_dashed_one_stays_as_it_was() {
        let border = |widths, colors, styles| {
            BorderPaint::resolve(widths, colors, styles, false, false, [[10.; 2]; 4], None).uniform
        };
        let red = 0xFFFF_0000;
        let cut = [2., 2., 2., 0.];
        assert_eq!(border(cut, [red, red, red, 0], [0, 0, 0, 3]), Some(red));
        assert_eq!(
            border(cut, [red, 1, red, 0], [0, 0, 0, 3]),
            None,
            "two colors"
        );
        assert_eq!(
            border([2.; 4], [red; 4], [0, 0, 0, 3]),
            None,
            "the side still has a width"
        );
        for style in [1, 2] {
            assert_eq!(
                border(cut, [red, red, red, 0], [style, style, style, 3]),
                None
            );
            assert_eq!(border([2.; 4], [red; 4], [style; 4]), Some(red));
        }
    }
}
