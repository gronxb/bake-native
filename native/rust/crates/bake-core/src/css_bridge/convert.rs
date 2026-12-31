//! Pure value conversions between `bake-css` types and `bake-core` style representations.

use bake_css::{
    background_url, ComputedStyle as CssComputed, CssAlign, CssBackgroundSize, CssLineHeight,
    CssObjectFit, CssOverflow, CssTextWrap, CssWhiteSpace, GridTrack, Length, LinearGradient, Rgba,
    TransformOp,
};

use crate::style::{AppliedBgImageSpec, Dim, GradientSpec, ShadowSpec, StyleSpecified, Transform2D};
use crate::style_keys::StyleKey;

pub(super) fn length_to_pct_px(l: Length, default_pct: f32) -> (f32, f32) {
    match l {
        Length::Px(px) => (0.0, px as f32),
        Length::Percent(p) => ((p as f32) * 0.01, 0.0),
        Length::Calc { px, percent } => ((percent as f32) * 0.01, px as f32),
        Length::Math(id) => (0.0, id.eval(0.0) as f32),
        Length::Auto | Length::None => (default_pct, 0.0),
    }
}

fn bg_size_dim(l: Length) -> (u8, f32, f32) {
    match l {
        Length::Auto | Length::None => (1, 0.0, 0.0),
        Length::Px(px) => (0, 0.0, px as f32),
        Length::Percent(p) => (0, (p as f32) * 0.01, 0.0),
        Length::Calc { px, percent } => (0, (percent as f32) * 0.01, px as f32),
        Length::Math(id) => (0, 0.0, id.eval(0.0) as f32),
    }
}

/// Extract CSS `background-image: url(...)` along with full CSS size, position, and repeat specs.
pub fn extract_background_image(css: &CssComputed) -> Option<(String, AppliedBgImageSpec)> {
    let raw = css.bg.background_image.as_deref()?;
    let url = background_url(raw)?;
    let (size_mode, (width_auto, width_pct, width_px), (height_auto, height_pct, height_px)) =
        match css.bg.background_size {
            CssBackgroundSize::Cover => (1u8, (1, 0.0, 0.0), (1, 0.0, 0.0)),
            CssBackgroundSize::Contain => (2u8, (1, 0.0, 0.0), (1, 0.0, 0.0)),
            CssBackgroundSize::Explicit(w, h) => (0u8, bg_size_dim(w), bg_size_dim(h)),
        };
    let (pos_x_pct, pos_x_px) = length_to_pct_px(css.bg.background_position.x, 0.0);
    let (pos_y_pct, pos_y_px) = length_to_pct_px(css.bg.background_position.y, 0.0);
    let repeat_mode =
        u8::from(css.bg.background_repeat.x) | (u8::from(css.bg.background_repeat.y) << 1);
    Some((
        url,
        AppliedBgImageSpec {
            size_mode,
            repeat_mode,
            width_auto,
            height_auto,
            width_pct,
            width_px,
            height_pct,
            height_px,
            pos_x_pct,
            pos_x_px,
            pos_y_pct,
            pos_y_px,
        },
    ))
}

pub(super) fn argb_to_rgba(c: u32) -> Rgba {
    let ch = |shift: u32| f64::from((c >> shift) & 0xff) / 255.0;
    Rgba { r: ch(16), g: ch(8), b: ch(0), a: ch(24) }
}

pub(crate) fn rgba_to_argb(c: Rgba) -> u32 {
    let a = (c.a * 255.0).round().clamp(0.0, 255.0) as u32;
    let r = (c.r * 255.0).round().clamp(0.0, 255.0) as u32;
    let g = (c.g * 255.0).round().clamp(0.0, 255.0) as u32;
    let b = (c.b * 255.0).round().clamp(0.0, 255.0) as u32;
    (a << 24) | (r << 16) | (g << 8) | b
}

pub(crate) fn css_transform_has_percent(ops: &[TransformOp]) -> bool {
    let has_pct = |l: Length| match l {
        Length::Percent(_) => true,
        Length::Calc { percent, .. } => percent != 0.0,
        Length::Math(_) => true,
        _ => false,
    };
    ops.iter().any(|op| match *op {
        TransformOp::Translate(lx, ly) => has_pct(lx) || has_pct(ly),
        _ => false,
    })
}

pub(crate) fn inline_has_transform(inline: &StyleSpecified) -> bool {
    inline.entries.iter().any(|e| {
        matches!(
            StyleKey::from_u16(e.key),
            Some(
                StyleKey::TranslateX
                    | StyleKey::TranslateY
                    | StyleKey::ScaleX
                    | StyleKey::ScaleY
                    | StyleKey::Rotate
                    | StyleKey::SkewX
                    | StyleKey::SkewY
            )
        )
    })
}

pub(crate) fn transform_from_css_ops(ops: &[TransformOp], box_w: f32, box_h: f32) -> Transform2D {
    if ops.is_empty() {
        return Transform2D::IDENTITY;
    }
    let mut acc = Transform2D::IDENTITY;
    for op in ops {
        let step = match *op {
            TransformOp::Translate(lx, ly) => {
                let tx = lx.resolve(Some(box_w as f64)).unwrap_or(0.0) as f32;
                let ty = ly.resolve(Some(box_h as f64)).unwrap_or(0.0) as f32;
                Transform2D { tx, ty, ..Transform2D::IDENTITY }
            }
            TransformOp::Scale(sx, sy) => {
                Transform2D { a: sx as f32, d: sy as f32, ..Transform2D::IDENTITY }
            }
            TransformOp::Rotate(deg) => {
                let rad = (deg as f32).to_radians();
                let cos = rad.cos();
                let sin = rad.sin();
                Transform2D { a: cos, b: sin, c: -sin, d: cos, tx: 0.0, ty: 0.0 }
            }
        };
        acc = Transform2D::multiply(acc, step);
    }
    acc
}

pub(super) fn parse_blur_from_css_str(raw: &str, font_size: f32, root_font_size: f32) -> f32 {
    let lower = raw.to_ascii_lowercase();
    let Some(idx) = lower.find("blur(") else {
        return 0.0;
    };
    let rest = &lower[idx + 5..];
    let Some(end) = rest.find(')') else {
        return 0.0;
    };
    let arg = rest[..end].trim();
    if let Some(v) = arg.strip_suffix("px") {
        v.trim().parse::<f32>().unwrap_or(0.0).max(0.0)
    } else if let Some(v) = arg.strip_suffix("rem") {
        (v.trim().parse::<f32>().unwrap_or(0.0) * root_font_size).max(0.0)
    } else if let Some(v) = arg.strip_suffix("em") {
        (v.trim().parse::<f32>().unwrap_or(0.0) * font_size).max(0.0)
    } else {
        arg.parse::<f32>().unwrap_or(0.0).max(0.0)
    }
}

pub(super) fn gradient_from_css(grad: &LinearGradient, box_w: f32, box_h: f32) -> GradientSpec {
    let w_ref = if box_w > 0.0 { box_w as f64 } else { 100.0 };
    let h_ref = if box_h > 0.0 { box_h as f64 } else { 100.0 };
    let angle = grad.angle(w_ref, h_ref);
    let line_len = LinearGradient::line_length(w_ref, h_ref, angle).max(1.0);
    let resolved = grad.resolved_stops(line_len);
    if resolved.len() < 2 {
        return GradientSpec::default();
    }
    let mut spec = GradientSpec {
        angle_deg: angle as f32,
        stop_count: 0,
        colors: [0; 4],
        stops: [0.0; 4],
    };
    if resolved.len() <= 4 {
        spec.stop_count = resolved.len() as u8;
        for (i, (c, pos)) in resolved.iter().enumerate() {
            spec.colors[i] = rgba_to_argb(*c);
            spec.stops[i] = (*pos as f32).clamp(0.0, 1.0);
        }
    } else {
        // Preserve start, end, and two intermediate stops when > 4 stops are specified
        let last = resolved.len() - 1;
        let idxs = [0, last / 3, (last * 2) / 3, last];
        spec.stop_count = 4;
        for (slot, &idx) in idxs.iter().enumerate() {
            let (c, pos) = resolved[idx];
            spec.colors[slot] = rgba_to_argb(c);
            spec.stops[slot] = (pos as f32).clamp(0.0, 1.0);
        }
    }
    spec
}

pub(super) fn border_style_to_u8(s: &str) -> u8 {
    let s = s.trim();
    let is = |keyword: &str| s.eq_ignore_ascii_case(keyword);
    if !bake_css::border_has_line(s) {
        crate::border::NONE
    } else if is("dashed") {
        1
    } else if is("dotted") {
        2
    } else {
        crate::border::SOLID
    }
}

pub(super) fn object_fit_to_u8(o: CssObjectFit) -> u8 {
    match o {
        CssObjectFit::Cover => 0,
        CssObjectFit::Contain => 1,
        CssObjectFit::Fill => 2,
        CssObjectFit::None => 3,
        CssObjectFit::ScaleDown => 4,
    }
}

pub(crate) fn len_to_dim(l: Length, default: Dim) -> Dim {
    match l {
        Length::Px(v) => Dim::Point(v as f32),
        Length::Percent(p) => Dim::Percent(p as f32),
        Length::Auto | Length::None => default,
        Length::Calc { px, percent } => {
            if percent == 0.0 {
                Dim::Point(px as f32)
            } else if px == 0.0 {
                Dim::Percent(percent as f32)
            } else {
                Dim::Calc(px as f32, percent as f32)
            }
        }
        Length::Math(id) => Dim::Math(id),
    }
}

pub(super) fn align_to_u8(a: CssAlign, default: u8) -> u8 {
    match a {
        CssAlign::Stretch => 0,
        CssAlign::FlexStart | CssAlign::Start | CssAlign::Left | CssAlign::SelfStart => 1,
        CssAlign::FlexEnd | CssAlign::End | CssAlign::Right | CssAlign::SelfEnd => 2,
        CssAlign::Center => 3,
        CssAlign::Baseline => 4,
        CssAlign::LastBaseline => 6,
        CssAlign::SpaceBetween => 3, // handled separately for justify
        CssAlign::SpaceAround => 4,
        CssAlign::SpaceEvenly => 5,
        CssAlign::Auto | CssAlign::Normal => default,
    }
}

pub(super) fn justify_self_to_u8(a: CssAlign) -> u8 {
    match a {
        CssAlign::Auto => 0,
        CssAlign::Stretch => 1,
        CssAlign::FlexStart | CssAlign::Start => 2,
        CssAlign::FlexEnd | CssAlign::End => 3,
        CssAlign::Center => 4,
        CssAlign::Baseline => 5,
        CssAlign::Normal => 6,
        CssAlign::LastBaseline => 7,
        CssAlign::SelfStart => 8,
        CssAlign::SelfEnd => 9,
        CssAlign::Left => 10,
        CssAlign::Right => 11,
        CssAlign::SpaceBetween | CssAlign::SpaceAround | CssAlign::SpaceEvenly => 0,
    }
}

pub(super) fn justify_to_u8(a: CssAlign, default: u8) -> u8 {
    match a {
        CssAlign::FlexStart | CssAlign::Start | CssAlign::Left => 0,
        CssAlign::FlexEnd | CssAlign::End | CssAlign::Right => 1,
        CssAlign::Center => 2,
        CssAlign::SpaceBetween => 3,
        CssAlign::SpaceAround => 4,
        CssAlign::SpaceEvenly => 5,
        _ => default,
    }
}

pub(super) fn overflow_to_u8(o: CssOverflow) -> u8 {
    match o {
        CssOverflow::Visible => 0,
        CssOverflow::Hidden | CssOverflow::Clip => 1,
        CssOverflow::Scroll | CssOverflow::Auto => 2,
    }
}

pub(super) fn white_space_to_u8(ws: CssWhiteSpace, tw: CssTextWrap) -> u8 {
    match (ws, tw) {
        (CssWhiteSpace::Normal, CssTextWrap::Nowrap) => 1,
        (CssWhiteSpace::Normal, _) => 0,
        (CssWhiteSpace::Nowrap, CssTextWrap::Auto | CssTextWrap::Nowrap) => 1,
        (CssWhiteSpace::Nowrap, _) => 0,
        (CssWhiteSpace::Pre, CssTextWrap::Auto | CssTextWrap::Nowrap) => 2,
        (CssWhiteSpace::Pre, _) => 3,
        (CssWhiteSpace::PreWrap | CssWhiteSpace::BreakSpaces, CssTextWrap::Nowrap) => 2,
        (CssWhiteSpace::PreWrap | CssWhiteSpace::BreakSpaces, _) => 3,
        (CssWhiteSpace::PreLine, CssTextWrap::Nowrap) => 1,
        (CssWhiteSpace::PreLine, _) => 4,
    }
}

pub(super) fn cursor_to_u8(cursor: &str) -> u8 {
    match cursor {
        "pointer" => 1,
        "text" | "vertical-text" => 2,
        "not-allowed" | "no-drop" => 3,
        "default" => 4,
        "grab" => 5,
        "grabbing" => 6,
        "crosshair" => 7,
        "col-resize" | "ew-resize" | "e-resize" | "w-resize" => 8,
        "row-resize" | "ns-resize" | "n-resize" | "s-resize" => 9,
        "none" => 10,
        "move" | "all-scroll" => 11,
        "copy" => 12,
        "alias" => 13,
        "context-menu" => 14,
        _ => 0,
    }
}

/// The first keyword of each number of [`cursor_to_u8`].
const CURSORS: [&str; 15] = [
    "auto", "pointer", "text", "not-allowed", "default", "grab", "grabbing", "crosshair", "ew-resize", "ns-resize", "none",
    "move", "copy", "alias", "context-menu",
];

pub(super) fn cursor_from_u8(cursor: u8) -> &'static str {
    CURSORS.get(usize::from(cursor)).copied().unwrap_or("auto")
}

/// Blink resolves each line to 1/64 zoomed device px (LayoutUnit at effective zoom = dpr)
/// before stacking lines. Fixed lengths round to the nearest unit; unitless factors truncate.
pub(super) fn resolve_line_height(lh: CssLineHeight, font_size: f64, dpr: f32) -> f32 {
    crate::line_height::resolve_css_line_height(lh, font_size, dpr)
}

pub(super) fn resolve_border_radius(l: Length, box_w_hint: f32, box_h_hint: f32) -> f32 {
    match l {
        Length::Px(v) => (v as f32).clamp(0.0, 9999.0),
        Length::Percent(p) => {
            let p = p as f32;
            if p >= 50.0 {
                9999.0
            } else if p > 0.0 {
                let basis = match (box_w_hint > 0.0, box_h_hint > 0.0) {
                    (true, true) => box_w_hint.min(box_h_hint),
                    (true, false) => box_w_hint,
                    (false, true) => box_h_hint,
                    (false, false) => 0.0,
                };
                if basis > 0.0 {
                    basis * (p / 100.0)
                } else {
                    p
                }
            } else {
                0.0
            }
        }
        Length::Calc { px, percent } => {
            if percent >= 50.0 {
                9999.0
            } else {
                let basis = if box_w_hint > 0.0 && box_h_hint > 0.0 {
                    box_w_hint.min(box_h_hint)
                } else {
                    box_w_hint.max(box_h_hint)
                };
                ((px as f32) + basis * (percent as f32 / 100.0)).max(0.0)
            }
        }
        Length::Math(id) => {
            let basis = if box_w_hint > 0.0 && box_h_hint > 0.0 {
                box_w_hint.min(box_h_hint)
            } else {
                box_w_hint.max(box_h_hint)
            };
            (id.eval(f64::from(basis)) as f32).clamp(0.0, 9999.0)
        }
        _ => 0.0,
    }
}

pub(super) fn count_grid_tracks(tracks: &[GridTrack]) -> u16 {
    let mut total: usize = 0;
    for t in tracks {
        match t {
            GridTrack::LineNames(_) => {}
            GridTrack::RepeatCount(n, inner) => {
                let count = (*n).max(0) as usize;
                let inner_n = count_grid_tracks(inner) as usize;
                total = total.saturating_add(count.saturating_mul(inner_n.max(1)));
            }
            _ => total = total.saturating_add(1),
        }
    }
    total.min(u16::MAX as usize) as u16
}

pub(super) fn extract_box_shadow_and_ring(
    shadows: &[bake_css::CssShadow],
) -> (ShadowSpec, Option<(f32, u32)>) {
    let mut shadow = ShadowSpec::default();
    let mut ring_border: Option<(f32, u32)> = None;
    for s in shadows {
        if s.color.a <= 0.0 {
            continue;
        }
        if s.blur == 0.0 && s.x == 0.0 && s.y == 0.0 && s.spread > 0.0 {
            if ring_border.is_none() {
                ring_border = Some((s.spread as f32, rgba_to_argb(s.color)));
            }
            continue;
        }
        if s.blur > 0.0 || s.x != 0.0 || s.y != 0.0 {
            shadow = ShadowSpec {
                color_argb: rgba_to_argb(s.color),
                offset_x: s.x as f32,
                offset_y: s.y as f32,
                radius: s.blur as f32,
                opacity: s.color.a as f32,
                elevation: 0.0,
            };
            break;
        }
    }
    (shadow, ring_border)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn color_round_trip_argb_rgba() {
        let argb = 0x80_12_34_56;
        assert_eq!(rgba_to_argb(argb_to_rgba(argb)), argb);
        assert_eq!(rgba_to_argb(Rgba { r: 1.0, g: 0.0, b: 0.5, a: 1.0 }), 0xFF_FF_00_80);
    }

    #[test]
    fn len_to_dim_handles_all_variants() {
        assert_eq!(len_to_dim(Length::Px(12.0), Dim::Auto), Dim::Point(12.0));
        assert_eq!(len_to_dim(Length::Percent(50.0), Dim::Auto), Dim::Percent(50.0));
        assert_eq!(len_to_dim(Length::Auto, Dim::Point(0.0)), Dim::Point(0.0));
        assert_eq!(len_to_dim(Length::Calc { px: 8.0, percent: 0.0 }, Dim::Auto), Dim::Point(8.0));
        assert_eq!(
            len_to_dim(Length::Calc { px: 0.0, percent: 25.0 }, Dim::Auto),
            Dim::Percent(25.0)
        );
        assert_eq!(
            len_to_dim(Length::Calc { px: 8.0, percent: 25.0 }, Dim::Auto),
            Dim::Calc(8.0, 25.0)
        );
    }

    #[test]
    fn transform_ops_and_percent_detection() {
        let ops = [
            TransformOp::Translate(Length::Percent(-50.0), Length::Px(10.0)),
            TransformOp::Scale(2.0, 3.0),
        ];
        assert!(css_transform_has_percent(&ops));
        assert!(!css_transform_has_percent(&[TransformOp::Translate(
            Length::Px(5.0),
            Length::Px(6.0)
        )]));

        let t = transform_from_css_ops(&ops, 100.0, 40.0);
        assert_eq!(t.tx, -50.0);
        assert_eq!(t.ty, 10.0);
        assert_eq!(t.a, 2.0);
        assert_eq!(t.d, 3.0);
    }

    #[test]
    fn parse_blur_supports_px_rem_em_and_rejects_negative() {
        assert_eq!(parse_blur_from_css_str("blur(8px)", 14.0, 16.0), 8.0);
        assert_eq!(parse_blur_from_css_str("saturate(1.2) blur(0.5rem)", 14.0, 16.0), 8.0);
        assert_eq!(parse_blur_from_css_str("BLUR(2em)", 10.0, 16.0), 20.0);
        assert_eq!(parse_blur_from_css_str("blur(-4px)", 14.0, 16.0), 0.0);
        assert_eq!(parse_blur_from_css_str("none", 14.0, 16.0), 0.0);
    }

    #[test]
    fn count_grid_tracks_expands_nested_repeats_and_ignores_line_names() {
        let tracks = [
            GridTrack::LineNames(vec!["a".into()]),
            GridTrack::RepeatCount(3, vec![GridTrack::Fr(1.0), GridTrack::Length(Length::Px(10.0))]),
            GridTrack::Auto,
        ];
        assert_eq!(count_grid_tracks(&tracks), 7);
    }

    #[test]
    fn resolve_border_radius_and_line_height() {
        assert_eq!(resolve_border_radius(Length::Percent(50.0), 100.0, 40.0), 9999.0);
        assert_eq!(resolve_border_radius(Length::Percent(25.0), 100.0, 40.0), 10.0);
        assert_eq!(resolve_border_radius(Length::Px(12.0), 0.0, 0.0), 12.0);

        assert_eq!(resolve_line_height(CssLineHeight::Normal, 16.0, 1.0), 0.0);
        assert_eq!(resolve_line_height(CssLineHeight::Px(20.0), 16.0, 1.0), 20.0);
        let fac = resolve_line_height(CssLineHeight::Factor(1.4), 12.0, 1.0);
        assert!((fac - 16.796875).abs() < 1e-5);
    }

    #[test]
    fn every_cursor_number_has_its_keyword() {
        for n in 0..=20 {
            assert_eq!(cursor_to_u8(cursor_from_u8(n)), if n < 15 { n } else { 0 });
        }
    }

    #[test]
    fn white_space_and_border_style_mappings() {
        assert_eq!(white_space_to_u8(CssWhiteSpace::Normal, CssTextWrap::Nowrap), 1);
        assert_eq!(white_space_to_u8(CssWhiteSpace::Pre, CssTextWrap::Wrap), 3);
        assert_eq!(white_space_to_u8(CssWhiteSpace::PreLine, CssTextWrap::Auto), 4);
        assert_eq!(border_style_to_u8("dashed"), 1);
        assert_eq!(border_style_to_u8("hidden"), 3);
    }

    #[test]
    fn justify_self_to_u8_preserves_distinct_css_align_semantics() {
        assert_eq!(justify_self_to_u8(CssAlign::Auto), 0);
        assert_eq!(justify_self_to_u8(CssAlign::Stretch), 1);
        assert_eq!(justify_self_to_u8(CssAlign::Start), 2);
        assert_eq!(justify_self_to_u8(CssAlign::FlexStart), 2);
        assert_eq!(justify_self_to_u8(CssAlign::End), 3);
        assert_eq!(justify_self_to_u8(CssAlign::FlexEnd), 3);
        assert_eq!(justify_self_to_u8(CssAlign::Center), 4);
        assert_eq!(justify_self_to_u8(CssAlign::Baseline), 5);
        assert_eq!(justify_self_to_u8(CssAlign::Normal), 6);
        assert_eq!(justify_self_to_u8(CssAlign::LastBaseline), 7);
        assert_eq!(justify_self_to_u8(CssAlign::SelfStart), 8);
        assert_eq!(justify_self_to_u8(CssAlign::SelfEnd), 9);
        assert_eq!(justify_self_to_u8(CssAlign::Left), 10);
        assert_eq!(justify_self_to_u8(CssAlign::Right), 11);
    }
}
