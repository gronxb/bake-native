use super::*;
use std::sync::Mutex;

#[test]
fn resolve_bake_text_families_deduplicates_default_and_falls_back_to_system_ui() {
    assert_eq!(
        resolve_bake_text_families(&[], None).as_slice(),
        &["system-ui"]
    );
    assert_eq!(
        resolve_bake_text_families(&["inter".into()], Some("Inter")).as_slice(),
        &["inter"]
    );
    assert_eq!(
        resolve_bake_text_families(&["".into(), "Mono".into()], Some("Sans")).as_slice(),
        &["Mono", "Sans"]
    );
}

#[test]
fn bake_text_helpers_measure_wrap_and_rasterize_straight_bgra_with_synthesis_flags() {
    struct RecordingBackend {
        seen_synth: Mutex<Vec<(bool, bool)>>,
        seen_fvn: Mutex<Vec<u8>>,
        seen_runs: Mutex<Vec<Vec<(usize, usize, bool)>>>,
        seen_origins: Mutex<Vec<(f64, f64)>>,
        seen_mask_colors: Mutex<Vec<[f64; 4]>>,
    }

    impl bake_text::TextBackend for RecordingBackend {
        fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
            bake_text::FontMetrics {
                ascent: style.font_size * 0.8,
                descent: style.font_size * 0.2,
                leading: 0.0,
                normal_line_height: style.font_size,
                space_advance: 6.0,
            }
        }

        fn shape(&self, text: &[u16], runs: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
            if let Some(r) = runs.first() {
                self.seen_synth
                    .lock()
                    .unwrap()
                    .push((r.style.font_synthesis_weight, r.style.font_synthesis_style));
                self.seen_fvn
                    .lock()
                    .unwrap()
                    .push(r.style.font_variant_numeric);
            }
            self.seen_runs.lock().unwrap().push(
                runs.iter()
                    .map(|r| (r.range.start, r.range.end, r.style.ellipsis))
                    .collect(),
            );
            bake_text::Shaped {
                advances: vec![10.0; text.len()],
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
            color: [f64; 4],
        ) -> Option<Vec<bake_text::GlyphMask>> {
            self.seen_origins.lock().unwrap().push(origin);
            self.seen_mask_colors.lock().unwrap().push(color);
            Some(vec![bake_text::GlyphMask {
                left: 2,
                top: -12,
                width: 6,
                height: 8,
                coverage: vec![200u8; 48],
            }])
        }
    }

    let backend = std::sync::Arc::new(RecordingBackend {
        seen_synth: Mutex::new(Vec::new()),
        seen_fvn: Mutex::new(Vec::new()),
        seen_runs: Mutex::new(Vec::new()),
        seen_origins: Mutex::new(Vec::new()),
        seen_mask_colors: Mutex::new(Vec::new()),
    });
    let cache = bake_text::TextCache::new(backend.clone());

    let fams = resolve_bake_text_families(&["Bake Face".into()], Some("Bake Parity Sans"));
    assert_eq!(fams.as_slice(), &["Bake Face", "Bake Parity Sans"]);

    let (asc, desc, lh) = line_metrics_with_backend(
        backend.as_ref(),
        &["Bake Face".into()],
        Some("Bake Parity Sans"),
        20.0,
        600,
        false,
        1.0,
    );
    assert_eq!((asc, desc, lh), (16.0, 4.0, 20.0));

    let tnum_zero = bake_css::FontVariantNumeric::TABULAR_NUMS.bits()
        | bake_css::FontVariantNumeric::SLASHED_ZERO.bits();
    let (w_space, h_space) = measure_wrapped_with_backend(
        &cache,
        "2. ",
        &["Bake Face".into()],
        Some("Bake Parity Sans"),
        20.0,
        400,
        false,
        0,
        240.0,
        0,
        tnum_zero,
        1.0,
    );
    assert_eq!((w_space, h_space), (30.0, 20.0));
    assert_eq!(*backend.seen_fvn.lock().unwrap().last().unwrap(), tnum_zero);

    let (w, h) = measure_wrapped_with_backend(
        &cache,
        "abcdefghij",
        &["Bake Face".into()],
        Some("Bake Parity Sans"),
        20.0,
        400,
        false,
        0,
        40.0,
        1,
        0,
        1.0,
    );
    assert_eq!(w, 40.0);
    assert_eq!(h, 60.0);

    let rl = raster_line_with_backend(
        &cache,
        "Hi",
        true,
        &["Bake Face".into()],
        Some("Bake Parity Sans"),
        20.0,
        600,
        true,
        false,
        false,
        0xFF11_2233,
        0xFF00_0000,
        2.0,
        3,
        0.0,
        false,
        tnum_zero,
    )
    .expect("expected rasterized line");
    assert_eq!(*backend.seen_fvn.lock().unwrap().last().unwrap(), tnum_zero);
    assert_eq!(rl.image.width(), 6);
    assert_eq!(rl.image.height(), 8);
    assert_eq!(rl.offset_x, 1.0);
    assert_eq!(rl.offset_y, -6.0);
    assert_eq!(rl.width, 3.0);
    assert_eq!(rl.height, 4.0);
    assert_eq!(rl.image.get_pixel(0, 0).0, [0x33, 0x22, 0x11, 200]);
    assert_eq!(
        *backend.seen_mask_colors.lock().unwrap().last().unwrap(),
        [0.0, 0.0, 0.0, 1.0]
    );
    assert_eq!(
        *backend.seen_runs.lock().unwrap().last().unwrap(),
        vec![(0, 2, false), (2, 3, true)]
    );
    assert_eq!(
        *backend.seen_synth.lock().unwrap().last().unwrap(),
        (false, false)
    );
    assert_eq!(
        *backend.seen_origins.lock().unwrap().last().unwrap(),
        (0.75, 0.0)
    );
}

#[test]
fn line_metrics_preserves_normal_line_height_with_leading() {
    struct LeadingBackend;
    impl bake_text::TextBackend for LeadingBackend {
        fn font_metrics(&self, _style: &bake_text::TextStyle) -> bake_text::FontMetrics {
            bake_text::FontMetrics {
                ascent: 21.0,
                descent: 5.0,
                leading: 1.0,
                normal_line_height: 27.0,
                space_advance: 6.0,
            }
        }
        fn primary_has_char(&self, _: &bake_text::TextStyle, _: char) -> bool {
            true
        }
        fn shape(&self, utf16: &[u16], _: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
            bake_text::Shaped {
                advances: vec![10.0; utf16.len()],
                paragraph: bake_text::Paragraph::none(),
            }
        }
        fn line_breaks(&self, _: &[u16]) -> Vec<usize> {
            Vec::new()
        }
        fn draw(&self, _: &bake_text::Paragraph, _: &[bake_text::LineBox], _: (f64, f64), _: bake_text::PaintTarget) {}
    }
    let (asc, desc, lh) =
        line_metrics_with_backend(&LeadingBackend, &["Times New Roman".into()], None, 24.0, 700, false, 1.0);
    assert_eq!((asc, desc, lh), (21.0, 5.0, 27.0));
}

#[test]
fn directed_measure_and_raster_forward_rtl_and_trim_aligned_trailing_spaces() {
    struct DirectedBackend {
        seen_rtl: Mutex<Vec<bool>>,
    }
    impl bake_text::TextBackend for DirectedBackend {
        fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
            bake_text::FontMetrics {
                ascent: style.font_size * 0.8,
                descent: style.font_size * 0.2,
                leading: 0.0,
                normal_line_height: style.font_size,
                space_advance: 5.0,
            }
        }
        fn shape(&self, utf16: &[u16], runs: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
            self.shape_directed(utf16, runs, false)
        }
        fn shape_directed(
            &self,
            utf16: &[u16],
            _runs: &[bake_text::ShapeRun<'_>],
            rtl: bool,
        ) -> bake_text::Shaped {
            self.seen_rtl.lock().unwrap().push(rtl);
            let adv = if rtl { 11.0 } else { 9.0 };
            bake_text::Shaped {
                advances: vec![adv; utf16.len()],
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
            _: (f64, f64),
            _: f64,
            _: [f64; 4],
        ) -> Option<Vec<bake_text::GlyphMask>> {
            Some(vec![bake_text::GlyphMask {
                left: 0,
                top: -10,
                width: 4,
                height: 6,
                coverage: vec![255u8; 24],
            }])
        }
    }

    let backend = std::sync::Arc::new(DirectedBackend {
        seen_rtl: Mutex::new(Vec::new()),
    });
    let cache = bake_text::TextCache::new(backend.clone());
    let w_rtl = measure_line_width_directed_with_backend(
        &cache,
        "שלום",
        &["system-ui".into()],
        None,
        16.0,
        400,
        false,
        0,
        1.0,
        true,
    );
    assert_eq!(w_rtl, 44.0);
    let rl = raster_line_with_backend(
        &cache,
        "שלום",
        false,
        &["system-ui".into()],
        None,
        16.0,
        400,
        false,
        true,
        true,
        0xFF00_0000,
        0xFF00_0000,
        1.0,
        0,
        0.0,
        true,
        0,
    )
    .expect("RTL rasterized line");
    assert_eq!(rl.advance, 44.0);
    assert_eq!(*backend.seen_rtl.lock().unwrap(), vec![true]);

    // Trailing spaces are trimmed for RTL lines without ellipsis (all alignments when spaces
    // collapse, and center/right when spaces are preserved to match `align_str`).
    assert_eq!(line_paint_slice("שלום  ", 2, false, false, true), "שלום");
    assert_eq!(line_paint_slice("שלום  ", 1, false, false, true), "שלום");
    assert_eq!(line_paint_slice("שלום  ", 0, false, false, true), "שלום");
    assert_eq!(line_paint_slice("שלום  ", 0, false, true, true), "שלום  ");
    assert_eq!(line_paint_slice("שלום  ", 2, false, true, true), "שלום");
    assert_eq!(line_paint_slice("שלום  ", 2, true, false, true), "שלום  ");
    assert_eq!(line_paint_slice("Hello ", 2, false, false, false), "Hello ");
}

#[cfg(windows)]
#[test]
fn text_measure_and_mask_share_directwrite_layout_until_eviction() {
    use bake_text::TextCache;
    let cache = TextCache::new(std::sync::Arc::new(bake_text_windows::DirectWriteBackend::new().unwrap()));
    let label = "AV office sample";
    let measure = |width| crate::text_measure::measure_cached(&cache, label, None, 16.0, 400, 0, width, 1.0);
    let scale = 1.0;
    let wide = measure(320.0);
    let paint = |text, size, weight, scale| {
        raster_line_with_backend(
            &cache, text, false, &[], None, size, weight, false, true, true,
            0xff123456, 0xff123456, scale, 1, 0.0, false, 0,
        ).unwrap()
    };
    assert_eq!(cache.stats().misses, 1);
    let image = paint(label, 16.0, 400, scale);
    assert!((wide.0 - image.advance).abs() < 0.016);
    assert_eq!(cache.stats().hits, 1);
    assert_eq!(cache.stats().misses, 1);
    // Width invalidates the line fit. Unbroken glyphs are independent of that fit.
    assert!(measure(48.0).1 > wide.1);
    assert_eq!(cache.stats().misses, 1);
    paint("changed", 16.0, 400, scale);
    paint(label, 17.0, 400, scale);
    paint(label, 16.0, 700, scale);
    paint(label, 16.0, 400, scale + 1.0);
    assert_eq!(cache.stats().misses, 5);
    let held = mask_block(&cache, label, &bake_text::TextStyle::default(), false, false);
    let weak = std::sync::Arc::downgrade(held.layout());
    drop(held);
    cache.clear();
    assert!(weak.upgrade().is_none());
    assert_eq!(cache.stats().entries, 0);
    let misses = cache.stats().misses;
    measure(320.0);
    assert_eq!(cache.stats().misses, misses + 1);
}

/// Where `measure` finds another number of lines for "extraordinary". Its characters are 5px wide.
fn wrong_line_counts(measure: impl Fn(&str, f32) -> f32, expected: &[(f32, usize)]) -> Vec<String> {
    let one = measure("M", f32::INFINITY);
    let count = |width| (measure("extraordinary", width) / one).round() as usize;
    expected.iter().map(|&(width, lines)| (width, count(width), lines))
        .filter(|(_, found, lines)| found != lines)
        .map(|(width, found, lines)| format!("{width}px: {found} lines, not {lines}"))
        .collect()
}

/// A host measures the lines of a text only where a word may be cut (`overflow-wrap: anywhere`). At a width of 0
/// each character has a line of its own, as in Chromium (`docs/design/narrow-text/widths.html`). Only an
/// infinite width is no limit.
const CUT: [(f32, usize); 5] = [(0., 13), (0.3, 13), (0.6, 13), (52., 2), (f32::INFINITY, 1)];

#[test]
fn a_width_of_zero_is_a_limit_for_an_app_font() {
    let cache = bake_text::TextCache::new(std::sync::Arc::new(bake_text::FixedBackend));
    let measure = |text: &str, width| {
        measure_wrapped_with_backend(&cache, text, &["App Face".into()], None, 10., 400, false, 0, width, 0, 0, 1.).1
    };
    let wrong = wrong_line_counts(measure, &CUT);
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// The core knows from the cut that a word is too wide, and `wrap_text_lines` paints the same lines.
#[test]
fn the_default_font_cuts_a_word_that_is_too_wide() {
    let cache = bake_text::TextCache::new(std::sync::Arc::new(bake_text::FixedBackend));
    let measure = |text: &str, width| crate::text_measure::measure_cached(&cache, text, None, 10., 400, 0, width, 1.).1;
    let wrong = wrong_line_counts(measure, &CUT);
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// As the core does it: the width of the text on one step of 1/64 device px, sent back as the box, perhaps far from the
/// left. The painter breaks the same text in a box of two lines, where it has no other slack.
#[test]
fn a_text_in_a_box_of_its_own_width_is_on_one_line_at_every_scale() {
    let cache = bake_text::TextCache::new(std::sync::Arc::new(bake_text::FixedBackend));
    let rule = crate::text_lines::LineRule {
        max_lines: 0, ellipsis: false, preserve_spaces: false, nowrap: false, word_break: 0, letter_spacing: 0.,
    };
    let mut seed = 3_u32;
    let mut below = |end: f64| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(seed >> 8) / f64::from(1 << 24) * end
    };
    let mut wrong = Vec::new();
    for scale in [1., 1.25, 1.5, 2., 2.625, 3.] {
        for i in 0..3000 {
            let (size, text) = ((8. + below(60.)) as f32, ["Mina Kim", "extraordinary", "a b c"][i % 3]);
            let left = (below(4000.) * 64. * scale).round() / 64. / scale;
            let measure = |room| measure_wrapped_with_backend(&cache, text, &[], None, size, 400, false, 0, room, 0, 0, scale);
            let default = |room| crate::text_measure::measure_cached(&cache, text, None, size, 400, 0, room, scale);
            let advance = |s: &str| measure_line_width_with_backend(&cache, s, &[], None, size, 400, false, 0, scale);
            let (own, line) = measure(f32::INFINITY);
            let own = bake_text::snapped_width(own.into(), scale) as f32;
            for room in [own, (left + f64::from(own)) as f32 - left as f32] {
                let drawn = rule.lines(text, [bake_text::host_room(room, scale), 2. * line], line, advance, || 0.).len();
                let lines = [measure(room).1 / line, default(room).1 / default(f32::INFINITY).1, drawn as f32];
                if lines != [1.; 3] {
                    wrong.push(format!("{text} {size}px at {scale}: {room}px wide, {lines:?} lines"));
                }
            }
            let less = (f64::from(own) - 2. / 64. / scale) as f32;
            assert!(measure(less).1 > line, "{text} {size}px at {scale}: two units less has one line");
        }
    }
    assert!(wrong.is_empty(), "{} boxes: {:#?}", wrong.len(), &wrong[..wrong.len().min(8)]);
}
