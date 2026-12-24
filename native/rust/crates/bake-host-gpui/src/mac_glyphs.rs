//! Keep GPUI's shaping and cache the CoreText coverage mask for the requested CSS smoothing.
use crate::pictures::Pictures;
use bake_css::CssFontSmoothing;
use core_graphics::{color_space::CGColorSpace, context::CGContext, geometry::CGPoint};
use core_text::{font::CTFont, font_descriptor::kCTFontOrientationHorizontal};
use font_kit::{
    family_name::FamilyName,
    handle::Handle,
    properties::{Properties, Style, Weight},
    source::SystemSource,
    sources::mem::MemSource,
};
use gpui::{
    Bounds, Corners, FontId, FontStyle, GlyphId, Hsla, Pixels, Point, RenderImage, Window, point,
    px, size,
};
use std::{collections::HashMap, path::Path, sync::Arc};

#[derive(Hash, Eq, PartialEq)]
struct Key {
    face: FontId,
    glyph: GlyphId,
    size: u32,
    quarter: u8,
    rgba: u32,
    smoothing: CssFontSmoothing,
}

struct Mask {
    image: Arc<RenderImage>,
    offset: (f32, f32),
    size: (f32, f32),
    used: bool,
}

#[derive(Default)]
pub(crate) struct GlyphCache {
    pictures: Pictures,
    bundled: Option<MemSource>,
    fonts: HashMap<FontId, Option<CTFont>>,
    masks: HashMap<Key, Option<Mask>>,
}

fn bundled_fonts(base: Option<&Path>) -> MemSource {
    let mut fonts = MemSource::empty();
    if let Some(files) = base.and_then(|p| p.join("fonts").read_dir().ok()) {
        for entry in files.flatten() {
            let path = entry.path();
            if matches!(
                path.extension().and_then(|s| s.to_str()),
                Some("ttf" | "otf")
            ) {
                let _ = fonts.add_font(Handle::from_path(path, 0));
            }
        }
    }
    fonts
}

fn resolve(window: &Window, bundled: &MemSource, id: FontId) -> Option<CTFont> {
    let font = window.text_system().get_font_for_id(id)?;
    let family = match font.family.as_ref() {
        ".SystemUIFont" => ".AppleSystemUIFont",
        name => name,
    };
    let names = [FamilyName::Title(family.to_owned())];
    let mut properties = Properties::new();
    properties
        .weight(Weight(font.weight.0))
        .style(match font.style {
            FontStyle::Normal => Style::Normal,
            FontStyle::Italic => Style::Italic,
            FontStyle::Oblique => Style::Oblique,
        });
    let handle = bundled
        .select_best_match(&names, &properties)
        .or_else(|_| SystemSource::new().select_best_match(&names, &properties))
        .ok()?;
    Some(handle.load().ok()?.native_font())
}

impl GlyphCache {
    pub fn new(pictures: Pictures) -> Self {
        Self { pictures, ..Default::default() }
    }

    pub fn begin_frame(&mut self, window: &mut Window) {
        self.masks.retain(|_, mask| {
            let Some(mask) = mask else { return false };
            if !std::mem::take(&mut mask.used) {
                self.pictures.drop_image(window, mask.image.clone());
                return false;
            }
            true
        });
    }

    pub fn paint(
        &mut self,
        window: &mut Window,
        base: Option<&Path>,
        pos: Point<Pixels>,
        face: FontId,
        glyph: GlyphId,
        font_size: Pixels,
        color: Hsla,
        smoothing: CssFontSmoothing,
    ) -> Option<()> {
        let font = self
            .fonts
            .entry(face)
            .or_insert_with(|| {
                resolve(
                    window,
                    self.bundled.get_or_insert_with(|| bundled_fonts(base)),
                    face,
                )
            })
            .as_ref()?;
        let scale = window.scale_factor();
        let x = (f32::from(pos.x) * scale * 4.0).round() * 0.25;
        let y = f32::from(pos.y) * scale;
        let key = Key {
            face,
            glyph,
            size: (f32::from(font_size) * scale).to_bits(),
            quarter: ((x - x.floor()) * 4.0).floor() as u8,
            rgba: color.to_rgb().into(),
            smoothing,
        };
        let Some(mask) = self
            .masks
            .entry(key)
            .or_insert_with_key(|key| rasterize(font, key, &self.pictures))
        else {
            return Some(()); // whitespace
        };
        mask.used = true;
        let bounds = Bounds {
            origin: point(
                px((x.floor() + mask.offset.0) / scale),
                px((y.round() + mask.offset.1) / scale),
            ),
            size: size(px(mask.size.0 / scale), px(mask.size.1 / scale)),
        };
        window
            .paint_image(bounds, Corners::all(px(0.0)), mask.image.clone(), 0, false)
            .ok()
    }

    /// Rasterize a glyph to its device-pixel A8 coverage mask and `(left_px, top_px, w, h)`
    /// position for CSS `text-shadow` compositing at `window.scale_factor()`.
    pub fn glyph_alpha(
        &mut self,
        window: &mut Window,
        base: Option<&Path>,
        pos: Point<Pixels>,
        face: FontId,
        glyph: GlyphId,
        font_size: Pixels,
        smoothing: CssFontSmoothing,
    ) -> Option<(i32, i32, u32, u32, Vec<u8>)> {
        let scale = window.scale_factor();
        self.glyph_alpha_at_scale(window, base, pos, face, glyph, font_size, smoothing, scale)
    }

    /// Like [`Self::glyph_alpha`], rasterizing at an explicit `scale` (e.g. downscaled `eff_scale`
    /// when a backdrop canvas clamps past `MAX_MASK_BITMAP_DIM`).
    #[allow(clippy::too_many_arguments)]
    pub fn glyph_alpha_at_scale(
        &mut self,
        window: &mut Window,
        base: Option<&Path>,
        pos: Point<Pixels>,
        face: FontId,
        glyph: GlyphId,
        font_size: Pixels,
        smoothing: CssFontSmoothing,
        scale: f32,
    ) -> Option<(i32, i32, u32, u32, Vec<u8>)> {
        let font = self
            .fonts
            .entry(face)
            .or_insert_with(|| {
                resolve(
                    window,
                    self.bundled.get_or_insert_with(|| bundled_fonts(base)),
                    face,
                )
            })
            .as_ref()?;
        let scale = scale.max(1e-3);
        let x = (f32::from(pos.x) * scale * 4.0).round() * 0.25;
        let y = f32::from(pos.y) * scale;
        let quarter = ((x - x.floor()) * 4.0).floor() as u8;
        let (left, top, w, h, alpha) =
            rasterize_alpha(font, glyph, (f32::from(font_size) * scale).to_bits(), quarter, smoothing)?;
        Some((
            (x.floor() as i32) + left,
            (y.round() as i32) - top,
            w as u32,
            h as u32,
            alpha,
        ))
    }
}

fn rasterize_alpha(
    face: &CTFont,
    glyph_id: GlyphId,
    size_bits: u32,
    quarter: u8,
    smoothing: CssFontSmoothing,
) -> Option<(i32, i32, usize, usize, Vec<u8>)> {
    let font = face.clone_with_font_size(f32::from_bits(size_bits) as f64);
    let glyph = unsafe { std::mem::transmute::<GlyphId, u32>(glyph_id) } as u16;
    let rect = font.get_bounding_rects_for_glyphs(kCTFontOrientationHorizontal, &[glyph]);
    if rect.size.width <= 0.0 || rect.size.height <= 0.0 {
        return None;
    }
    let shift = f64::from(quarter) * 0.25;
    let left = (rect.origin.x + shift).floor();
    let bottom = rect.origin.y.floor();
    let top = (rect.origin.y + rect.size.height).ceil();
    let w = ((rect.origin.x + shift + rect.size.width).ceil() - left) as usize;
    let h = (top - bottom) as usize;
    let mut alpha = vec![0u8; w * h];
    const ALPHA_ONLY: u32 = 7; // CGImageAlphaInfo.kCGImageAlphaOnly
    let ctx = CGContext::create_bitmap_context(
        Some(alpha.as_mut_ptr().cast()),
        w,
        h,
        8,
        w,
        &CGColorSpace::create_device_gray(),
        ALPHA_ONLY,
    );
    let smooth = matches!(
        smoothing,
        CssFontSmoothing::Auto | CssFontSmoothing::SubpixelAntialiased
    );
    ctx.set_allows_font_smoothing(smooth);
    ctx.set_should_smooth_fonts(smooth);
    ctx.set_should_antialias(smoothing != CssFontSmoothing::None);
    ctx.set_allows_font_subpixel_positioning(true);
    ctx.set_should_subpixel_position_fonts(true);
    ctx.set_allows_font_subpixel_quantization(false);
    ctx.set_should_subpixel_quantize_fonts(false);
    font.draw_glyphs(&[glyph], &[CGPoint::new(shift - left, -bottom)], ctx);
    Some((left as i32, top as i32, w, h, alpha))
}

fn rasterize(face: &CTFont, key: &Key, pictures: &Pictures) -> Option<Mask> {
    let (left, top, w, h, alpha) = rasterize_alpha(face, key.glyph, key.size, key.quarter, key.smoothing)?;
    let smooth = matches!(
        key.smoothing,
        CssFontSmoothing::Auto | CssFontSmoothing::SubpixelAntialiased
    );
    let [r, g, b, a] = key.rgba.to_be_bytes();
    let mut pixels = image::RgbaImage::new(w as u32, h as u32);
    // Alpha-only contexts lose the foreground-dependent darkening of smoothed type.
    // Interpolate from the original mask to two passes (1 - (1 - t)²) in linear light.
    let lightness = (0.2126 * r as f32 + 0.7152 * g as f32 + 0.0722 * b as f32) / 255.0;
    for (p, coverage) in pixels.pixels_mut().zip(alpha) {
        let coverage = if smooth {
            let t = coverage as f32 / 255.0;
            ((t + lightness * lightness * t * (1.0 - t)) * 255.0).round() as u8
        } else {
            coverage
        };
        *p = image::Rgba([
            b,
            g,
            r,
            ((u16::from(a) * u16::from(coverage) + 127) / 255) as u8,
        ]);
    }
    Some(Mask {
        image: pictures.make(pixels),
        offset: (left as f32, -top as f32),
        size: (w as f32, h as f32),
        used: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_smoothed_glyphs_gain_coverage_for_light_foregrounds() {
        let font = core_text::font::new_from_name("Helvetica", 18.0).unwrap();
        let ink = |smoothing, rgba| {
            let mask = rasterize(
                &font,
                &Key {
                    face: FontId(0),
                    glyph: crate::element::raw_glyph_id(u32::from(font.get_glyph_with_name("O"))),
                    size: 18.0f32.to_bits(),
                    quarter: 1,
                    rgba,
                    smoothing,
                },
                &Pictures::default(),
            )
            .unwrap();
            mask.image
                .as_bytes(0)
                .unwrap()
                .chunks_exact(4)
                .map(|p| u32::from(p[3]))
                .sum::<u32>()
        };
        let black = 0x000000ff;
        let white = 0xffffffff;
        use CssFontSmoothing::*;
        assert_eq!(ink(Antialiased, black), ink(Antialiased, white));
        assert!(ink(Auto, black) > ink(Antialiased, black));
        assert!(ink(Auto, white) > ink(Auto, black));
        assert_eq!(ink(Auto, white), ink(SubpixelAntialiased, white));
    }

    #[test]
    fn grayscale_and_aliased_masks_keep_the_same_ink_colour_and_different_coverage() {
        let font = core_text::font::new_from_name("Helvetica", 18.0).unwrap();
        let gid = font.get_glyph_with_name("O");
        assert_ne!(gid, 0);
        let shape = |smoothing| {
            rasterize(
                &font,
                &Key {
                    face: FontId(0),
                    glyph: crate::element::raw_glyph_id(u32::from(gid)),
                    size: 18.0f32.to_bits(),
                    quarter: 1,
                    rgba: 0x123456ff,
                    smoothing,
                },
                &Pictures::default(),
            )
            .unwrap()
        };
        let grayscale = shape(CssFontSmoothing::Antialiased);
        let aliased = shape(CssFontSmoothing::None);
        let mask = |m: Mask| {
            m.image
                .as_bytes(0)
                .unwrap()
                .chunks_exact(4)
                .map(|p| {
                    assert_eq!(p[..3], [0x56, 0x34, 0x12]);
                    p[3]
                })
                .collect::<Vec<_>>()
        };
        assert!(mask(grayscale).iter().any(|v| (1..255).contains(v)));
        let solid = mask(aliased);
        assert!(solid.contains(&255));
        assert!(solid.iter().all(|v| *v == 0 || *v == 255));
    }
}
