//! The pixels of drawn SVGs in main memory, without their opacity. The same SVG at another opacity,
//! or behind a blurred box, is not drawn from its source again.

use std::collections::HashMap;

/// Source, CSS size, device size, `currentColor` and a hash of the transform.
pub(super) type SvgKey = (String, u32, u32, u32, u32, u32, u64);
/// Width, height and straight BGRA8 pixels.
pub(super) type SvgRaster = (u32, u32, Vec<u8>);

#[derive(Default)]
pub(super) struct SvgRasters {
    kept: HashMap<SvgKey, SvgRaster>,
    drawn: usize,
}

impl SvgRasters {
    /// How many were drawn from their source.
    pub fn drawn(&self) -> usize {
        self.drawn
    }

    pub fn get_or_draw(
        &mut self,
        key: SvgKey,
        draw: impl FnOnce() -> Option<SvgRaster>,
    ) -> Option<SvgRaster> {
        if let Some(raster) = self.kept.get(&key) {
            return Some(raster.clone());
        }
        let raster = draw()?;
        self.drawn += 1;
        if self.kept.len() > 128 {
            self.kept.clear();
        }
        self.kept.insert(key, raster.clone());
        Some(raster)
    }
}

/// Draws `xml` with a viewport of `css` into `device` pixels.
pub(super) fn draw(
    xml: &str,
    css: (f32, f32),
    device: (u32, u32),
    transform: bake_svg::Transform,
    current_color_argb: u32,
) -> Option<SvgRaster> {
    let channel = |shift: u32| f64::from((current_color_argb >> shift) & 0xFF) / 255.0;
    let raster = bake_svg::rasterize(
        &bake_svg::SvgElement::parse(xml)?,
        bake_svg::Size::new(f64::from(css.0), f64::from(css.1)),
        device.0,
        device.1,
        transform,
        bake_svg::SvgRgba::new(channel(16), channel(8), channel(0), channel(24)),
    )?;
    Some((
        raster.width,
        raster.height,
        super::straight_bgra(raster.data),
    ))
}

#[cfg(test)]
mod tests {
    use crate::images::SvgImageCache;
    use crate::pictures::UNUSED_BYTES;
    use bake_core::style::Transform2D;

    const SVG: &str = r#"<svg viewBox="0 0 24 24"><path d="M2 2h20v9h-20z"/></svg>"#;
    const BLACK: u32 = 0xFF00_0000;

    fn kept_bytes(cache: &SvgImageCache) -> usize {
        let kept = cache.svg_rasters.kept.values();
        kept.map(|raster| raster.2.len()).sum()
    }

    /// A blurred box reads `SVG` with `side` pixels a side.
    fn read(cache: &mut SvgImageCache, side: u32) {
        let css = side as f32;
        let raster = cache.raster_svg_bgra(SVG, css, css, side, side, BLACK);
        assert_eq!(raster.expect("pixels").0, side);
    }

    #[test]
    fn a_large_svg_that_turns_leaves_nothing_in_main_memory() {
        let mut cache = SvgImageCache::default();
        for turn in 1..=10u8 {
            let (sin, cos) = (f32::from(turn) * 0.1).sin_cos();
            let turned = Transform2D {
                a: cos,
                b: sin,
                c: -sin,
                d: cos,
                tx: 0.0,
                ty: 0.0,
            };
            // 8 MB, as for 1000 x 1000 pixels at 45 degrees.
            cache
                .get_or_rasterize_transformed(
                    SVG,
                    1000.0,
                    1000.0,
                    1448,
                    1448,
                    Some(turned),
                    BLACK,
                    1.0,
                )
                .expect("a picture");
            assert_eq!(kept_bytes(&cache), 0, "bytes after {turn} turns");
        }
        assert_eq!(cache.svg_rasterize_count(), 10);
    }

    #[test]
    fn a_large_svg_that_grows_under_a_blur_stays_within_the_bytes() {
        let mut cache = SvgImageCache::default();
        for side in 1448..1458 {
            read(&mut cache, side);
            let kept = kept_bytes(&cache);
            assert!(kept <= UNUSED_BYTES, "{kept} bytes at {side} pixels");
        }
        read(&mut cache, 1457);
        assert_eq!(cache.svg_rasterize_count(), 10, "the last one is kept");
    }

    #[test]
    fn an_svg_that_blurs_keep_reading_is_drawn_once() {
        let mut cache = SvgImageCache::default();
        for side in 1..=300 {
            read(&mut cache, 400);
            read(&mut cache, side);
            assert!(cache.svg_rasters.kept.len() <= 128, "at {side} pixels");
        }
        assert_eq!(cache.svg_rasterize_count(), 301);
    }
}
