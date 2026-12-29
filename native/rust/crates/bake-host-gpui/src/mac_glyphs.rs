//! Keep GPUI's shaping and cache the CoreText coverage mask for the requested CSS smoothing.
use crate::glyph_batch::Span;
use crate::pictures::{Picture, Pictures};
use crate::text_ink::EdgeStrength;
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
    Bounds, Corners, FontId, FontStyle, GlyphId, Hsla, Pixels, Point, Window, point,
    px, size,
};
use std::{collections::HashMap, path::Path};

#[derive(Hash, Eq, PartialEq)]
struct Key {
    face: FontId,
    glyph: GlyphId,
    size: u32,
    quarter: u8,
    rgba: u32,
    /// `TextColors::ink`, without alpha.
    ink: u32,
    smoothing: CssFontSmoothing,
}

struct Mask {
    picture: Picture,
    offset: (f32, f32),
    size: (f32, f32),
}

struct Sprite {
    bounds: Bounds<Pixels>,
    image: std::sync::Arc<gpui::RenderImage>,
    pos: Point<Pixels>,
    face: FontId,
    glyph: GlyphId,
    size: Pixels,
    color: Hsla,
    boost: f32,
}

#[derive(Default)]
pub(crate) struct Batch {
    span: Option<Span>,
    sprites: smallvec::SmallVec<[Sprite; 32]>,
}

impl Batch {
    fn push(&mut self, window: &mut Window, span: Span, sprite: Sprite) {
        let joined = self.span.and_then(|current| current.join(span));
        if joined.is_none() || self.sprites.len() == self.sprites.capacity() {
            self.flush(window);
            self.span = Some(span);
        } else {
            self.span = joined;
        }
        self.sprites.push(sprite);
    }

    pub fn flush(&mut self, window: &mut Window) {
        let Some(span) = self.span.take() else { return };
        let scale = window.scale_factor();
        let single = self.sprites.len() == 1;
        let mut draw = |window: &mut Window| {
            for s in self.sprites.drain(..) {
                if window.paint_image(s.bounds, Corners::all(px(0.0)), s.image, 0, false).is_err() {
                    let _ = window.paint_glyph(s.pos, s.face, s.glyph, s.size, s.color);
                    if s.boost > 0.01 {
                        let _ = window.paint_glyph(s.pos, s.face, s.glyph, s.size, s.color.opacity(s.boost));
                    }
                }
            }
        };
        // Only integral and half-point coordinates map exactly to GPUI's snapped sprite bounds.
        if single || (scale != 1.0 && scale != 2.0) {
            draw(window);
        } else {
            let bounds = Bounds {
                origin: point(px(span.left as f32 / scale), px(span.top as f32 / scale)),
                size: size(
                    px((span.right as f32 - span.left as f32) / scale),
                    px((span.bottom as f32 - span.top as f32) / scale),
                ),
            };
            window.paint_layer(bounds, draw);
        }
    }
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

/// Where a glyph stands: whole device pixels, and quarters of one to the right.
pub(crate) fn device_place(pos: Point<Pixels>, scale: f32) -> (i32, i32, u8) {
    let x = (f32::from(pos.x) * scale * 4.0).round() * 0.25;
    let y = (f32::from(pos.y) * scale).round();
    (x.floor() as i32, y as i32, ((x - x.floor()) * 4.0).floor() as u8)
}

impl GlyphCache {
    pub fn new(pictures: Pictures) -> Self {
        Self { pictures, ..Default::default() }
    }

    pub fn forget_unused(&mut self) {
        self.masks
            .retain(|_, mask| mask.as_ref().is_some_and(|m| m.picture.shown_in_last_frame()));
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
        ink: u32,
        smoothing: CssFontSmoothing,
        batch: &mut Batch,
        boost: f32,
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
        let (x, y, quarter) = device_place(pos, scale);
        let key = Key {
            face,
            glyph,
            size: (f32::from(font_size) * scale).to_bits(),
            quarter,
            rgba: color.to_rgb().into(),
            ink,
            smoothing,
        };
        let Some(mask) = self
            .masks
            .entry(key)
            .or_insert_with_key(|key| rasterize(font, key, &self.pictures))
        else {
            return Some(()); // whitespace
        };
        let bounds = Bounds {
            origin: point(
                px((x as f32 + mask.offset.0) / scale),
                px((y as f32 + mask.offset.1) / scale),
            ),
            size: size(px(mask.size.0 / scale), px(mask.size.1 / scale)),
        };
        let left = x.saturating_add(mask.offset.0 as i32);
        let top = y.saturating_add(mask.offset.1 as i32);
        let span = Span {
            left,
            top,
            right: left.saturating_add(mask.size.0 as i32),
            bottom: top.saturating_add(mask.size.1 as i32),
        };
        batch.push(window, span, Sprite {
            bounds,
            image: mask.picture.show(),
            pos,
            face,
            glyph,
            size: font_size,
            color,
            boost,
        });
        Some(())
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
        let (x, y, quarter) = device_place(pos, scale);
        let (left, top, w, h, alpha) =
            rasterize_alpha(font, glyph, (f32::from(font_size) * scale).to_bits(), quarter, smoothing)?;
        Some((
            x + left,
            y - top,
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
    let [r, g, b, a] = key.rgba.to_be_bytes();
    let mut pixels = image::RgbaImage::new(w as u32, h as u32);
    let edges = EdgeStrength::new(key.ink, key.smoothing);
    for (p, coverage) in pixels.pixels_mut().zip(alpha) {
        let coverage = edges.coverage(coverage);
        *p = image::Rgba([
            b,
            g,
            r,
            ((u16::from(a) * u16::from(coverage) + 127) / 255) as u8,
        ]);
    }
    Some(Mask {
        picture: pictures.make(pixels),
        offset: (left as f32, -top as f32),
        size: (w as f32, h as f32),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_smoothed_glyphs_gain_coverage_for_light_foregrounds() {
        let font = core_text::font::new_from_name("Helvetica", 18.0).unwrap();
        let ink = |smoothing, rgba| {
            let mut mask = rasterize(
                &font,
                &Key {
                    face: FontId(0),
                    glyph: crate::element::raw_glyph_id(u32::from(font.get_glyph_with_name("O"))),
                    size: 18.0f32.to_bits(),
                    quarter: 1,
                    rgba,
                    ink: rgba >> 8,
                    smoothing,
                },
                &Pictures::default(),
            )
            .unwrap();
            mask.picture
                .show()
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

    /// The ink of an "E" over its own background, 0 to 1 for each pixel: how far it is from the background to the full
    /// color, as parity5 reads it from a screen.
    fn ink_over(paint: u32, ink: u32, background: u32) -> f32 {
        let font = core_text::font::new_from_name("Helvetica-Bold", 24.0).unwrap();
        let mut mask = rasterize(
            &font,
            &Key {
                face: FontId(0),
                glyph: crate::element::raw_glyph_id(u32::from(font.get_glyph_with_name("E"))),
                size: 24.0f32.to_bits(),
                quarter: 1,
                rgba: (paint << 8) | 0xFF,
                ink,
                smoothing: CssFontSmoothing::Auto,
            },
            &Pictures::default(),
        )
        .unwrap();
        let green = |argb: u32| ((argb >> 8) & 0xFF) as f32;
        let (from, to) = (green(background), green(paint));
        mask.picture
            .show()
            .as_bytes(0)
            .unwrap()
            .chunks_exact(4)
            .map(|p| {
                let alpha = f32::from(p[3]) / 255.0;
                let shown = (from + (f32::from(p[1]) - from) * alpha).round();
                (shown - from) / (to - from)
            })
            .sum()
    }

    /// `app-transit` in parity5, dark: Chromium 159 has 214.0 in both rows, macOS had 194.1 in the faded one.
    #[test]
    fn a_faded_text_has_the_ink_of_the_text_that_is_not_faded() {
        // The text, the page, and both under a background of `#ffffff0f`: (color, faded color, background, faded).
        for (color, faded, background, faded_background) in
            [(0xF4EEE8, 0x848486, 0x363941, 0x2F323A), (0x292D35, 0x9FA1A4, 0xFFFFFF, 0xFFFFFF)]
        {
            let (full, half) = (ink_over(color, color, background), ink_over(faded, color, faded_background));
            assert!((full - half).abs() < 0.01 * full, "{color:06x}: {full} without opacity, {half} with");
        }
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
                    ink: 0x123456,
                    smoothing,
                },
                &Pictures::default(),
            )
            .unwrap()
        };
        let grayscale = shape(CssFontSmoothing::Antialiased);
        let aliased = shape(CssFontSmoothing::None);
        let mask = |mut m: Mask| {
            m.picture
                .show()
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
