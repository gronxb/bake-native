//! Thin GPUI adapter for CSS `mask-image` compositing and frame-bounded GPU `RenderImage` caching.
//!
//! All pure mask tiling, bilinear sampling, `background-image` compositing, per-side borders, and
//! `BoxEffectSpec` (`box-shadow`, `outline`, `filter`, gradients, and captured `effect_children`)
//! pixel logic lives in `bake_core::paint_effects`.

use std::cell::RefCell;
use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::rc::Rc;
use std::sync::Arc;

use bake_core::paint_effects::{
    BoxEffectSpec, MAX_MASK_BITMAP_DIM, MaskedBgImageLayer, apply_mask_to_premul_rgba_with_offset,
    bg_gradient_fingerprint, compute_mask_tile_layout, effects_outsets_for_spec,
    mask_alpha_from_premul_rgba, mask_alpha_from_straight_rgba, mask_gradient_fingerprint,
    mask_layout_spec, raster_bgra_to_alpha_mask, raster_mask_gradient_straight_rgba,
    raster_masked_box_effects_premul_rgba, tile_alpha_mask,
};
use bake_core::style::AppliedBgImageSpec;
use bake_css::CssMaskStyle;
use gpui::{App, Bounds, Corners, Pixels, Point, RenderImage, Window, point, px, size};
use smallvec::smallvec;

use crate::backdrop::{BackdropCanvas, composite_record_text};
use crate::element::{paint_with_opacity, subpixel_rounded};
use crate::fonts::AppFontRegistry;
use crate::images::{DecodedMedia, SvgImageCache, straight_bgra};
use crate::scene::{PaintContent, PaintRecord};

const MAX_MASK_CACHE_ENTRIES: usize = 256;

struct MaskImageEntry {
    image: Arc<RenderImage>,
    used: bool,
}

/// Bounded per-window cache for rasterized alpha masks and final masked GPUI `RenderImage`s.
/// Unused GPU atlas textures are explicitly dropped via `window.drop_image(...)` each frame.
#[derive(Default)]
pub(crate) struct MaskCache {
    alpha_masks: HashMap<u64, Arc<Vec<u8>>>,
    composited: HashMap<u64, MaskImageEntry>,
}

impl MaskCache {
    pub(crate) fn begin_frame(&mut self, window: &mut Window) {
        self.composited.retain(|_, entry| {
            if std::mem::take(&mut entry.used) {
                return true;
            }
            let _ = window.drop_image(entry.image.clone());
            false
        });
    }

    pub(crate) fn get_or_insert_alpha(
        &mut self,
        key: u64,
        build: impl FnOnce() -> Option<Vec<u8>>,
    ) -> Option<Arc<Vec<u8>>> {
        if let Some(hit) = self.alpha_masks.get(&key) {
            return Some(hit.clone());
        }
        let data = Arc::new(build()?);
        if self.alpha_masks.len() >= MAX_MASK_CACHE_ENTRIES {
            self.alpha_masks.clear();
        }
        self.alpha_masks.insert(key, data.clone());
        Some(data)
    }

    pub(crate) fn get_cached_image(&mut self, key: u64) -> Option<Arc<RenderImage>> {
        let hit = self.composited.get_mut(&key)?;
        hit.used = true;
        Some(hit.image.clone())
    }

    pub(crate) fn insert_image(
        &mut self,
        key: u64,
        img: Arc<RenderImage>,
        window: &mut Window,
    ) -> Arc<RenderImage> {
        if self.composited.len() >= MAX_MASK_CACHE_ENTRIES {
            for (_, evicted) in self.composited.drain() {
                let _ = window.drop_image(evicted.image);
            }
        }
        self.composited.insert(
            key,
            MaskImageEntry {
                image: img.clone(),
                used: true,
            },
        );
        img
    }

    pub(crate) fn get_or_insert_image(
        &mut self,
        key: u64,
        window: &mut Window,
        build: impl FnOnce() -> Option<Arc<RenderImage>>,
    ) -> Option<Arc<RenderImage>> {
        if let Some(hit) = self.get_cached_image(key) {
            return Some(hit);
        }
        let img = build()?;
        Some(self.insert_image(key, img, window))
    }
}

fn hash_mask_alpha_key(
    pw: u32,
    ph: u32,
    scale: f32,
    mask: &CssMaskStyle,
    layout: &AppliedBgImageSpec,
) -> u64 {
    let mut h = DefaultHasher::new();
    pw.hash(&mut h);
    ph.hash(&mut h);
    scale.to_bits().hash(&mut h);
    mask.image.hash(&mut h);
    mask_gradient_fingerprint(mask).hash(&mut h);
    mask.mode.hash(&mut h);
    layout.size_mode.hash(&mut h);
    layout.repeat_mode.hash(&mut h);
    layout.width_auto.hash(&mut h);
    layout.height_auto.hash(&mut h);
    layout.width_pct.to_bits().hash(&mut h);
    layout.width_px.to_bits().hash(&mut h);
    layout.height_pct.to_bits().hash(&mut h);
    layout.height_px.to_bits().hash(&mut h);
    layout.pos_x_pct.to_bits().hash(&mut h);
    layout.pos_x_px.to_bits().hash(&mut h);
    layout.pos_y_pct.to_bits().hash(&mut h);
    layout.pos_y_px.to_bits().hash(&mut h);
    h.finish()
}

fn hash_composited_key(
    alpha_key: u64,
    spec: &BoxEffectSpec,
    sub_x_q: u8,
    sub_y_q: u8,
    per_side_borders: Option<([f32; 4], [u32; 4])>,
    bg_image_url: Option<&str>,
) -> u64 {
    let mut h = DefaultHasher::new();
    alpha_key.hash(&mut h);
    sub_x_q.hash(&mut h);
    sub_y_q.hash(&mut h);
    spec.bg_argb.hash(&mut h);
    spec.text_color_argb.hash(&mut h);
    spec.background_clip.hash(&mut h);
    bg_gradient_fingerprint(&spec.css_background).hash(&mut h);
    bg_image_url.hash(&mut h);
    for r in spec.radii {
        r.to_bits().hash(&mut h);
    }
    for w in spec.border_widths {
        w.to_bits().hash(&mut h);
    }
    spec.border_color.hash(&mut h);
    if let Some((bw, bc)) = per_side_borders {
        for w in bw {
            w.to_bits().hash(&mut h);
        }
        bc.hash(&mut h);
    }
    spec.clip_children.hash(&mut h);
    format!("{:?}", &*spec.css_effects).hash(&mut h);
    spec.children.len().hash(&mut h);
    for c in &spec.children {
        c.x.to_bits().hash(&mut h);
        c.y.to_bits().hash(&mut h);
        c.w.to_bits().hash(&mut h);
        c.h.to_bits().hash(&mut h);
        c.bg_argb.hash(&mut h);
        c.border_color.hash(&mut h);
        for r in c.radii {
            r.to_bits().hash(&mut h);
        }
        for w in c.border_widths {
            w.to_bits().hash(&mut h);
        }
    }
    h.finish()
}

/// Builds the `(pw * ph)` alpha mask for a CSS gradient or decoded GPUI media (`Svg` / `Raster`).
pub(crate) fn build_alpha_mask(
    box_w: f32,
    box_h: f32,
    pw: u32,
    ph: u32,
    scale: f32,
    mask: &CssMaskStyle,
    layout_spec: &AppliedBgImageSpec,
    media: Option<&DecodedMedia>,
) -> Option<Vec<u8>> {
    let use_lum = mask.mode.uses_luminance();
    if mask.has_gradient() {
        let layout = compute_mask_tile_layout(box_w, box_h, box_w, box_h, layout_spec)?;
        let tile_pw = ((layout.draw_w * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
        let tile_ph = ((layout.draw_h * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
        let grad_rgba = raster_mask_gradient_straight_rgba(mask, tile_pw, tile_ph, scale);
        let tile_alpha: Vec<u8> = grad_rgba
            .chunks_exact(4)
            .map(|p| mask_alpha_from_straight_rgba(p[0], p[1], p[2], p[3], use_lum))
            .collect();
        return Some(tile_alpha_mask(pw, ph, scale, &layout, tile_pw, tile_ph, &tile_alpha));
    }

    match media? {
        DecodedMedia::Svg { xml, natural_w, natural_h } => {
            let layout = compute_mask_tile_layout(box_w, box_h, *natural_w, *natural_h, layout_spec)?;
            let tile_pw = ((layout.draw_w * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
            let tile_ph = ((layout.draw_h * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
            let elem = bake_svg::SvgElement::parse(xml)?;
            let raster = bake_svg::rasterize(
                &elem,
                bake_svg::Size::new(f64::from(layout.draw_w), f64::from(layout.draw_h)),
                tile_pw,
                tile_ph,
                bake_svg::Transform::scale(f64::from(scale), f64::from(scale)),
                bake_svg::SvgRgba::BLACK,
            )?;
            let tile_alpha: Vec<u8> = raster
                .data
                .chunks_exact(4)
                .map(|p| mask_alpha_from_premul_rgba(p[0], p[1], p[2], p[3], use_lum))
                .collect();
            Some(tile_alpha_mask(pw, ph, scale, &layout, raster.width, raster.height, &tile_alpha))
        }
        DecodedMedia::Raster { bgra_pixels, width, height, .. } => {
            let layout = compute_mask_tile_layout(
                box_w,
                box_h,
                (*width).max(1) as f32,
                (*height).max(1) as f32,
                layout_spec,
            )?;
            Some(raster_bgra_to_alpha_mask(
                pw, ph, scale, &layout, *width, *height, bgra_pixels, use_lum,
            ))
        }
    }
}

/// Rasterizes a decoded `background-image` (`Raster` or `Svg`) into straight BGRA8 for masked compositing.
fn resolve_bg_image_bgra(
    media: &DecodedMedia,
    box_w: f32,
    box_h: f32,
    scale: f32,
    bg_spec: &AppliedBgImageSpec,
) -> Option<(u32, u32, f32, f32, Vec<u8>)> {
    match media {
        DecodedMedia::Raster { bgra_pixels, width, height, .. } => Some((
            *width,
            *height,
            (*width).max(1) as f32,
            (*height).max(1) as f32,
            bgra_pixels.as_ref().clone(),
        )),
        DecodedMedia::Svg { xml, natural_w, natural_h } => {
            let layout = compute_mask_tile_layout(box_w, box_h, *natural_w, *natural_h, bg_spec)?;
            let tw = ((layout.draw_w * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
            let th = ((layout.draw_h * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
            let elem = bake_svg::SvgElement::parse(xml)?;
            let raster = bake_svg::rasterize(
                &elem,
                bake_svg::Size::new(f64::from(layout.draw_w), f64::from(layout.draw_h)),
                tw,
                th,
                bake_svg::Transform::scale(f64::from(scale), f64::from(scale)),
                bake_svg::SvgRgba::BLACK,
            )?;
            Some((raster.width, raster.height, *natural_w, *natural_h, straight_bgra(raster.data)))
        }
    }
}

/// Paints a box whose CSS `mask-image` is active via `bake_core::paint_effects`, preserving
/// `box-shadow`, `outline`, `filter`, uniform/per-side borders, gradients, `background-image`,
/// and captured `effect_children`.
pub(crate) fn paint_masked_box_surface(
    rec: &PaintRecord,
    content_bounds: Bounds<Pixels>,
    bounds: Bounds<Pixels>,
    clamped_r: [f32; 4],
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let fx_src = if rec.subpixel_transform { content_bounds } else { bounds };
    let bw: f32 = fx_src.size.width.into();
    let bh: f32 = fx_src.size.height.into();
    if !(bw > 0.5 && bh > 0.5) {
        return;
    }
    let scale = window.scale_factor().max(1.0);
    let pw = ((bw * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
    let ph = ((bh * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
    let mask = &rec.css_background.mask;
    let layout_spec = mask_layout_spec(mask);

    let media = if mask.has_gradient() {
        None
    } else {
        let Some(url) = mask.url() else { return };
        match svg_cache
            .borrow_mut()
            .media_for_paint(&url, || window.request_animation_frame())
        {
            Some(decoded) => Some(decoded),
            None => return,
        }
    };

    let bg_media = rec.bg_image.as_ref().and_then(|bg| {
        svg_cache
            .borrow_mut()
            .media_for_paint(&bg.url, || window.request_animation_frame())
            .map(|m| (bg, m))
    });

    let alpha_key = hash_mask_alpha_key(pw, ph, scale, mask, &layout_spec);
    let alpha_mask = {
        let mut cache = svg_cache.borrow_mut();
        cache.masks.get_or_insert_alpha(alpha_key, || {
            build_alpha_mask(bw, bh, pw, ph, scale, mask, &layout_spec, media.as_ref())
        })
    };
    let Some(alpha_mask) = alpha_mask else { return };

    let real_border = rec.has_visible_border() && !rec.border_is_ring;
    let uniform_border = rec.uniform_border_color();
    let per_side_borders = if real_border && uniform_border.is_none() {
        Some((rec.border_widths, rec.border_colors))
    } else {
        None
    };
    let spec = BoxEffectSpec {
        w: bw,
        h: bh,
        radii: clamped_r,
        border_widths: if real_border && uniform_border.is_some() {
            rec.border_widths
        } else {
            [0.0; 4]
        },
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
    let [ot, or, ob, ol] = effects_outsets_for_spec(&spec, scale);
    let raw_fx_bounds = Bounds {
        origin: point(fx_src.origin.x - px(ol), fx_src.origin.y - px(ot)),
        size: size(px(bw + ol + or), px(bh + ot + ob)),
    };
    let (fx_bounds, fx_sx, fx_sy) = if rec.subpixel_transform {
        subpixel_rounded(raw_fx_bounds, scale)
    } else {
        (raw_fx_bounds, 0, 0)
    };
    let comp_key = hash_composited_key(
        alpha_key,
        &spec,
        fx_sx,
        fx_sy,
        per_side_borders,
        bg_media.as_ref().map(|(bg, _)| bg.url.as_str()),
    );
    let image = {
        let mut cache = svg_cache.borrow_mut();
        cache.masks.get_or_insert_image(comp_key, window, || {
            let resolved_bg = bg_media
                .as_ref()
                .and_then(|(bg, m)| resolve_bg_image_bgra(m, bw, bh, scale, &bg.spec).map(|r| (&bg.spec, r)));
            let bg_layer = resolved_bg.as_ref().map(|(bg_spec, (w, h, nw, nh, pix))| {
                MaskedBgImageLayer {
                    spec: bg_spec,
                    src_w: *w,
                    src_h: *h,
                    natural_w: *nw,
                    natural_h: *nh,
                    straight_bgra: pix,
                }
            });
            let bmp = raster_masked_box_effects_premul_rgba(
                &spec,
                scale,
                fx_sx,
                fx_sy,
                per_side_borders,
                bg_layer.as_ref(),
                pw,
                ph,
                &alpha_mask,
            )?;
            let bgra = straight_bgra(bmp.premul_rgba);
            let pixels = image::RgbaImage::from_raw(bmp.width, bmp.height, bgra)?;
            Some(Arc::new(RenderImage::new(smallvec![image::Frame::new(pixels)])))
        })
    };
    if let Some(img) = image {
        paint_with_opacity(rec.opacity, fx_bounds, window, cx, |window, _cx| {
            let _ = window.paint_image(fx_bounds, Corners::all(px(0.0)), img, 0, false);
        });
    }
}

fn hash_masked_text_key(
    alpha_key: u64,
    rec: &PaintRecord,
    default_font: Option<&str>,
    single_face_font: bool,
    ellipsis_cmap_glyph: Option<u32>,
) -> u64 {
    let mut h = DefaultHasher::new();
    0x5445_5854_4D41_534Bu64.hash(&mut h);
    alpha_key.hash(&mut h);
    rec.opacity.to_bits().hash(&mut h);
    rec.bg_argb.hash(&mut h);
    rec.opacity_group_has_ancestor_bg.hash(&mut h);
    if let Some(g) = rec.opacity_group {
        g.backdrop_argb.hash(&mut h);
        g.group_opacity.to_bits().hash(&mut h);
        g.inner_opacity.to_bits().hash(&mut h);
    }
    default_font.hash(&mut h);
    single_face_font.hash(&mut h);
    ellipsis_cmap_glyph.hash(&mut h);
    if let PaintContent::Text {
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
        text_decoration,
        font_variant_numeric,
        letter_spacing,
        insets,
        ..
    } = &rec.content
    {
        text.hash(&mut h);
        color_argb.hash(&mut h);
        font_size.to_bits().hash(&mut h);
        font_family.as_slice().hash(&mut h);
        font_weight.hash(&mut h);
        font_synthesis_weight.hash(&mut h);
        font_synthesis_style.hash(&mut h);
        (*smoothing as u8).hash(&mut h);
        italic.hash(&mut h);
        line_height.to_bits().hash(&mut h);
        text_align.hash(&mut h);
        max_lines.hash(&mut h);
        ellipsis.hash(&mut h);
        preserve_spaces.hash(&mut h);
        nowrap.hash(&mut h);
        word_break.hash(&mut h);
        rtl.hash(&mut h);
        text_decoration.hash(&mut h);
        font_variant_numeric.hash(&mut h);
        letter_spacing.to_bits().hash(&mut h);
        for v in insets {
            v.to_bits().hash(&mut h);
        }
    }
    h.finish()
}

/// Paints text content of a `PaintContent::Text` node (such as a text-bearing `<span>`) modulated
/// by its active CSS `mask-image` alpha mask so glyphs outside the mask are clipped cleanly.
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_masked_text_content(
    rec: &PaintRecord,
    origin: Point<Pixels>,
    content_bounds: Bounds<Pixels>,
    box_bounds: Bounds<Pixels>,
    default_font: Option<&str>,
    single_face_font: bool,
    ellipsis_cmap_glyph: Option<u32>,
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
) {
    let fx_src = if rec.subpixel_transform { content_bounds } else { box_bounds };
    let bw: f32 = fx_src.size.width.into();
    let bh: f32 = fx_src.size.height.into();
    if !(bw > 0.5 && bh > 0.5) {
        return;
    }
    let scale = window.scale_factor().max(1.0);
    let pw = ((bw * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
    let ph = ((bh * scale).round().max(1.0) as u32).min(MAX_MASK_BITMAP_DIM);
    let mask = &rec.css_background.mask;
    let layout_spec = mask_layout_spec(mask);

    let media = if mask.has_gradient() {
        None
    } else {
        let Some(url) = mask.url() else { return };
        match svg_cache
            .borrow_mut()
            .media_for_paint(&url, || window.request_animation_frame())
        {
            Some(decoded) => Some(decoded),
            None => return,
        }
    };

    let alpha_key = hash_mask_alpha_key(pw, ph, scale, mask, &layout_spec);
    let alpha_mask = {
        let mut cache = svg_cache.borrow_mut();
        cache.masks.get_or_insert_alpha(alpha_key, || {
            build_alpha_mask(bw, bh, pw, ph, scale, mask, &layout_spec, media.as_ref())
        })
    };
    let Some(alpha_mask) = alpha_mask else { return };

    let text_key = hash_masked_text_key(
        alpha_key,
        rec,
        default_font,
        single_face_font,
        ellipsis_cmap_glyph,
    );
    let cached = svg_cache.borrow_mut().masks.get_cached_image(text_key);
    let image = if let Some(hit) = cached {
        Some(hit)
    } else {
        let x0 = (rec.bounds.x * scale).round() as i32;
        let y0 = (rec.bounds.y * scale).round() as i32;
        let mut canvas = BackdropCanvas::new(x0, y0, pw, ph, 0);
        let scissor = canvas.full_scissor();
        composite_record_text(
            &mut canvas,
            rec,
            origin,
            scale,
            scissor,
            default_font,
            single_face_font,
            ellipsis_cmap_glyph,
            app_fonts,
            svg_cache,
            window,
        );
        apply_mask_to_premul_rgba_with_offset(&mut canvas.rgba, pw, ph, 0, 0, pw, ph, &alpha_mask);
        let bgra = straight_bgra(canvas.rgba);
        image::RgbaImage::from_raw(pw, ph, bgra).map(|pixels| {
            let img = Arc::new(RenderImage::new(smallvec![image::Frame::new(pixels)]));
            svg_cache.borrow_mut().masks.insert_image(text_key, img, window)
        })
    };
    if let Some(img) = image {
        let _ = window.paint_image(fx_src, Corners::all(px(0.0)), img, 0, false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::paint_effects::{EffectChildBox, apply_mask_to_straight_bgra};
    use bake_css::{
        BackgroundStyle, CssBackgroundRepeat, CssBackgroundSize, CssImagePosition, CssMaskMode,
        EffectsStyle, Rare,
    };

    #[test]
    fn svg_mask_tints_center_leaves_corners_transparent_and_retints() {
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="black"/></svg>"#;
        let media = DecodedMedia::Svg { xml: svg.to_owned(), natural_w: 24.0, natural_h: 24.0 };
        let mask = CssMaskStyle {
            image: Some(r#"url("data:image/svg+xml,<svg/>")"#.into()),
            size: CssBackgroundSize::Contain,
            position: CssImagePosition::CENTER,
            repeat: CssBackgroundRepeat { x: false, y: false },
            mode: CssMaskMode::Alpha,
            ..Default::default()
        };
        let layout = mask_layout_spec(&mask);
        let alpha = build_alpha_mask(48.0, 48.0, 48, 48, 1.0, &mask, &layout, Some(&media)).unwrap();

        let make_spec = |bg_argb: u32| BoxEffectSpec {
            w: 48.0,
            h: 48.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb,
            text_color_argb: 0xFF000000,
            background_clip: 0,
            css_background: Rare::<BackgroundStyle>::new(),
            css_effects: Rare::<EffectsStyle>::new(),
            children: vec![],
            clip_children: false,
            ua_focus_ring: false,
        };
        let blue = straight_bgra(
            raster_masked_box_effects_premul_rgba(&make_spec(0xFF2563EB), 1.0, 0, 0, None, None, 48, 48, &alpha)
                .unwrap()
                .premul_rgba,
        );
        let center = (24 * 48 + 24) * 4;
        assert_eq!(&blue[center..center + 4], &[0xEB, 0x63, 0x25, 0xFF]);
        assert_eq!(blue[3], 0);

        let rose = straight_bgra(
            raster_masked_box_effects_premul_rgba(&make_spec(0xFFE11D48), 1.0, 0, 0, None, None, 48, 48, &alpha)
                .unwrap()
                .premul_rgba,
        );
        assert_eq!(&rose[center..center + 4], &[0x48, 0x1D, 0xE1, 0xFF]);
        assert_eq!(rose[3], 0);
    }

    #[test]
    fn svg_mask_luminance_and_child_box_clipping() {
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="0" y="0" width="12" height="24" fill="black"/><rect x="12" y="0" width="12" height="24" fill="white"/></svg>"#;
        let media = DecodedMedia::Svg { xml: svg.to_owned(), natural_w: 24.0, natural_h: 24.0 };
        let mask = CssMaskStyle {
            image: Some(r#"url("data:image/svg+xml,<svg/>")"#.into()),
            size: CssBackgroundSize::Contain,
            position: CssImagePosition::CENTER,
            repeat: CssBackgroundRepeat { x: false, y: false },
            mode: CssMaskMode::Luminance,
            ..Default::default()
        };
        let alpha = build_alpha_mask(24.0, 24.0, 24, 24, 1.0, &mask, &mask_layout_spec(&mask), Some(&media)).unwrap();
        let spec = BoxEffectSpec {
            w: 24.0,
            h: 24.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0xFF2563EB,
            text_color_argb: 0xFF000000,
            background_clip: 0,
            css_background: Rare::<BackgroundStyle>::new(),
            css_effects: Rare::<EffectsStyle>::new(),
            children: vec![EffectChildBox {
                x: 0.0,
                y: 0.0,
                w: 24.0,
                h: 24.0,
                radii: [0.0; 4],
                bg_argb: 0xFF22C55E,
                border_widths: [0.0; 4],
                border_color: 0,
                css_background: Rare::<BackgroundStyle>::new(),
                svg_rgba: None,
            }],
            clip_children: false,
            ua_focus_ring: false,
        };
        let bmp = raster_masked_box_effects_premul_rgba(&spec, 1.0, 0, 0, None, None, 24, 24, &alpha).unwrap();
        // Left half (black luminance = 0) clips child to transparent; right half (white luminance = 255) preserves green child.
        assert_eq!(bmp.premul_rgba[(12 * 24 + 4) * 4 + 3], 0);
        assert_eq!(bmp.premul_rgba[(12 * 24 + 18) * 4 + 3], 255);
        assert!(bmp.premul_rgba[(12 * 24 + 18) * 4 + 1] > 180);
        let mut px = [0xEB, 0x63, 0x25, 0xFF];
        apply_mask_to_straight_bgra(&mut px, &[0]);
        assert_eq!(px, [0, 0, 0, 0]);
    }

    #[test]
    fn span_scene_record_carries_active_mask_and_clips_text_canvas() {
        use bake_core::doc::{Doc, HostCallbacks};
        use bake_core::tags::{Tag, VIEW_KIND_TEXT};
        use crate::scene::build_scene_frame;

        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            let span = doc.create_node(Tag::Span);
            doc.set_attr(
                span,
                "style",
                Some(
                    "display: inline-block; width: 48px; height: 48px; background-color: #2563eb; color: #ffffff; mask-image: url(\"data:image/svg+xml,%3Csvg/%3E\"); mask-size: contain; mask-position: center; mask-repeat: no-repeat;",
                ),
            );
            doc.set_text(span, "HI");
            doc.insert_node(doc.root, span, std::ptr::null_mut());
            doc.commit(200.0, 200.0);

            assert_eq!((*span).effective_view_kind(), VIEW_KIND_TEXT);
            let scene = build_scene_frame(&doc, &HashMap::new(), &HashMap::new());
            let rec = scene
                .records
                .iter()
                .find(|r| r.tag == Tag::Span)
                .expect("span paint record");
            assert!(rec.css_background.mask.is_active());
            assert!(matches!(&rec.content, PaintContent::Text { text, .. } if text == "HI"));

            // Masking a premultiplied text canvas clears pixels outside the circle mask while keeping center ink.
            let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="black"/></svg>"#;
            let media = DecodedMedia::Svg { xml: svg.to_owned(), natural_w: 24.0, natural_h: 24.0 };
            let alpha = build_alpha_mask(
                48.0,
                48.0,
                48,
                48,
                1.0,
                &rec.css_background.mask,
                &mask_layout_spec(&rec.css_background.mask),
                Some(&media),
            )
            .unwrap();
            let mut text_canvas = BackdropCanvas::new(0, 0, 48, 48, 0xFFFF_FFFF);
            apply_mask_to_premul_rgba_with_offset(&mut text_canvas.rgba, 48, 48, 0, 0, 48, 48, &alpha);
            assert_eq!(text_canvas.rgba[3], 0);
            assert_eq!(text_canvas.rgba[(24 * 48 + 24) * 4 + 3], 255);
        }
    }
}
