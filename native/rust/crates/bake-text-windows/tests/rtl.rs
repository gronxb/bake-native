//! DirectWrite RTL/bidi shaping, glyph-mask, outline, and Direct2D drawing tests on Windows.
#![cfg(windows)]

use std::path::PathBuf;
use std::sync::Arc;

use bake_text::{
    BlockStyle, LineHeight, OutlineVerb, PaintTarget, ShapeRun, TextAlign, TextBackend, TextLayout, TextRun,
    TextStyle, WhiteSpace,
};
use bake_text_windows::{DirectWriteBackend, LineWidthMode};
use windows::Win32::Graphics::Direct2D::Common::*;
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Imaging::*;
use windows::Win32::System::Com::*;
use windows::core::Interface;

fn corpus_font() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf")
}

fn style(size: f64) -> TextStyle {
    TextStyle { font_family: Arc::new(vec!["Bake Corpus Sans".into()]), font_size: size, ..Default::default() }
}

fn utf16(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

fn outline_x_bounds(verbs: &[OutlineVerb]) -> Option<(f64, f64)> {
    let mut min_x = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    for v in verbs {
        let xs: &[f64] = match v {
            OutlineVerb::MoveTo(x, _) | OutlineVerb::LineTo(x, _) => std::slice::from_ref(x),
            OutlineVerb::QuadTo(x1, _, x2, _) => &[*x1, *x2],
            OutlineVerb::CubicTo(x1, _, x2, _, x3, _) => &[*x1, *x2, *x3],
            OutlineVerb::Close => &[],
        };
        for &x in xs {
            min_x = min_x.min(x);
            max_x = max_x.max(x);
        }
    }
    if min_x.is_finite() && max_x.is_finite() { Some((min_x, max_x)) } else { None }
}

fn mask_ink_center_x(masks: &[bake_text::GlyphMask]) -> Vec<f64> {
    masks
        .iter()
        .filter(|m| m.width > 0 && m.height > 0 && m.coverage.iter().any(|&c| c > 0))
        .map(|m| m.left as f64 + m.width as f64 * 0.5)
        .collect()
}

#[test]
fn shape_directed_reorders_mixed_bidi_digits_and_punctuation() {
    let backend = DirectWriteBackend::with_font_files(&[corpus_font()]).unwrap();
    let st = style(24.0);
    // "1 + 8888": narrow '1' vs wide "8888".
    // In LTR: "1" is on the left, "8888" on the right -> mass leans right (center > width / 2).
    // In RTL: UAX #9 places "8888" (level 2) on the visual LEFT and "1" (level 2) on the visual
    // RIGHT around " + " (level 1) -> mass leans left (center < width / 2).
    let text = utf16("1 + 8888");
    let runs = [ShapeRun { range: 0..text.len(), style: &st }];

    let ltr = backend.shape_directed(&text, &runs, false);
    let rtl = backend.shape_directed(&text, &runs, true);
    assert_eq!(ltr.advances.len(), text.len());
    assert_eq!(rtl.advances.len(), text.len());
    let total_w: f64 = rtl.advances.iter().sum();
    assert!(total_w > 40.0, "expected positive advance width, got {total_w}");

    let ltr_masks = backend.glyph_mask(&ltr.paragraph, (0.0, 0.0), 1.0, [0.0, 0.0, 0.0, 1.0]).unwrap();
    let rtl_masks = backend.glyph_mask(&rtl.paragraph, (0.0, 0.0), 1.0, [0.0, 0.0, 0.0, 1.0]).unwrap();

    // Weighted ink centroid across all masks shifts from right-heavy (LTR) to left-heavy (RTL).
    let weighted_x = |masks: &[bake_text::GlyphMask]| -> f64 {
        let mut num = 0.0f64;
        let mut den = 0.0f64;
        for m in masks {
            for y in 0..m.height {
                for x in 0..m.width {
                    let cov = m.coverage[(y * m.width + x) as usize] as f64;
                    num += cov * (m.left as f64 + x as f64 + 0.5);
                    den += cov;
                }
            }
        }
        assert!(den > 0.0, "expected visible glyph coverage");
        num / den
    };
    let cx_ltr = weighted_x(&ltr_masks);
    let cx_rtl = weighted_x(&rtl_masks);
    assert!(
        cx_ltr > cx_rtl + 8.0,
        "expected RTL bidi reordering of \"1 + 8888\" to shift heavy \"8888\" leftward: cx_ltr={cx_ltr:.2}, cx_rtl={cx_rtl:.2}",
    );

    // Outlines must also be non-empty and span the run width in both directions.
    let rtl_outline = backend.outline(&rtl.paragraph).unwrap();
    let (min_x, max_x) = outline_x_bounds(&rtl_outline).expect("RTL outline verbs");
    assert!(max_x - min_x > total_w * 0.5, "RTL outline too narrow: {min_x}..{max_x} vs {total_w}");
}

#[test]
fn shape_directed_mirrors_brackets_in_rtl() {
    let backend = DirectWriteBackend::with_font_files(&[corpus_font()]).unwrap();
    let st = style(32.0);
    let open = utf16("(");
    let close = utf16(")");
    let open_run = [ShapeRun { range: 0..1, style: &st }];

    let ltr_open = backend.shape_directed(&open, &open_run, false);
    let rtl_open = backend.shape_directed(&open, &open_run, true);
    let ltr_close = backend.shape_directed(&close, &open_run, false);

    let o_ltr_open = backend.outline(&ltr_open.paragraph).expect("LTR '(' outline");
    let o_rtl_open = backend.outline(&rtl_open.paragraph).expect("RTL '(' outline");
    let o_ltr_close = backend.outline(&ltr_close.paragraph).expect("LTR ')' outline");

    let outlines_close = |a: &[OutlineVerb], b: &[OutlineVerb]| -> bool {
        if a.len() != b.len() {
            return false;
        }
        let eq = |u: f64, v: f64| (u - v).abs() < 1e-2;
        a.iter().zip(b.iter()).all(|(va, vb)| match (va, vb) {
            (OutlineVerb::MoveTo(x1, y1), OutlineVerb::MoveTo(x2, y2))
            | (OutlineVerb::LineTo(x1, y1), OutlineVerb::LineTo(x2, y2)) => eq(*x1, *x2) && eq(*y1, *y2),
            (OutlineVerb::QuadTo(ax1, ay1, ax2, ay2), OutlineVerb::QuadTo(bx1, by1, bx2, by2)) => {
                eq(*ax1, *bx1) && eq(*ay1, *by1) && eq(*ax2, *bx2) && eq(*ay2, *by2)
            }
            (
                OutlineVerb::CubicTo(ax1, ay1, ax2, ay2, ax3, ay3),
                OutlineVerb::CubicTo(bx1, by1, bx2, by2, bx3, by3),
            ) => {
                eq(*ax1, *bx1)
                    && eq(*ay1, *by1)
                    && eq(*ax2, *bx2)
                    && eq(*ay2, *by2)
                    && eq(*ax3, *bx3)
                    && eq(*ay3, *by3)
            }
            (OutlineVerb::Close, OutlineVerb::Close) => true,
            _ => false,
        })
    };

    assert!(
        !outlines_close(&o_rtl_open, &o_ltr_open),
        "'(' in RTL must mirror to ')' glyph rather than staying LTR '('",
    );
    assert!(
        outlines_close(&o_rtl_open, &o_ltr_close),
        "'(' in RTL must produce the exact mirrored ')' glyph outline",
    );

    // Also verify coverage masks mirror (distinct from LTR '(' and matching ')' bounds/mass).
    let m_ltr_open = backend.glyph_mask(&ltr_open.paragraph, (0.0, 0.0), 1.0, [0.0, 0.0, 0.0, 1.0]).unwrap();
    let m_rtl_open = backend.glyph_mask(&rtl_open.paragraph, (0.0, 0.0), 1.0, [0.0, 0.0, 0.0, 1.0]).unwrap();
    let m_ltr_close = backend.glyph_mask(&ltr_close.paragraph, (0.0, 0.0), 1.0, [0.0, 0.0, 0.0, 1.0]).unwrap();
    assert_ne!(m_rtl_open[0].coverage, m_ltr_open[0].coverage);
    assert_eq!(m_rtl_open[0].width, m_ltr_close[0].width);
    assert_eq!(m_rtl_open[0].height, m_ltr_close[0].height);
}

#[test]
fn shape_directed_handles_hebrew_and_arabic_mixed_with_latin() {
    let backend = DirectWriteBackend::new().unwrap();
    let st = TextStyle { font_size: 20.0, ..Default::default() };
    for sample in ["שלום עולם", "مرحبا بالعالم", "שלום Hello 123", "مرحبا World 42", "שלום 👋 123"] {
        let units = utf16(sample);
        let runs = [ShapeRun { range: 0..units.len(), style: &st }];
        let shaped = backend.shape_directed(&units, &runs, true);
        assert_eq!(shaped.advances.len(), units.len(), "sample: {sample}");
        let total: f64 = shaped.advances.iter().sum();
        assert!(total > 20.0, "expected non-zero width for {sample}, got {total}");
        let masks = backend.glyph_mask(&shaped.paragraph, (0.0, 0.0), 1.0, [0.0, 0.0, 0.0, 1.0]).unwrap();
        assert!(
            !mask_ink_center_x(&masks).is_empty(),
            "expected non-empty glyph masks for RTL sample {sample}",
        );
    }
}

#[test]
fn rtl_trailing_spaces_apply_uax9_l1_in_glyph_mask() {
    let backend = DirectWriteBackend::with_font_files(&[corpus_font()]).unwrap();
    let st = style(20.0);
    let plain = utf16("Hello");
    let padded = utf16("Hello   ");
    let plain_shaped = backend.shape_directed(&plain, &[ShapeRun { range: 0..plain.len(), style: &st }], true);
    let padded_shaped = backend.shape_directed(&padded, &[ShapeRun { range: 0..padded.len(), style: &st }], true);

    let m_plain = backend.glyph_mask(&plain_shaped.paragraph, (0.0, 0.0), 1.0, [0.0, 0.0, 0.0, 1.0]).unwrap();
    let m_padded = backend.glyph_mask(&padded_shaped.paragraph, (0.0, 0.0), 1.0, [0.0, 0.0, 0.0, 1.0]).unwrap();

    let plain_left = m_plain.iter().filter(|m| m.width > 0).map(|m| m.left).min().unwrap();
    let padded_left = m_padded.iter().filter(|m| m.width > 0).map(|m| m.left).min().unwrap();
    let spaces_w: f64 = padded_shaped.advances[5..8].iter().sum();
    assert!(spaces_w > 5.0);
    assert!(
        (padded_left - plain_left) as f64 >= spaces_w - 2.0,
        "UAX #9 L1 must place trailing spaces at visual left of RTL line: plain_left={plain_left}, padded_left={padded_left}, spaces_w={spaces_w:.2}",
    );
}

/// The parts of a line, drawn one by one, are the line: each glyph once and in its place.
#[test]
fn the_parts_of_a_line_are_drawn_where_the_line_has_them() {
    let backend = DirectWriteBackend::with_font_files(&[corpus_font()]).unwrap();
    let arabic = TextStyle { font_family: Arc::new(vec!["Segoe UI".into()]), font_size: 40., ..Default::default() };
    let size = (240usize, 80usize);
    let paint = |masks: Vec<bake_text::GlyphMask>, onto: &mut Vec<u32>| {
        for m in masks {
            for y in 0..m.height as usize {
                for x in 0..m.width as usize {
                    let at = (m.top as i64 + y as i64 + 50) as usize * size.0 + (m.left as i64 + x as i64 + 20) as usize;
                    onto[at] += m.coverage[y * m.width as usize + x] as u32;
                }
            }
        }
    };
    for (text, style, rtl) in [("Hello", style(40.), false), ("\u{645}\u{62D}\u{645}\u{62F}", arabic, true)] {
        let units = utf16(text);
        let shaped = backend.shape_directed(&units, &[ShapeRun { range: 0..units.len(), style: &style }], rtl);
        let black = [0.0, 0.0, 0.0, 1.0];
        let mut whole = vec![0u32; size.0 * size.1];
        paint(backend.glyph_mask(&shaped.paragraph, (0.0, 0.0), 1.0, black).unwrap(), &mut whole);
        assert!(whole.iter().any(|&c| c > 0), "SETUP: {text} is drawn");
        for cut in 1..units.len() {
            let mut parts = vec![0u32; size.0 * size.1];
            for part in [0..cut, cut..units.len()] {
                let masks = backend.glyph_mask_of(&shaped.paragraph, part, (0.0, 0.0), 1.0, black).unwrap();
                assert!(masks.iter().any(|m| m.coverage.iter().any(|&c| c > 0)), "{text} at {cut}: a part is empty");
                paint(masks, &mut parts);
            }
            // Where two joined letters overlap, the line has the stronger one and the parts have both.
            let off = whole.iter().zip(&parts).filter(|&(&w, &p)| (w > 128) != (p > 128)).count();
            let ink = whole.iter().filter(|&&c| c > 128).count();
            assert!(off * 50 <= ink, "{text} at {cut}: {off} of {ink} pixels differ");
        }
    }
}

#[test]
fn rtl_text_layout_draws_aligned_to_right_edge_in_wic_bitmap() {
    let backend = Arc::new(DirectWriteBackend::with_font_files(&[corpus_font()]).unwrap());
    let mut blk = BlockStyle {
        text: style(20.0),
        line_height: LineHeight::Px(28.0),
        white_space: WhiteSpace::Normal,
        text_align: TextAlign::Start,
        rtl: true,
        ..Default::default()
    };
    let layout_start = TextLayout::new(backend.clone(), vec![TextRun::new("שלום 123", style(20.0))], blk.clone());
    blk.text_align = TextAlign::End;
    let layout_end = TextLayout::new(backend.clone(), vec![TextRun::new("שלום 123", style(20.0))], blk);

    let box_w = 240.0;
    let start_lines = layout_start.line_boxes(box_w);
    let end_lines = layout_end.line_boxes(box_w);
    assert_eq!(start_lines.len(), 1);
    assert_eq!(end_lines.len(), 1);
    assert!(
        start_lines[0].x > box_w * 0.4,
        "RTL text-align: start must align near right edge: x={}",
        start_lines[0].x,
    );
    assert!(end_lines[0].x.abs() < 1.0, "RTL text-align: end must align near left edge: x={}", end_lines[0].x);

    // Verify Direct2D draws visible ink in the right half for `text-align: start` (RTL).
    let w: u32 = 260;
    let h: u32 = 48;
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let wic: IWICImagingFactory = CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).unwrap();
        let bitmap = wic.CreateBitmap(w, h, &GUID_WICPixelFormat32bppPBGRA, WICBitmapCacheOnLoad).unwrap();
        let d2d: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None).unwrap();
        let props = D2D1_RENDER_TARGET_PROPERTIES {
            r#type: D2D1_RENDER_TARGET_TYPE_DEFAULT,
            pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED },
            dpiX: 96.0,
            dpiY: 96.0,
            usage: D2D1_RENDER_TARGET_USAGE_NONE,
            minLevel: D2D1_FEATURE_LEVEL_DEFAULT,
        };
        let rt = d2d.CreateWicBitmapRenderTarget(&bitmap, &props).unwrap();
        rt.BeginDraw();
        rt.Clear(Some(&D2D1_COLOR_F { r: 1.0, g: 1.0, b: 1.0, a: 1.0 }));
        layout_start.draw((10.0, 8.0, box_w, 32.0), PaintTarget(rt.as_raw()));
        rt.EndDraw(None, None).unwrap();

        let stride = w * 4;
        let mut pixels = vec![0u8; (stride * h) as usize];
        bitmap.CopyPixels(std::ptr::null(), stride, &mut pixels).unwrap();
        let ink_in = |x_range: std::ops::Range<u32>| -> usize {
            let mut count = 0;
            for y in 0..h {
                for x in x_range.clone() {
                    let i = (y * stride + x * 4) as usize;
                    if pixels[i] < 245 || pixels[i + 1] < 245 || pixels[i + 2] < 245 {
                        count += 1;
                    }
                }
            }
            count
        };
        assert!(ink_in(130..w) > 30, "expected RTL start-aligned ink in right half of bitmap");
        assert_eq!(ink_in(0..100), 0, "expected no stray ink in left margin of RTL start-aligned line");
    }
}

#[test]
fn text_layout_line_width_mode_handles_rtl_paragraphs() {
    let backend = Arc::new(
        DirectWriteBackend::with_font_files(&[corpus_font()])
            .unwrap()
            .with_line_width_mode(LineWidthMode::TextLayout),
    );
    let units = utf16("שלום 123   ");
    let st = style(18.0);
    let shaped = backend.shape_directed(&units, &[ShapeRun { range: 0..units.len(), style: &st }], true);
    let lw = backend.line_width(&shaped.paragraph, 0, units.len()).expect("TextLayout line_width");
    assert!(lw.typographic > 20.0, "expected positive typographic width, got {}", lw.typographic);
    assert!(
        lw.trailing_whitespace > 5.0,
        "expected trailing whitespace measured on RTL TextLayout, got {}",
        lw.trailing_whitespace,
    );
}

#[test]
fn rtl_multiline_wrapping_and_letter_spacing_shape_and_align() {
    let backend = Arc::new(DirectWriteBackend::with_font_files(&[corpus_font()]).unwrap());
    let spaced = TextStyle { letter_spacing: 2.0, ..style(18.0) };
    let plain = style(18.0);
    let units = utf16("שלום עולם");
    let w_plain: f64 = backend.shape_directed(&units, &[ShapeRun { range: 0..units.len(), style: &plain }], true).advances.iter().sum();
    let w_spaced: f64 = backend.shape_directed(&units, &[ShapeRun { range: 0..units.len(), style: &spaced }], true).advances.iter().sum();
    assert!(
        w_spaced > w_plain + 10.0,
        "expected RTL letter-spacing to widen advances: plain={w_plain:.2}, spaced={w_spaced:.2}",
    );

    let blk = BlockStyle {
        text: style(18.0),
        line_height: LineHeight::Px(24.0),
        white_space: WhiteSpace::Normal,
        text_align: TextAlign::Start,
        rtl: true,
        ..Default::default()
    };
    let layout = TextLayout::new(
        backend,
        vec![TextRun::new("Hello world שלום עולם 12345", style(18.0))],
        blk,
    );
    let box_w = 120.0;
    let lines = layout.line_boxes(box_w);
    assert!(lines.len() >= 2, "expected multi-line RTL wrap at width {box_w}, got {}", lines.len());
    for line in &lines {
        assert!(
            line.x >= -0.5 && line.x + line.width <= box_w + 1.0,
            "RTL wrapped line out of right-aligned bounds: x={}, w={}, box_w={box_w}",
            line.x,
            line.width,
        );
    }
}
