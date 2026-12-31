//! The kept pictures of texts, when the app's default font becomes another one.

use super::*;
use crate::fonts::{FontLineKey, RasterizedLine};
use crate::text_shadows::{ShadowedText, TextMask};

fn title() -> FontLineKey {
    FontLineKey {
        text: "Title".to_owned(),
        has_ell: false,
        families: vec!["Brand".to_owned()].into(),
        registered: Default::default(),
        font_size_bits: 16.0f32.to_bits(),
        weight: 400,
        italic: false,
        font_synthesis_weight: true,
        font_synthesis_style: true,
        argb: 0xFF00_0000,
        mask_argb: 0xFF00_0000,
        smoothing: 0,
        scale_bits: 1.0f32.to_bits(),
        quarter_x: 0,
        letter_spacing_bits: 0,
        rtl: false,
        font_variant_numeric: 0,
    }
}

/// Paints a line, its shadow and a blur over it, and counts what had to be drawn: `[line, shadow, blur]`.
fn paint(cache: &mut SvgImageCache, default_font: Option<&str>, drawn: &mut [usize; 3]) {
    cache.use_default_font(default_font);
    let line = cache.get_or_raster_font_line(1, title(), || {
        drawn[0] += 1;
        Some(RasterizedLine {
            image: image::RgbaImage::new(2, 2),
            offset_x: 0.0,
            offset_y: 0.0,
            width: 2.0,
            height: 2.0,
            advance: 2.0,
            ascent: 1.0,
            descent: 1.0,
            fonts: DrawnFonts::default(),
        })
    });
    assert!(line.is_some());
    let color = bake_css::Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 };
    let shadow = bake_css::CssShadow { x: 1.0, y: 1.0, blur: 4.0, spread: 0.0, color, inset: false };
    let shadow = cache.text_shadows.get(ShadowedText::Line(title()), &[shadow], 1.0, || {
        drawn[1] += 1;
        Some(TextMask { alpha: vec![255; 4], size: [2, 2], offset: [0.0, 0.0] })
    });
    assert!(shadow.is_some());
    let mut text = DrawnText::default();
    if cache.backdrops.get(7, &mut text).is_none() {
        drawn[2] += 1;
        cache.backdrops.insert(7, image::RgbaImage::new(2, 2), text);
    }
}

#[test]
fn another_default_font_draws_every_text_again() {
    let mut cache = SvgImageCache::default();
    let mut drawn = [0; 3];
    let steps = [
        (None, 1),
        (None, 1),
        (Some("Brand Hebrew"), 2),
        (Some("Brand Hebrew"), 2),
        (Some("Brand Arabic"), 3),
        (None, 4),
    ];
    for (default_font, times) in steps {
        paint(&mut cache, default_font, &mut drawn);
        assert_eq!(drawn, [times; 3], "{default_font:?}");
    }
}
