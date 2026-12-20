//! Pure CSS `mask-image` specification extraction, border-box tile geometry, gradient
//! rasterization, and alpha/luminance mask value computation shared by all native hosts.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use bake_css::{
    BackgroundStyle, ComputedStyle as CssComputed, ConicGradient, CssBackgroundSize, CssMaskStyle,
    GradientDirection, GradientStop, Length, LinearGradient, RadialGradient, RadialShape,
    RadialSize,
};

/// Upper bound on any single offscreen mask bitmap dimension (px) across all native hosts to guard
/// against OOM from huge elements or extreme `mask-size` values.
pub const MAX_MASK_BITMAP_DIM: u32 = 4096;

fn hash_length(len: Length, h: &mut DefaultHasher) {
    match len {
        Length::Px(v) => {
            0u8.hash(h);
            v.to_bits().hash(h);
        }
        Length::Percent(v) => {
            1u8.hash(h);
            v.to_bits().hash(h);
        }
        Length::Auto => 2u8.hash(h),
        other => format!("{other:?}").hash(h),
    }
}

fn hash_stops(stops: &[GradientStop], h: &mut DefaultHasher) {
    stops.len().hash(h);
    for s in stops {
        s.color.r.to_bits().hash(h);
        s.color.g.to_bits().hash(h);
        s.color.b.to_bits().hash(h);
        s.color.a.to_bits().hash(h);
        match s.position {
            Some(pos) => {
                1u8.hash(h);
                hash_length(pos, h);
            }
            None => 0u8.hash(h),
        }
    }
}

fn hash_any_gradient(
    raw: Option<&str>,
    linear: Option<&LinearGradient>,
    radial: Option<&RadialGradient>,
    conic: Option<&ConicGradient>,
) -> u64 {
    let mut h = DefaultHasher::new();
    raw.hash(&mut h);
    if let Some(g) = linear {
        1u8.hash(&mut h);
        match g.direction {
            GradientDirection::Angle(a) => {
                0u8.hash(&mut h);
                a.to_bits().hash(&mut h);
            }
            GradientDirection::Corner { x, y } => {
                1u8.hash(&mut h);
                x.hash(&mut h);
                y.hash(&mut h);
            }
        }
        hash_stops(&g.stops, &mut h);
    }
    if let Some(g) = radial {
        2u8.hash(&mut h);
        matches!(g.shape, RadialShape::Circle).hash(&mut h);
        match g.size {
            RadialSize::ClosestSide => 0u8.hash(&mut h),
            RadialSize::FarthestSide => 1u8.hash(&mut h),
            RadialSize::ClosestCorner => 2u8.hash(&mut h),
            RadialSize::FarthestCorner => 3u8.hash(&mut h),
            RadialSize::Explicit(x, y) => {
                4u8.hash(&mut h);
                hash_length(x, &mut h);
                hash_length(y, &mut h);
            }
        }
        hash_length(g.center.0, &mut h);
        hash_length(g.center.1, &mut h);
        hash_stops(&g.stops, &mut h);
    }
    if let Some(g) = conic {
        3u8.hash(&mut h);
        g.from.to_bits().hash(&mut h);
        hash_length(g.center.0, &mut h);
        hash_length(g.center.1, &mut h);
        hash_stops(&g.stops, &mut h);
    }
    h.finish()
}

/// Content fingerprint of a mask's gradient including resolved stop colors (so `currentColor`
/// changes invalidate cached masks across GPUI, UIKit, and Android).
pub fn mask_gradient_fingerprint(mask: &CssMaskStyle) -> u64 {
    hash_any_gradient(
        mask.image.as_deref(),
        mask.gradient.as_ref(),
        mask.radial.as_ref(),
        mask.conic.as_ref(),
    )
}

/// Content fingerprint of a box's background gradient including resolved stop colors and
/// `background-size`, `background-position`, and `background-repeat`.
pub fn bg_gradient_fingerprint(bg: &BackgroundStyle) -> u64 {
    let mut h = DefaultHasher::new();
    hash_any_gradient(
        bg.background_image.as_deref(),
        bg.background_gradient.as_ref(),
        bg.background_radial.as_ref(),
        bg.background_conic.as_ref(),
    )
    .hash(&mut h);
    match bg.background_size {
        CssBackgroundSize::Cover => 0u8.hash(&mut h),
        CssBackgroundSize::Contain => 1u8.hash(&mut h),
        CssBackgroundSize::Explicit(w, ht) => {
            2u8.hash(&mut h);
            hash_length(w, &mut h);
            hash_length(ht, &mut h);
        }
    }
    hash_length(bg.background_position.x, &mut h);
    hash_length(bg.background_position.y, &mut h);
    bg.background_repeat.hash(&mut h);
    h.finish()
}

use crate::style::AppliedBgImageSpec;

use super::gradient::raster_any_gradient_straight_rgba;

/// Host-ready CSS mask specification extracted from `ComputedStyle::bg.mask`.
#[derive(Clone, Debug, PartialEq)]
pub struct MaskSpec {
    /// Resolved URL when `mask-image` is `url(...)`, or `None` for gradient masks.
    pub url: Option<String>,
    /// Mask sizing, positioning, and tiling spec (reusing `AppliedBgImageSpec`).
    pub layout: AppliedBgImageSpec,
    /// True when `mask-mode: luminance` is active; false for `alpha` / `match-source`.
    pub use_luminance: bool,
    /// True when `mask-image` is a CSS gradient (`linear` / `radial` / `conic`).
    pub has_gradient: bool,
}

/// Pure border-box tile placement computed from `mask-size`, `mask-position`, and `mask-repeat`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MaskTileLayout {
    pub draw_w: f32,
    pub draw_h: f32,
    pub origin_x: f32,
    pub origin_y: f32,
    pub col_start: i32,
    pub col_end: i32,
    pub row_start: i32,
    pub row_end: i32,
}

fn length_to_pct_px(l: Length, default_pct: f32) -> (f32, f32) {
    match l {
        Length::Px(px) => (0.0, px as f32),
        Length::Percent(p) => ((p as f32) * 0.01, 0.0),
        Length::Calc { px, percent } => ((percent as f32) * 0.01, px as f32),
        Length::Math(id) => (0.0, id.eval(0.0) as f32),
        Length::Auto | Length::None => (default_pct, 0.0),
    }
}

fn size_dim(l: Length) -> (u8, f32, f32) {
    match l {
        Length::Auto | Length::None => (1, 0.0, 0.0),
        Length::Px(px) => (0, 0.0, px as f32),
        Length::Percent(p) => (0, (p as f32) * 0.01, 0.0),
        Length::Calc { px, percent } => (0, (percent as f32) * 0.01, px as f32),
        Length::Math(id) => (0, 0.0, id.eval(0.0) as f32),
    }
}

/// Extracts `AppliedBgImageSpec` layout fields from a [`CssMaskStyle`].
pub fn mask_layout_spec(mask: &CssMaskStyle) -> AppliedBgImageSpec {
    let (size_mode, (width_auto, width_pct, width_px), (height_auto, height_pct, height_px)) =
        match mask.size {
            CssBackgroundSize::Cover => (1u8, (1, 0.0, 0.0), (1, 0.0, 0.0)),
            CssBackgroundSize::Contain => (2u8, (1, 0.0, 0.0), (1, 0.0, 0.0)),
            CssBackgroundSize::Explicit(w, h) => (0u8, size_dim(w), size_dim(h)),
        };
    let (pos_x_pct, pos_x_px) = length_to_pct_px(mask.position.x, 0.0);
    let (pos_y_pct, pos_y_px) = length_to_pct_px(mask.position.y, 0.0);
    let repeat_mode = u8::from(mask.repeat.x) | (u8::from(mask.repeat.y) << 1);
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
    }
}

/// Extracts a host-ready [`MaskSpec`] from `css`, or `None` when no supported mask is active.
pub fn extract_mask_spec(css: &CssComputed) -> Option<MaskSpec> {
    let mask = &css.bg.mask;
    if !mask.is_active() {
        return None;
    }
    let has_gradient = mask.has_gradient();
    let url = if has_gradient { None } else { mask.url() };
    if url.is_none() && !has_gradient {
        return None;
    }
    Some(MaskSpec {
        url,
        layout: mask_layout_spec(mask),
        use_luminance: mask.mode.uses_luminance(),
        has_gradient,
    })
}

/// Computes tile size, origin, and tile index bounds inside border-box `(box_w, box_h)` for a mask
/// image with intrinsic dimensions `(nat_w, nat_h)` (for gradients, pass `(box_w, box_h)`).
pub fn compute_mask_tile_layout(
    box_w: f32,
    box_h: f32,
    nat_w: f32,
    nat_h: f32,
    spec: &AppliedBgImageSpec,
) -> Option<MaskTileLayout> {
    if !(box_w > 0.0
        && box_h > 0.0
        && nat_w > 0.0
        && nat_h > 0.0
        && box_w.is_finite()
        && box_h.is_finite()
        && nat_w.is_finite()
        && nat_h.is_finite())
    {
        return None;
    }
    let (draw_w, draw_h) = match spec.size_mode {
        1 => {
            let s = (box_w / nat_w).max(box_h / nat_h);
            (nat_w * s, nat_h * s)
        }
        2 => {
            let s = (box_w / nat_w).min(box_h / nat_h);
            (nat_w * s, nat_h * s)
        }
        _ => {
            let tw = if spec.width_auto == 0 {
                Some(box_w * spec.width_pct + spec.width_px)
            } else {
                None
            };
            let th = if spec.height_auto == 0 {
                Some(box_h * spec.height_pct + spec.height_px)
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
    if !(draw_w >= 0.5 && draw_h >= 0.5 && draw_w.is_finite() && draw_h.is_finite()) {
        return None;
    }

    let origin_x = (box_w - draw_w) * spec.pos_x_pct + spec.pos_x_px;
    let origin_y = (box_h - draw_h) * spec.pos_y_pct + spec.pos_y_px;
    if !(origin_x.is_finite() && origin_y.is_finite()) {
        return None;
    }
    let rep_x = (spec.repeat_mode & 1) != 0;
    let rep_y = (spec.repeat_mode & 2) != 0;

    let col_start = if rep_x { ((-origin_x) / draw_w).floor() as i32 } else { 0 };
    let col_end = if rep_x {
        (((box_w - 0.001 - origin_x) / draw_w).floor() as i32).min(col_start.saturating_add(256))
    } else {
        0
    };
    let row_start = if rep_y { ((-origin_y) / draw_h).floor() as i32 } else { 0 };
    let row_end = if rep_y {
        (((box_h - 0.001 - origin_y) / draw_h).floor() as i32).min(row_start.saturating_add(256))
    } else {
        0
    };

    Some(MaskTileLayout {
        draw_w,
        draw_h,
        origin_x,
        origin_y,
        col_start,
        col_end,
        row_start,
        row_end,
    })
}

/// Converts one straight RGBA8 mask texel into its effective 0..=255 mask alpha value.
#[inline]
pub fn mask_alpha_from_straight_rgba(r: u8, g: u8, b: u8, a: u8, use_luminance: bool) -> u8 {
    if !use_luminance || a == 0 {
        return a;
    }
    let lum = 0.2126 * f32::from(r) + 0.7152 * f32::from(g) + 0.0722 * f32::from(b);
    ((lum * f32::from(a)) / 255.0).round().clamp(0.0, 255.0) as u8
}

/// Rasterizes a gradient `mask-image` into straight RGBA8 (`width * height * 4`).
pub fn raster_mask_gradient_straight_rgba(
    mask: &CssMaskStyle,
    width: u32,
    height: u32,
    scale: f32,
) -> Vec<u8> {
    raster_any_gradient_straight_rgba(
        mask.gradient.as_ref(),
        mask.radial.as_ref(),
        mask.conic.as_ref(),
        width,
        height,
        scale,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;
    use bake_css::{CssBackgroundRepeat, CssImagePosition, CssMaskMode};

    #[test]
    fn compute_mask_tile_layout_handles_contain_cover_explicit_and_repeat() {
        let contain_center = AppliedBgImageSpec {
            size_mode: 2,
            repeat_mode: 0,
            width_auto: 1,
            height_auto: 1,
            width_pct: 0.0,
            width_px: 0.0,
            height_pct: 0.0,
            height_px: 0.0,
            pos_x_pct: 0.5,
            pos_x_px: 0.0,
            pos_y_pct: 0.5,
            pos_y_px: 0.0,
        };
        let layout = compute_mask_tile_layout(48.0, 48.0, 24.0, 12.0, &contain_center).unwrap();
        assert!((layout.draw_w - 48.0).abs() < 1e-4);
        assert!((layout.draw_h - 24.0).abs() < 1e-4);
        assert!((layout.origin_x - 0.0).abs() < 1e-4);
        assert!((layout.origin_y - 12.0).abs() < 1e-4);
        assert_eq!((layout.col_start, layout.col_end, layout.row_start, layout.row_end), (0, 0, 0, 0));

        let repeat_24 = AppliedBgImageSpec {
            size_mode: 0,
            repeat_mode: 3,
            width_auto: 0,
            height_auto: 0,
            width_pct: 0.0,
            width_px: 24.0,
            height_pct: 0.0,
            height_px: 24.0,
            pos_x_pct: 0.0,
            pos_x_px: 0.0,
            pos_y_pct: 0.0,
            pos_y_px: 0.0,
        };
        let tiled = compute_mask_tile_layout(48.0, 48.0, 12.0, 12.0, &repeat_24).unwrap();
        assert_eq!((tiled.col_start, tiled.col_end, tiled.row_start, tiled.row_end), (0, 1, 0, 1));
    }

    #[test]
    fn mask_alpha_supports_alpha_and_luminance_modes() {
        assert_eq!(mask_alpha_from_straight_rgba(0, 0, 0, 255, false), 255);
        assert_eq!(mask_alpha_from_straight_rgba(0, 0, 0, 0, false), 0);
        assert_eq!(mask_alpha_from_straight_rgba(0, 0, 0, 255, true), 0);
        assert_eq!(mask_alpha_from_straight_rgba(255, 255, 255, 255, true), 255);
        assert_eq!(mask_alpha_from_straight_rgba(255, 255, 255, 128, true), 128);
    }

    #[test]
    fn extract_mask_spec_reads_url_and_flags() {
        let mut style = CssComputed::default();
        assert!(extract_mask_spec(&style).is_none());

        style.bg.write().mask = CssMaskStyle {
            image: Some(r#"url("data:image/svg+xml,%3Csvg/%3E")"#.into()),
            size: CssBackgroundSize::Contain,
            position: CssImagePosition::CENTER,
            repeat: CssBackgroundRepeat { x: false, y: false },
            mode: CssMaskMode::Luminance,
            ..Default::default()
        };
        let spec = extract_mask_spec(&style).unwrap();
        assert_eq!(spec.url.as_deref(), Some("data:image/svg+xml,%3Csvg/%3E"));
        assert!(spec.use_luminance);
        assert!(!spec.has_gradient);
        assert_eq!(spec.layout.size_mode, 2);
        assert_eq!(spec.layout.repeat_mode, 0);
        assert!((spec.layout.pos_x_pct - 0.5).abs() < 1e-4);
    }

    #[test]
    fn compute_mask_tile_layout_guards_non_finite_and_extreme_offsets() {
        let rep = AppliedBgImageSpec {
            size_mode: 0,
            repeat_mode: 3,
            width_auto: 0,
            height_auto: 0,
            width_pct: 0.0,
            width_px: 1.0,
            height_pct: 0.0,
            height_px: 1.0,
            pos_x_pct: 0.0,
            pos_x_px: -1.0e12,
            pos_y_pct: 0.0,
            pos_y_px: -1.0e12,
        };
        assert!(compute_mask_tile_layout(f32::INFINITY, 48.0, 24.0, 24.0, &rep).is_none());
        assert!(compute_mask_tile_layout(48.0, f32::NAN, 24.0, 24.0, &rep).is_none());
        let extreme = compute_mask_tile_layout(48.0, 48.0, 24.0, 24.0, &rep).unwrap();
        assert!(extreme.col_end <= extreme.col_start.saturating_add(256));
    }

    #[test]
    fn mask_gradient_fingerprint_reflects_resolved_stop_colors() {
        use bake_css::{GradientDirection, GradientStop, LinearGradient, Rgba};
        let make = |r: f64| CssMaskStyle {
            image: Some("linear-gradient(currentColor, transparent)".into()),
            gradient: Some(LinearGradient {
                direction: GradientDirection::Angle(180.0),
                stops: vec![
                    GradientStop { color: Rgba { r, g: 0.0, b: 0.0, a: 1.0 }, position: None },
                    GradientStop { color: Rgba { r: 0.0, g: 0.0, b: 0.0, a: 0.0 }, position: None },
                ],
            }),
            ..Default::default()
        };
        assert_ne!(mask_gradient_fingerprint(&make(1.0)), mask_gradient_fingerprint(&make(0.2)));
    }

    #[test]
    fn span_display_modes_resolve_mask_spec_and_layout() {
        use crate::doc::Doc;
        use crate::tags::{Tag, VIEW_KIND_TEXT, VIEW_KIND_VIEW};

        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_stylesheet(
                "test",
                r#"
                .flex-row { display: flex; flex-direction: row; gap: 8px; }
                .icon-ib {
                  display: inline-block; width: 24px; height: 24px; background-color: #2563eb;
                  mask-image: url("data:image/svg+xml,%3Csvg/%3E"); mask-size: contain; mask-repeat: no-repeat; mask-position: center;
                }
                .icon-blk {
                  display: block; width: 24px; height: 24px; background-color: #2563eb;
                  mask-image: url("data:image/svg+xml,%3Csvg/%3E");
                }
                .icon-ifx {
                  display: inline-flex; width: 24px; height: 24px; background-color: #2563eb;
                  mask-image: url("data:image/svg+xml,%3Csvg/%3E");
                }
                .icon-inline-in-flex { display: inline;
                  width: 24px; height: 24px; background-color: #2563eb;
                  mask-image: url("data:image/svg+xml,%3Csvg/%3E");
                }
                "#,
            );
            let row = doc.create_node(Tag::View);
            doc.set_attr(row, "class", Some("flex-row"));
            let ib = doc.create_node(Tag::Text);
            doc.set_attr(ib, "class", Some("icon-ib"));
            let blk = doc.create_node(Tag::Text);
            doc.set_attr(blk, "class", Some("icon-blk"));
            let ifx = doc.create_node(Tag::Text);
            doc.set_attr(ifx, "class", Some("icon-ifx"));
            let inl = doc.create_node(Tag::Text);
            doc.set_attr(inl, "class", Some("icon-inline-in-flex"));
            let txt = doc.create_node(Tag::Text);
            doc.set_attr(txt, "class", Some("icon-ib"));
            doc.set_text(txt, "Hi");
            for &n in &[ib, blk, ifx, inl, txt] {
                doc.insert_node(row, n, std::ptr::null_mut());
            }
            doc.insert_node(doc.root, row, std::ptr::null_mut());
            doc.commit(300.0, 200.0);

            assert_eq!((*ib).effective_view_kind(), VIEW_KIND_TEXT);
            assert_eq!((*blk).effective_view_kind(), VIEW_KIND_TEXT);
            assert_eq!((*ifx).effective_view_kind(), VIEW_KIND_VIEW);
            assert_eq!((*inl).effective_view_kind(), VIEW_KIND_TEXT);
            assert_eq!((*txt).effective_view_kind(), VIEW_KIND_TEXT);

            for (label, n) in [
                ("inline-block", ib),
                ("block", blk),
                ("inline-flex", ifx),
                ("inline-in-flex", inl),
                ("text-span", txt),
            ] {
                let spec = (*n)
                    .css_computed
                    .as_deref()
                    .and_then(extract_mask_spec)
                    .unwrap_or_else(|| panic!("{label} should have an active MaskSpec"));
                assert_eq!(spec.url.as_deref(), Some("data:image/svg+xml,%3Csvg/%3E"), "{label}");
                let f = (*n).applied.frame.unwrap();
                assert!((f.w - 24.0).abs() < 0.5 && (f.h - 24.0).abs() < 0.5, "{label} frame={f:?}");
            }
        }
    }
}
