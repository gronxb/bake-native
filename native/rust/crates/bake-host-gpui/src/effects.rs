//! Thin GPUI adapter over `bake_core::paint_effects`, converting premultiplied RGBA8 into
//! straight-BGRA8 `image::RgbaImage` for GPUI's texture upload pipeline.

use bake_css::CssShadow;
pub(crate) use bake_core::paint_effects::{
    BoxEffectSpec, EffectChildBox, effects_outsets, has_box_effects,
};

pub(crate) fn raster_box_effects_subpixel(
    spec: &BoxEffectSpec,
    scale: f32,
    sub_x_q: u8,
    sub_y_q: u8,
) -> Option<image::RgbaImage> {
    let bmp = bake_core::paint_effects::raster_box_effects_premul_rgba_subpixel(
        spec, scale, sub_x_q, sub_y_q,
    )?;
    image::RgbaImage::from_raw(
        bmp.width,
        bmp.height,
        crate::images::straight_bgra(bmp.premul_rgba),
    )
}

pub(crate) fn raster_text_shadows(
    glyph_alpha: &[u8],
    gw: u32,
    gh: u32,
    shadows: &[CssShadow],
    scale: f32,
) -> Option<(image::RgbaImage, i32, i32)> {
    let (bmp, ox, oy) = bake_core::paint_effects::raster_text_shadows_premul_rgba(
        glyph_alpha,
        gw,
        gh,
        shadows,
        scale,
    )?;
    let img = image::RgbaImage::from_raw(
        bmp.width,
        bmp.height,
        crate::images::straight_bgra(bmp.premul_rgba),
    )?;
    Some((img, ox, oy))
}
