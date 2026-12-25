//! Shared Blink/Skia-parity CSS paint effects and gradient rasterizer (`bake-core`):
//! outer, multiple, and inset `box-shadow`, CSS `outline` (`solid` / `dashed` / `dotted` /
//! rounded / `outline-offset`), `radial-gradient`, `conic-gradient`, `linear-gradient`,
//! `text-shadow`, and CSS `filter` (`blur`, `brightness`, `contrast`, `grayscale`, `opacity`,
//! `saturate`, `drop-shadow`).
//!
//! Pure rasterization built on `bake_svg::BoxCanvas` (Skia analytic AA + Skia Gaussian mask
//! blur), outputting premultiplied RGBA8 so every native host (GPUI desktop, Android, etc.)
//! shares one identical implementation.

pub mod border_sides;
mod box_pipeline;
pub mod display;
mod filters;
#[cfg(test)]
mod focus_ring_chromium;
#[cfg(test)]
mod focus_ring_tests;
mod geometry;
mod gradient;
#[cfg(test)]
mod gradient_tests;
mod mask;
mod mask_composite;
mod outline;
pub mod radii;
pub mod replay;
pub mod sided_box;

pub use box_pipeline::{
    raster_box_effects_premul_rgba, raster_box_effects_premul_rgba_subpixel,
    raster_text_shadows_premul_rgba,
};
pub use filters::{apply_color_filter, blur_premul_rgba, blur_premul_rgba_mirror};
pub use geometry::{
    effects_outsets, effects_outsets_for_spec, has_box_effects, has_custom_gradient_layout,
    needs_effects_or_complex_gradient, needs_gradient_image,
};
pub use gradient::{
    GradientTileLayout, compute_gradient_tile_layout, raster_gradient_layer_straight_rgba,
    raster_gradient_straight_rgba,
};
pub use mask::{
    MAX_MASK_BITMAP_DIM, MaskSpec, MaskTileLayout, bg_gradient_fingerprint,
    compute_mask_tile_layout, extract_mask_spec, mask_alpha_from_straight_rgba,
    mask_gradient_fingerprint, mask_layout_spec, raster_mask_gradient_straight_rgba,
};
pub use mask_composite::{
    MaskedBgImageLayer, apply_mask_to_premul_rgba_with_offset, apply_mask_to_straight_bgra,
    composite_bg_image_into_premul_rgba, mask_alpha_from_premul_rgba, raster_bgra_to_alpha_mask,
    raster_masked_box_effects_premul_rgba, tile_alpha_mask,
};

use bake_css::{BackgroundStyle, EffectsStyle, Rare};

/// Premultiplied RGBA8 bitmap produced by the shared CSS effects rasterizer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RasterizedBitmap {
    pub width: u32,
    pub height: u32,
    pub premul_rgba: Vec<u8>,
}

/// Simple child box captured into a filtered parent's offscreen layer (e.g. `.p-blur > .p-dot`,
/// `.p-drop > .p-dot`).
#[derive(Clone, Debug, PartialEq)]
pub struct EffectChildBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub radii: [f32; 4],
    pub bg_argb: u32,
    pub border_widths: [f32; 4],
    pub border_color: u32,
    pub css_background: Rare<BackgroundStyle>,
    /// Optional pre-rasterized premultiplied RGBA8 bitmap for an `<svg>` child inside a filtered
    /// container (`width_px, height_px, premul_rgba`), blitted before the CSS filter chain runs.
    pub svg_rgba: Option<(u32, u32, Vec<u8>)>,
}

/// Complete specification of a box rendered via the offscreen CSS effects pipeline.
#[derive(Clone, PartialEq)]
pub struct BoxEffectSpec {
    pub w: f32,
    pub h: f32,
    pub radii: [f32; 4],
    pub border_widths: [f32; 4],
    pub border_color: u32,
    pub bg_argb: u32,
    pub text_color_argb: u32,
    pub background_clip: u8,
    pub css_background: Rare<BackgroundStyle>,
    pub css_effects: Rare<EffectsStyle>,
    pub children: Vec<EffectChildBox>,
    pub clip_children: bool,
    /// When true, paints Chromium's two-stroke UA `:focus-visible` ring (`1px` outer white halo at
    /// `[+1..+2]` and `2px` `#005FCC` blue ring straddling `[-1..+1]`).
    pub ua_focus_ring: bool,
}
