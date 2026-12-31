//! Shape, measure and paint lines using the cached CoreText faces.
use super::*;
use crate::fonts::types::RasterizedLine;
use bake_css::CssFontSmoothing;
use core_graphics::color_space::CGColorSpace;
use core_graphics::context::CGContext;

impl CtFaceCache {
    /// The family of a font that CoreText drew with: the `@font-face` it was made from, or the font's
    /// own name when CoreText took another one for a glyph that no face has.
    unsafe fn family_of(
        &mut self,
        font: CTFontRef,
        runs: &[(String, FontFace)],
        point_size: f32,
        weight: u16,
        font_variant_numeric: u8,
    ) -> String {
        let made_from = runs.iter().find(|(_, face)| {
            self.font_for(face, point_size, weight, font_variant_numeric).is_some_and(|own| unsafe { CFEqual(own, font) != 0 })
        });
        if let Some((_, face)) = made_from {
            return face.rule.family.clone();
        }
        unsafe {
            let name = CTFontCopyFamilyName(font);
            let mut utf8 = [0u8; 256];
            let copied = CFStringGetCString(name, utf8.as_mut_ptr().cast(), utf8.len() as CFIndex, K_CF_STRING_ENCODING_UTF8);
            CFRelease(name);
            let end = utf8.iter().position(|&byte| byte == 0).filter(|_| copied != 0).unwrap_or(0);
            if end == 0 { "unnamed font".to_owned() } else { String::from_utf8_lossy(&utf8[..end]).into_owned() }
        }
    }

    fn build_line(
        &mut self,
        runs: &[(String, FontFace)],
        point_size: f32,
        weight: u16,
        letter_spacing_px: f32,
        rtl: bool,
        font_variant_numeric: u8,
    ) -> Option<CTLineRef> {
        let mut resolved: Vec<(&str, CTFontRef)> = Vec::with_capacity(runs.len());
        for (s, face) in runs {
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
        runs: &[(String, FontFace)],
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
        runs: &[(String, FontFace)],
        font_size: f32,
        weight: u16,
        argb: u32,
        ink_argb: u32,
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
                font: CTFontRef,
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
            let mut alpha = vec![0u8; w * h];
            const ALPHA_ONLY: u32 = 7;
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

            let raw_ctx: CGContextRef =
                std::mem::transmute::<&CGContext, *const CGContextRef>(&ctx).read();
            for r in &drawn {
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
            let fonts = crate::drawn_text::DrawnFonts::from_painter(|names| {
                for r in &drawn {
                    names.push(self.family_of(r.font, runs, font_size * s, weight, font_variant_numeric));
                }
            });
            CFRelease(line);

            let a = ((argb >> 24) & 0xFF) as u8;
            let r_c = ((argb >> 16) & 0xFF) as u8;
            let g_c = ((argb >> 8) & 0xFF) as u8;
            let b_c = (argb & 0xFF) as u8;
            let edges = crate::text_ink::EdgeStrength::new(ink_argb, smoothing);
            let mut pixels = image::RgbaImage::new(w as u32, h as u32);
            for (p, cov) in pixels.pixels_mut().zip(alpha) {
                let cov = edges.coverage(cov);
                *p = image::Rgba([
                    b_c,
                    g_c,
                    r_c,
                    ((u16::from(a) * u16::from(cov) + 127) / 255) as u8,
                ]);
            }
            Some(RasterizedLine {
                fonts,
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
    let runs = vec![("AV office".to_owned(), face.clone())];
    let mut cache = CtFaceCache::default();
    let width = cache.measure_runs_width_directed(&runs, 16.0, 400, false, 0).unwrap();
    let paint = |cache: &mut CtFaceCache, scale| {
        cache.raster_runs(&runs, 16.0, 400, 0xff123456, 0xff123456, CssFontSmoothing::Auto, scale, 0, 0.0, false, 0).unwrap()
    };
    assert_eq!(paint(&mut cache, 1.0).advance, width);
    assert_eq!(cache.shape_count, 1);
    paint(&mut cache, 2.0);
    assert_eq!(cache.shape_count, 2);
}

#[cfg(test)]
fn sample_fonts() -> crate::fonts::AppFontRegistry {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
    let bodies = [
        r#"font-family: "Sample"; src: url("fonts/BakeParitySans-Regular.ttf");"#.to_owned(),
        r#"font-family: "Hebrew"; src: url("fonts/BakeParityHebrew-Regular.ttf");"#.to_owned(),
    ];
    crate::fonts::AppFontRegistry::from_manifest_css(&bodies, &dir)
}

#[cfg(test)]
fn drawn_names(text: &str, families: &[&str]) -> Vec<String> {
    drawn_names_before(text, families, "Wanted")
}

/// The fonts of a line, in an app whose default font is `default`.
#[cfg(test)]
fn drawn_names_before(text: &str, families: &[&str], default: &str) -> Vec<String> {
    let mut fonts = sample_fonts();
    let families: Vec<String> = families.iter().map(|&f| f.to_owned()).collect();
    let line = fonts.raster_line(
        text, false, &families, Some(default), 16.0, 400, false, true, true, 0xff00_0000, 0xff00_0000,
        CssFontSmoothing::Auto, 2.0, 0, 0.0, false, 0,
    );
    line.unwrap().fonts.names().to_vec()
}

/// The style asks for "Wanted", which is not there: the report names the face that drew the line.
#[cfg(test)]
#[test]
fn a_line_names_the_face_that_drew_it_and_not_the_one_the_style_asks_for() {
    assert_eq!(drawn_names("AV office", &["Sample"]), ["Sample"]);
    assert_eq!(drawn_names("AV office", &["Wanted", "Sample"]), ["Sample"]);
}

/// A glyph that no face has is drawn with a font of the system. It is named beside the page's own.
#[cfg(test)]
#[test]
fn a_line_names_the_system_font_that_drew_a_missing_glyph() {
    let names = drawn_names("AV 글", &["Sample"]);
    assert_eq!(names[0], "Sample", "{names:?}");
    assert_eq!(names.len(), 2, "{names:?}");
    assert!(!names[1].is_empty() && names[1] != "Sample", "{names:?}");
}

/// CSS Fonts 4, font matching: a declared font that the list does not name is never used.
#[cfg(test)]
#[test]
fn a_font_that_is_not_named_is_not_used() {
    assert_eq!(drawn_names("אחד", &["Sample", "Hebrew"]), ["Hebrew"], "the control: it is named");
    let names = drawn_names("אחד", &["Sample"]);
    assert!(!names.is_empty() && !names.iter().any(|name| name.contains("Hebrew") && name.contains("Parity")), "{names:?}");
    assert!(!names.contains(&"Hebrew".to_owned()), "{names:?}");
}

/// The app's default font comes after the named ones and before the system's.
#[cfg(test)]
#[test]
fn the_default_font_comes_after_the_named_ones() {
    assert_eq!(drawn_names_before("אחד", &["Sample"], "Hebrew"), ["Hebrew"]);
    assert_eq!(drawn_names_before("AV", &["Sample"], "Hebrew"), ["Sample"]);
    assert_eq!(drawn_names_before("AV אחד", &["Sample"], "Hebrew"), ["Sample", "Hebrew"]);
}

/// The line is measured in the fonts that draw it.
#[cfg(test)]
#[test]
fn a_line_in_the_default_font_has_the_width_of_that_font() {
    let width = |families: &[&str], default: Option<&str>| {
        let families: Vec<String> = families.iter().map(|&f| f.to_owned()).collect();
        sample_fonts().measure_line_width("אחד", &families, default, 16.0, 400, false, 0).unwrap()
    };
    assert_eq!(width(&["Sample"], Some("Hebrew")), width(&["Hebrew"], None));
}

/// As `mac_glyphs`: a text that is painted in a mixed color has the edges of its own color.
#[cfg(test)]
#[test]
fn the_edges_of_a_line_follow_the_ink_and_not_the_painted_color() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
    let css = r#"font-family: "Sample"; src: url("fonts/BakeParitySans-Regular.ttf");"#;
    let mut fonts = crate::fonts::AppFontRegistry::from_manifest_css(&[css.into()], &dir);
    let mut line = |argb, ink| {
        let families = ["Sample".to_owned()];
        let line = fonts.raster_line(
            "Express", false, &families, None, 12.0, 400, false, true, true, argb, ink, CssFontSmoothing::Auto, 2.0, 0,
            0.0, false, 0,
        );
        line.unwrap().image
    };
    let [light, faded, dark] = [0xFFF4_EEE8, 0xFF84_8486, 0xFF29_2D35];
    let alpha = |image: &image::RgbaImage| image.pixels().map(|p| p[3]).collect::<Vec<_>>();
    let (full, mixed) = (line(light, light), line(faded, light));
    assert_eq!(alpha(&full), alpha(&mixed));
    assert_ne!(alpha(&full), alpha(&line(dark, dark)), "the color has to matter here");
    assert!(mixed.pixels().all(|p| p.0[..3] == [0x86, 0x84, 0x84]));
}

/// The first face loads and gives the line its height, but the face that covers the text is missing.
#[cfg(test)]
#[test]
fn text_whose_face_did_not_load_has_no_width_rather_than_zero() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
    let bodies = [
        r#"font-family: "Sample"; src: url("fonts/BakeParitySans-Regular.ttf"); unicode-range: U+20;"#.to_owned(),
        r#"font-family: "Sample"; src: url("fonts/not-there.ttf"); unicode-range: U+21-7E;"#.to_owned(),
    ];
    let mut fonts = crate::fonts::AppFontRegistry::from_manifest_css(&bodies, &dir);
    let mut measure = |text| fonts.measure_wrapped(text, &["Sample".into()], None, 16.0, 400, false, 1, f32::INFINITY, 0, 0);
    assert!(measure(" ").is_some_and(|(w, _)| w > 0.0));
    assert_eq!(measure("x"), None);
}
