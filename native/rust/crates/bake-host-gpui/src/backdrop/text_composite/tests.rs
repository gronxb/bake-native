use super::*;

#[test]
fn bake_text_backend_glyph_mask_blits_onto_backdrop_canvas() {
    struct MockMaskBackend;
    impl bake_text::TextBackend for MockMaskBackend {
        fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
            let s = style.font_size;
            bake_text::FontMetrics {
                ascent: (0.8 * s).round(),
                descent: (0.2 * s).round(),
                leading: 0.0,
                normal_line_height: s.round(),
                space_advance: 0.5 * s,
            }
        }

        fn shape(&self, text: &[u16], _runs: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
            bake_text::Shaped {
                advances: vec![8.0; text.len()],
                paragraph: bake_text::Paragraph::none(),
            }
        }

        fn line_breaks(&self, _text: &[u16]) -> Vec<usize> {
            Vec::new()
        }

        fn draw(
            &self,
            _paragraph: &bake_text::Paragraph,
            _lines: &[bake_text::LineBox],
            _origin: (f64, f64),
            _target: bake_text::PaintTarget,
        ) {
        }

        fn glyph_mask(
            &self,
            _paragraph: &bake_text::Paragraph,
            origin: (f64, f64),
            _scale: f64,
            _color: [f64; 4],
        ) -> Option<Vec<bake_text::GlyphMask>> {
            Some(vec![bake_text::GlyphMask {
                left: origin.0.round() as i32,
                top: origin.1.round() as i32 - 4,
                width: 4,
                height: 4,
                coverage: vec![255u8; 16],
            }])
        }
    }

    let mut canvas = BackdropCanvas::new(0, 0, 32, 32, 0xFFFF_FFFF);
    let sc = canvas.full_scissor();
    let lines = composite_text_with_bake_text(
        &mut canvas,
        &bake_text::TextCache::new(Arc::new(MockMaskBackend)),
        "Hi\nHo",
        &["system-ui".to_owned()],
        10.0,
        400,
        false,
        false,
        false,
        10.0,
        0,
        0,
        false,
        false,
        false,
        0,
        false,
        0,
        0.0,
        4.0,
        6.0,
        24.0,
        12.0,
        false,
        0xFF00_0000,
        0xFF00_0000,
        1.0,
        1.0,
        sc,
    );
    assert_eq!(lines, 2);
    // Baseline = y(6) + ascent(8) = 14 -> mask covers x=[4..8), y=[10..14).
    let dark_off = (11 * 32 + 5) * 4;
    assert_eq!(
        canvas.rgba[dark_off], 0,
        "expected black glyph pixel inside mask"
    );
    let bg_off = (1 * 32 + 1) * 4;
    assert_eq!(
        canvas.rgba[bg_off], 255,
        "expected untouched white backdrop pixel"
    );
}

#[test]
fn bake_text_backend_backdrop_forwards_rtl_and_trims_trailing_spaces() {
    use std::sync::Mutex;

    struct RecordingRtlBackend {
        calls: Mutex<Vec<(String, bool)>>,
    }
    impl bake_text::TextBackend for RecordingRtlBackend {
        fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
            bake_text::FontMetrics {
                ascent: (0.8 * style.font_size).round(),
                descent: (0.2 * style.font_size).round(),
                leading: 0.0,
                normal_line_height: style.font_size.round(),
                space_advance: 4.0,
            }
        }
        fn shape(&self, text: &[u16], runs: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
            self.shape_directed(text, runs, false)
        }
        fn shape_directed(
            &self,
            text: &[u16],
            _runs: &[bake_text::ShapeRun<'_>],
            rtl: bool,
        ) -> bake_text::Shaped {
            let s = String::from_utf16_lossy(text);
            self.calls.lock().unwrap().push((s, rtl));
            bake_text::Shaped {
                advances: vec![6.0; text.len()],
                paragraph: bake_text::Paragraph::none(),
            }
        }
        fn line_breaks(&self, _: &[u16]) -> Vec<usize> {
            Vec::new()
        }
        fn draw(&self, _: &bake_text::Paragraph, _: &[bake_text::LineBox], _: (f64, f64), _: bake_text::PaintTarget) {}
        fn glyph_mask(
            &self,
            _: &bake_text::Paragraph,
            origin: (f64, f64),
            _: f64,
            _: [f64; 4],
        ) -> Option<Vec<bake_text::GlyphMask>> {
            Some(vec![bake_text::GlyphMask {
                left: origin.0.round() as i32,
                top: origin.1.round() as i32 - 4,
                width: 4,
                height: 4,
                coverage: vec![255u8; 16],
            }])
        }
    }

    let backend = Arc::new(RecordingRtlBackend {
        calls: Mutex::new(Vec::new()),
    });
    let mut canvas = BackdropCanvas::new(0, 0, 64, 32, 0xFFFF_FFFF);
    let sc = canvas.full_scissor();
    composite_text_with_bake_text(
        &mut canvas,
        &bake_text::TextCache::new(backend.clone()),
        "שלום ",
        &["system-ui".to_owned()],
        10.0,
        400,
        false,
        false,
        false,
        10.0,
        2, // right-aligned (RTL start)
        0,
        false,
        true, // preserve_spaces so trailing space reaches paint
        false,
        0,
        true, // rtl
        0,    // font_variant_numeric
        0.0,
        0.0,
        4.0,
        48.0,
        12.0,
        false,
        0xFF00_0000,
        0xFF00_0000,
        1.0,
        1.0,
        sc,
    );
    let calls = backend.calls.lock().unwrap();
    assert_eq!(
        *calls,
        vec![
            ("שלום ".to_owned(), true),
            ("שלום".to_owned(), true),
        ],
        "wrapping shapes the whole RTL line, alignment and paint share its trimmed slice",
    );
}

/// CSS Inline 3: the first line starts at the top of the content box, however high the box is.
#[test]
fn one_line_stays_at_the_top_of_a_stretched_box() {
    use std::sync::Mutex;

    struct BaselineBackend(Mutex<Vec<f64>>);
    impl bake_text::TextBackend for BaselineBackend {
        fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
            bake_text::FontMetrics {
                ascent: (0.8 * style.font_size).round(),
                descent: (0.2 * style.font_size).round(),
                leading: 0.0,
                normal_line_height: style.font_size.round(),
                space_advance: 4.0,
            }
        }
        fn shape(&self, text: &[u16], _: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
            bake_text::Shaped {
                advances: vec![6.0; text.len()],
                paragraph: bake_text::Paragraph::none(),
            }
        }
        fn line_breaks(&self, _: &[u16]) -> Vec<usize> {
            Vec::new()
        }
        fn draw(&self, _: &bake_text::Paragraph, _: &[bake_text::LineBox], _: (f64, f64), _: bake_text::PaintTarget) {}
        fn glyph_mask(
            &self,
            _: &bake_text::Paragraph,
            origin: (f64, f64),
            _: f64,
            _: [f64; 4],
        ) -> Option<Vec<bake_text::GlyphMask>> {
            self.0.lock().unwrap().push(origin.1);
            Some(Vec::new())
        }
    }

    // The line box is 20 high with 5 above the text: 6 + 5 + ascent 8. `normal` has nothing above it.
    for (line_height, want) in [(20.0, 19.0), (0.0, 14.0)] {
        for content_h in [20.0, 60.0] {
            for rtl in [false, true] {
                let backend = Arc::new(BaselineBackend(Mutex::new(Vec::new())));
                let mut canvas = BackdropCanvas::new(0, 0, 32, 80, 0xFFFF_FFFF);
                let sc = canvas.full_scissor();
                let lines = composite_text_with_bake_text(
                    &mut canvas,
                    &bake_text::TextCache::new(backend.clone()),
                    "Hi",
                    &["system-ui".to_owned()],
                    10.0,
                    400,
                    false,
                    false,
                    false,
                    line_height,
                    0,
                    0,
                    false,
                    false,
                    false,
                    0,
                    rtl,
                    0,
                    0.0,
                    4.0,
                    6.0,
                    24.0,
                    content_h,
                    false,
                    0xFF00_0000,
                    0xFF00_0000,
                    1.0,
                    1.0,
                    sc,
                );
                assert_eq!(lines, 1);
                assert_eq!(*backend.0.lock().unwrap(), [want], "{line_height} in {content_h}, rtl {rtl}");
            }
        }
    }
}

/// Light text at 0.45 over a dark page: (its own color, the color it is painted in).
const LIGHT: u32 = 0xFFF4_EEE8;
const FADED: u32 = 0xFF84_8486;

/// "Hi" on a black canvas of 32 x 32 px.
fn hi(cache: &bake_text::TextCache, families: &[&str], paint: u32, ink: u32) -> Vec<u8> {
    let mut canvas = BackdropCanvas::new(0, 0, 32, 32, 0xFF00_0000);
    let scissor = canvas.full_scissor();
    let families: Vec<_> = families.iter().map(|f| f.to_string()).collect();
    let lines = composite_text_with_bake_text(
        &mut canvas, cache, "Hi", &families, 14.0, 400, false, false, false, 20.0, 0, 0, false, false, false, 0, false,
        0, 0.0, 4.0, 4.0, 28.0, 24.0, false, paint, ink, 1.0, 1.0, scissor,
    );
    assert_eq!(lines, 1);
    canvas.rgba
}

/// Behind a blur, too, the edges of a faded text are those of its own color and its pixels have the mixed one.
#[test]
fn the_mask_behind_a_blur_gets_the_ink_and_the_canvas_the_painted_color() {
    struct Backend(std::sync::Mutex<Vec<[f64; 4]>>);
    impl bake_text::TextBackend for Backend {
        fn font_metrics(&self, _: &bake_text::TextStyle) -> bake_text::FontMetrics {
            bake_text::FontMetrics { ascent: 11.0, descent: 3.0, leading: 0.0, normal_line_height: 14.0, space_advance: 4.0 }
        }
        fn shape(&self, text: &[u16], _: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
            bake_text::Shaped { advances: vec![8.0; text.len()], paragraph: bake_text::Paragraph::none() }
        }
        fn line_breaks(&self, _: &[u16]) -> Vec<usize> {
            Vec::new()
        }
        fn draw(&self, _: &bake_text::Paragraph, _: &[bake_text::LineBox], _: (f64, f64), _: bake_text::PaintTarget) {}
        fn glyph_mask(
            &self, _: &bake_text::Paragraph, _: (f64, f64), _: f64, color: [f64; 4],
        ) -> Option<Vec<bake_text::GlyphMask>> {
            self.0.lock().unwrap().push(color);
            Some(vec![bake_text::GlyphMask { left: 0, top: 0, width: 1, height: 1, coverage: vec![255] }])
        }
    }
    let backend = Arc::new(Backend(Default::default()));
    let cache = bake_text::TextCache::new(backend.clone());
    for paint in [LIGHT, FADED] {
        let pixels = hi(&cache, &["system-ui"], paint, LIGHT);
        assert_eq!(pixels[..3], paint.to_be_bytes()[1..]);
        let [r, g, b, a] = backend.0.lock().unwrap().pop().unwrap().map(|c| (c * 255.0).round() as u32);
        assert_eq!((a << 24) | (r << 16) | (g << 8) | b, LIGHT, "painted in {paint:08x}");
    }
}

/// The same with the masks of DirectWrite. White paint on black: the pixels are the coverage.
#[cfg(windows)]
#[test]
fn the_edges_of_directwrite_behind_a_blur_follow_the_ink() {
    let cache = bake_text::TextCache::new(Arc::new(bake_text_windows::DirectWriteBackend::new().unwrap()));
    let coverage = |ink| hi(&cache, &["Segoe UI"], 0xFFFF_FFFF, ink);
    assert!(coverage(LIGHT) == coverage(0xFFFF_FFFF), "both are in the lightest of the eight steps");
    assert!(coverage(LIGHT) != coverage(FADED), "the ink has to matter");
}
