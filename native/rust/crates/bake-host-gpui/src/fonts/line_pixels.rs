//! The pixels of one painted line: its coverage in the text colour, with its colour glyphs over it.

/// How one line is coloured.
#[derive(Clone, Copy)]
pub(super) struct LineColor {
    pub argb: u32,
    /// Font smoothing is on: light text gets a little more coverage.
    pub smooth: bool,
}

/// A straight-alpha BGRA picture of `width` pixels a row.
///
/// `coverage` has one byte a pixel: the glyphs that take the text colour. `color_glyphs` has the
/// others (emoji) as premultiplied BGRA of the same size. They keep their own colours and take only
/// the opacity of the text colour.
pub(super) fn line_image(
    width: u32,
    height: u32,
    coverage: &[u8],
    color_glyphs: Option<&[u8]>,
    color: LineColor,
) -> image::RgbaImage {
    let [a, r, g, b] = color.argb.to_be_bytes();
    let lightness = (0.2126 * f32::from(r) + 0.7152 * f32::from(g) + 0.0722 * f32::from(b)) / 255.0;
    let mut pixels = image::RgbaImage::new(width, height);
    for (pixel, &cov) in pixels.pixels_mut().zip(coverage) {
        let cov = if color.smooth {
            let t = f32::from(cov) / 255.0;
            ((t + lightness * lightness * t * (1.0 - t)) * 255.0).round() as u8
        } else {
            cov
        };
        *pixel = image::Rgba([b, g, r, ((u16::from(a) * u16::from(cov) + 127) / 255) as u8]);
    }
    if let Some(color_glyphs) = color_glyphs {
        for (pixel, over) in pixels.pixels_mut().zip(color_glyphs.chunks_exact(4)) {
            if over[3] != 0 {
                pixel.0 = premultiplied_over_straight(over, f32::from(a) / 255.0, pixel.0);
            }
        }
    }
    pixels
}

fn premultiplied_over_straight(over: &[u8], opacity: f32, under: [u8; 4]) -> [u8; 4] {
    let shown = |channel: u8| f32::from(channel) * opacity;
    let under_alpha = f32::from(under[3]) * (1.0 - shown(over[3]) / 255.0);
    let alpha = shown(over[3]) + under_alpha;
    if alpha <= 0.0 {
        return under;
    }
    let channel = |i: usize| ((shown(over[i]) * 255.0 + f32::from(under[i]) * under_alpha) / alpha).round() as u8;
    [channel(0), channel(1), channel(2), alpha.round() as u8]
}

#[cfg(test)]
mod tests {
    use super::*;

    const RED_HALF: u32 = 0x80FF_0000;

    fn one(cov: u8, over: Option<[u8; 4]>, argb: u32) -> [u8; 4] {
        let color = LineColor { argb, smooth: false };
        line_image(1, 1, &[cov], over.as_ref().map(|o| o.as_slice()), color).get_pixel(0, 0).0
    }

    #[test]
    fn a_plain_glyph_is_in_the_text_colour() {
        assert_eq!(one(255, None, 0xFF12_3456), [0x56, 0x34, 0x12, 255]);
        assert_eq!(one(255, None, RED_HALF), [0, 0, 255, 128]);
        assert_eq!(one(0, None, RED_HALF)[3], 0);
        assert_eq!(one(255, Some([0; 4]), RED_HALF), one(255, None, RED_HALF));
    }

    #[test]
    fn a_colour_glyph_keeps_its_colour_and_takes_the_opacity_of_the_text() {
        let yellow = [0, 200, 255, 255];
        assert_eq!(one(0, Some(yellow), 0xFF00_0000), yellow);
        assert_eq!(one(0, Some(yellow), RED_HALF), [0, 200, 255, 128]);
        assert_eq!(one(0, Some(yellow), 0x00FF_0000)[3], 0);
        // An edge pixel: half covered, premultiplied. Its colour stays the same.
        assert_eq!(one(0, Some([0, 100, 128, 128]), 0xFF00_0000), [0, 199, 255, 128]);
    }

    #[test]
    fn a_colour_glyph_lies_over_the_text() {
        let yellow = [0, 200, 255, 255];
        assert_eq!(one(255, Some(yellow), 0xFF00_00FF), yellow);
        let [blue, green, red, alpha] = one(255, Some([0, 0, 128, 128]), 0xFF00_00FF);
        assert_eq!((blue, green, red, alpha), (127, 0, 128, 255));
    }

    #[test]
    fn smoothing_adds_coverage_to_light_text_only() {
        let alpha = |argb| {
            let color = LineColor { argb, smooth: true };
            line_image(1, 1, &[128], None, color).get_pixel(0, 0).0[3]
        };
        assert_eq!(alpha(0xFF00_0000), 128);
        assert!(alpha(0xFFFF_FFFF) > 180);
    }
}
