//! Shape, measure and paint lines using the cached CoreText faces.
use super::*;
use crate::fonts::line_pixels::{LineColor, line_image};
use crate::fonts::types::RasterizedLine;
use bake_css::CssFontSmoothing;
use core_graphics::base::{kCGBitmapByteOrder32Little, kCGImageAlphaPremultipliedFirst};
use core_graphics::color_space::CGColorSpace;
use core_graphics::context::CGContext;

impl CtFaceCache {
    fn build_line(
        &mut self,
        runs: &[(String, FaceId)],
        point_size: f32,
        weight: u16,
        letter_spacing_px: f32,
        rtl: bool,
        font_variant_numeric: u8,
    ) -> Option<CTLineRef> {
        let mut resolved: Vec<(&str, CTFontRef)> = Vec::with_capacity(runs.len());
        for &(ref s, face) in runs {
            let f = self.font_for(face, point_size, weight, font_variant_numeric)?;
            resolved.push((s.as_str(), f));
        }
        let key = (resolved.iter().map(|(s, _)| s.len()).sum::<usize>() <= 4096).then(|| LineKey {
            runs: resolved.iter().map(|&(s, font)| (s.to_owned(), font)).collect(),
            spacing: letter_spacing_px.to_bits(),
            rtl,
        });
        // Both callers own (+1) their result and release it after reading the line.
        if let Some(hit) = key.as_ref().and_then(|k| self.lines.get(k)) {
            return Some(unsafe { CFRetain(hit.0) });
        }
        unsafe {
            let astr = CFAttributedStringCreateMutable(std::ptr::null(), 0);
            if astr.is_null() {
                return None;
            }
            let mut utf16_offset: CFIndex = 0;
            for (seg, ct_font) in resolved {
                let cf_s = CFStringCreateWithBytes(
                    std::ptr::null(),
                    seg.as_ptr(),
                    seg.len() as CFIndex,
                    K_CF_STRING_ENCODING_UTF8,
                    0,
                );
                if cf_s.is_null() {
                    continue;
                }
                let u16_len = seg.encode_utf16().count() as CFIndex;
                CFAttributedStringReplaceString(
                    astr,
                    CFRange {
                        location: utf16_offset,
                        length: 0,
                    },
                    cf_s,
                );
                CFRelease(cf_s);
                let rng = CFRange {
                    location: utf16_offset,
                    length: u16_len,
                };
                CFAttributedStringSetAttribute(astr, rng, kCTFontAttributeName, ct_font);
                if letter_spacing_px.abs() > 0.01 {
                    let kern = f64::from(letter_spacing_px);
                    let kn = CFNumberCreate(
                        std::ptr::null(),
                        K_CF_NUMBER_FLOAT64_TYPE,
                        (&kern as *const f64).cast(),
                    );
                    CFAttributedStringSetAttribute(astr, rng, kCTKernAttributeName, kn);
                    CFRelease(kn);
                }
                utf16_offset += u16_len;
            }
            if rtl && utf16_offset > 0 {
                let dir = K_CT_WRITING_DIRECTION_RIGHT_TO_LEFT;
                let setting = CTParagraphStyleSetting {
                    spec: K_CT_PARAGRAPH_STYLE_SPECIFIER_BASE_WRITING_DIRECTION,
                    value_size: std::mem::size_of::<i8>(),
                    value: (&dir as *const i8).cast(),
                };
                let ps = CTParagraphStyleCreate(&setting, 1);
                if !ps.is_null() {
                    CFAttributedStringSetAttribute(
                        astr,
                        CFRange {
                            location: 0,
                            length: utf16_offset,
                        },
                        kCTParagraphStyleAttributeName,
                        ps,
                    );
                    CFRelease(ps);
                }
            }
            let line = CTLineCreateWithAttributedString(astr);
            CFRelease(astr);
            if line.is_null() {
                return None;
            }
            #[cfg(test)]
            {
                self.shape_count += 1;
            }
            if let Some(key) = key {
                if self.lines.len() >= 128 {
                    self.lines.clear();
                }
                self.lines.insert(key, OwnedLine(CFRetain(line)));
            }
            Some(line)
        }
    }

    pub(in crate::fonts) fn measure_runs_width_directed(
        &mut self,
        runs: &[(String, FaceId)],
        font_size: f32,
        weight: u16,
        rtl: bool,
        font_variant_numeric: u8,
    ) -> Option<f32> {
        let line = self.build_line(runs, font_size, weight, 0.0, rtl, font_variant_numeric)?;
        unsafe {
            let (mut a, mut d, mut l) = (0.0f64, 0.0f64, 0.0f64);
            let w = CTLineGetTypographicBounds(line, &mut a, &mut d, &mut l);
            CFRelease(line);
            Some(w.max(0.0) as f32)
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub(in crate::fonts) fn raster_runs(
        &mut self,
        runs: &[(String, FaceId)],
        font_size: f32,
        weight: u16,
        argb: u32,
        smoothing: CssFontSmoothing,
        scale: f32,
        quarter_x: u8,
        letter_spacing: f32,
        rtl: bool,
        font_variant_numeric: u8,
    ) -> Option<RasterizedLine> {
        let s = scale.max(1e-3);
        let line = self.build_line(
            runs,
            font_size * s,
            weight,
            letter_spacing * s,
            rtl,
            font_variant_numeric,
        )?;
        let shift_x = f64::from(quarter_x) * 0.25;
        unsafe {
            let (mut asc_px, mut desc_px, mut lead_px) = (0.0f64, 0.0f64, 0.0f64);
            let adv_px = CTLineGetTypographicBounds(line, &mut asc_px, &mut desc_px, &mut lead_px);
            let glyph_runs = CTLineGetGlyphRuns(line);
            let run_count = if glyph_runs.is_null() {
                0
            } else {
                CFArrayGetCount(glyph_runs)
            };

            struct DrawnRun {
                /// The font CoreText took, which need not be the one asked for: it finds one for
                /// an emoji itself.
                font: CTFontRef,
                colored: bool,
                glyphs: Vec<CGGlyph>,
                positions: Vec<CGPoint>,
            }
            let mut drawn: Vec<DrawnRun> = Vec::with_capacity(run_count as usize);
            let mut min_x = f64::INFINITY;
            let mut min_y = f64::INFINITY;
            let mut max_x = f64::NEG_INFINITY;
            let mut max_y = f64::NEG_INFINITY;

            for ri in 0..run_count {
                let run = CFArrayGetValueAtIndex(glyph_runs, ri);
                if run.is_null() {
                    continue;
                }
                let count = CTRunGetGlyphCount(run);
                if count <= 0 {
                    continue;
                }
                let attrs = CTRunGetAttributes(run);
                let font = if attrs.is_null() {
                    std::ptr::null()
                } else {
                    CFDictionaryGetValue(attrs, kCTFontAttributeName as CFTypeRef)
                };
                if font.is_null() {
                    continue;
                }
                let mut glyphs = vec![0u16; count as usize];
                let mut positions = vec![CGPoint::new(0.0, 0.0); count as usize];
                let full = CFRange {
                    location: 0,
                    length: count,
                };
                CTRunGetGlyphs(run, full, glyphs.as_mut_ptr());
                CTRunGetPositions(run, full, positions.as_mut_ptr());
                let mut rects = vec![
                    CGRect::new(
                        &CGPoint::new(0.0, 0.0),
                        &core_graphics::geometry::CGSize::new(0.0, 0.0),
                    );
                    count as usize
                ];
                let _ = CTFontGetBoundingRectsForGlyphs(
                    font,
                    K_CT_FONT_ORIENTATION_HORIZONTAL,
                    glyphs.as_ptr(),
                    rects.as_mut_ptr(),
                    count,
                );
                for (pos, rect) in positions.iter().zip(rects.iter()) {
                    if rect.size.width <= 0.0 || rect.size.height <= 0.0 {
                        continue;
                    }
                    let gx0 = pos.x + shift_x + rect.origin.x;
                    let gy0 = pos.y + rect.origin.y;
                    let gx1 = gx0 + rect.size.width;
                    let gy1 = gy0 + rect.size.height;
                    if gx0 < min_x {
                        min_x = gx0;
                    }
                    if gy0 < min_y {
                        min_y = gy0;
                    }
                    if gx1 > max_x {
                        max_x = gx1;
                    }
                    if gy1 > max_y {
                        max_y = gy1;
                    }
                }
                drawn.push(DrawnRun {
                    font,
                    colored: CTFontGetSymbolicTraits(font) & K_CT_FONT_TRAIT_COLOR_GLYPHS != 0,
                    glyphs,
                    positions,
                });
            }

            let Some((left, bottom, top, w, h)) =
                crate::fonts::raster_bounds::padded_bounds(min_x, min_y, max_x, max_y)
            else {
                CFRelease(line);
                return None;
            };
            let smooth = matches!(
                smoothing,
                CssFontSmoothing::Auto | CssFontSmoothing::SubpixelAntialiased
            );
            let draw = |ctx: &CGContext, colored: bool| {
                ctx.set_allows_font_smoothing(smooth);
                ctx.set_should_smooth_fonts(smooth);
                ctx.set_should_antialias(smoothing != CssFontSmoothing::None);
                ctx.set_allows_font_subpixel_positioning(true);
                ctx.set_should_subpixel_position_fonts(true);
                ctx.set_allows_font_subpixel_quantization(false);
                ctx.set_should_subpixel_quantize_fonts(false);
                let raw_ctx: CGContextRef =
                    std::mem::transmute::<&CGContext, *const CGContextRef>(ctx).read();
                for r in drawn.iter().filter(|r| r.colored == colored) {
                    let shifted: Vec<CGPoint> = r
                        .positions
                        .iter()
                        .map(|p| CGPoint::new(p.x + shift_x - left, p.y - bottom))
                        .collect();
                    CTFontDrawGlyphs(
                        r.font,
                        r.glyphs.as_ptr(),
                        shifted.as_ptr(),
                        r.glyphs.len(),
                        raw_ctx,
                    );
                }
            };
            const ALPHA_ONLY: u32 = 7;
            let mut coverage = vec![0u8; w * h];
            let ctx = CGContext::create_bitmap_context(
                Some(coverage.as_mut_ptr().cast()),
                w,
                h,
                8,
                w,
                &CGColorSpace::create_device_gray(),
                ALPHA_ONLY,
            );
            draw(&ctx, false);
            // Only a line that has such a glyph pays for the second picture.
            let color_glyphs = drawn.iter().any(|r| r.colored).then(|| {
                let mut bgra = vec![0u8; w * h * 4];
                let ctx = CGContext::create_bitmap_context(
                    Some(bgra.as_mut_ptr().cast()),
                    w,
                    h,
                    8,
                    w * 4,
                    &CGColorSpace::create_device_rgb(),
                    kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little,
                );
                // A colour font may hold plain glyphs too: they take the text colour.
                let [_, r, g, b] = argb.to_be_bytes().map(|channel| f64::from(channel) / 255.0);
                ctx.set_rgb_fill_color(r, g, b, 1.0);
                draw(&ctx, true);
                bgra
            });
            CFRelease(line);

            let color = LineColor { argb, smooth };
            let pixels = line_image(w as u32, h as u32, &coverage, color_glyphs.as_deref(), color);
            Some(RasterizedLine {
                image: pixels,
                offset_x: (left as f32) / s,
                offset_y: (-top as f32) / s,
                width: (w as f32) / s,
                height: (h as f32) / s,
                advance: (adv_px as f32) / s,
                ascent: (asc_px.abs() as f32) / s,
                descent: (desc_px.abs() as f32) / s,
            })
        }
    }
}

#[cfg(test)]
#[test]
fn text_measure_and_raster_share_the_same_core_text_line() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
    let css = r#"font-family: "Sample"; src: url("fonts/BakeParitySans-Regular.ttf");"#;
    let faces = bake_text::FontFaceSet::from_manifest_css(&[css.into()], &dir);
    let face = faces.match_family("Sample", 400.0, false, 100.0)[0];
    let mut cache = CtFaceCache::default();
    let runs = vec![("AV office".to_owned(), cache.bundled(face))];
    let width = cache.measure_runs_width_directed(&runs, 16.0, 400, false, 0).unwrap();
    let paint = |cache: &mut CtFaceCache, scale| {
        cache.raster_runs(&runs, 16.0, 400, 0xff123456, CssFontSmoothing::Auto, scale, 0, 0.0, false, 0).unwrap()
    };
    assert_eq!(paint(&mut cache, 1.0).advance, width);
    assert_eq!(cache.shape_count, 1);
    paint(&mut cache, 2.0);
    assert_eq!(cache.shape_count, 2);
}

/// The first face loads and gives the line its height, but the face that covers the text is missing:
/// the text takes the next font of the list, here the default one.
#[cfg(test)]
#[test]
fn text_whose_face_did_not_load_is_as_wide_as_in_the_next_font() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
    let bodies = [
        r#"font-family: "Sample"; src: url("fonts/BakeParitySans-Regular.ttf"); unicode-range: U+20;"#.to_owned(),
        r#"font-family: "Sample"; src: url("fonts/not-there.ttf"); unicode-range: U+21-7E;"#.to_owned(),
    ];
    let mut fonts = crate::fonts::AppFontRegistry::from_manifest_css(&bodies, &dir);
    let mut width = |text, family: &str| {
        fonts.measure_wrapped(text, &[family.into()], None, 16.0, 400, false, 1, f32::INFINITY, 0, 0).unwrap().0
    };
    assert!(width(" ", "Sample") > 0.0);
    assert!(width("x", "Sample") > 0.0);
    assert_eq!(width("x", "Sample"), width("x", "system-ui"));
}

/// A text that wraps fills the width it was given, as a block does on the web. Its widest line may
/// be narrower.
#[cfg(test)]
#[test]
fn wrapped_text_in_an_app_font_is_as_wide_as_its_box() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
    let css = r#"font-family: "Sample"; src: url("fonts/BakeParitySans-Regular.ttf");"#;
    let mut fonts = crate::fonts::AppFontRegistry::from_manifest_css(&[css.into()], &dir);
    let mut measure = |text, width| {
        fonts.measure_wrapped(text, &["Sample".into()], None, 20.0, 400, false, 0, width, 0, 0).unwrap()
    };
    let label = "Label text that runs past its box";
    let (word, line) = measure("Label", 120.0);
    assert!(word < 120.0, "one line keeps its own width: {word}");

    let (width, height) = measure(label, 120.0);
    assert!(height >= 2.0 * line, "{height} for one line of {line}");
    assert_eq!(width, 120.0);
}
