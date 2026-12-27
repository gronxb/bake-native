//! The inserted ellipsis as Blink sets it up (`LineTruncator::SetupEllipsis`): U+2026 when the
//! primary font has it, "..." otherwise, shaped without letter-spacing, its width rounded up to
//! the layout unit.

use bake_text::{FixedBackend, FontMetrics, LineBox, PaintTarget, Paragraph, ShapeRun, Shaped, TextBackend, TextStyle, ellipsis};

/// `FixedBackend` whose primary font lacks U+2026.
struct NoEllipsisGlyph;

impl TextBackend for NoEllipsisGlyph {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        FixedBackend.shape(text, runs)
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn draw(&self, paragraph: &Paragraph, lines: &[LineBox], origin: (f64, f64), target: PaintTarget) {
        FixedBackend.draw(paragraph, lines, origin, target)
    }
    fn primary_has_char(&self, _: &TextStyle, c: char) -> bool {
        c != '\u{2026}'
    }
}

#[test]
fn primary_font_with_the_glyph_inserts_u2026() {
    let style = TextStyle { font_size: 16.0, ..Default::default() };
    assert_eq!(ellipsis(&FixedBackend, &style), ("\u{2026}", 8.0));
}

#[test]
fn primary_font_without_the_glyph_inserts_three_dots() {
    let style = TextStyle { font_size: 16.0, ..Default::default() };
    assert_eq!(ellipsis(&NoEllipsisGlyph, &style), ("...", 24.0));
}

#[test]
fn width_rounds_up_to_the_layout_unit_without_letter_spacing() {
    // 0.5em at 10.01px = 5.005px: the next 1/64 up is 5.015625.
    let style = TextStyle { font_size: 10.01, letter_spacing: 3.0, ..Default::default() };
    assert_eq!(ellipsis(&FixedBackend, &style).1, 321.0 / 64.0);
    // 640.64 units of 1/64 device px at scale 2.
    assert_eq!(ellipsis(&FixedBackend, &TextStyle { scale: 2.0, ..style }).1, 641.0 / 128.0);
}

// The Apple backend (CoreText, `BakeTextCoreText`) is reached through the C callbacks: the
// inserted ellipsis must arrive there marked (`BakeTextStyle::ellipsis`), both when the core
// measures it and when a host lays out the runs it was sent (`RunFlags::ELLIPSIS`).
mod callbacks {
    use bake_text::ffi::*;
    use bake_text::{TextStyle, ellipsis};
    use std::ffi::c_void;

    /// Advance per UTF-16 unit: 7 in a run marked as the inserted ellipsis, 10 otherwise.
    unsafe extern "C" fn shape(_: *mut c_void, _: *const u16, length: usize, runs: *const BakeTextRun, count: usize, out: *mut f64, _base_rtl: u8) -> *mut c_void {
        let out = unsafe { std::slice::from_raw_parts_mut(out, length) };
        out.fill(10.0);
        for r in unsafe { std::slice::from_raw_parts(runs, count) } {
            if r.style.ellipsis != 0 {
                out[r.start..r.start + r.length].fill(7.0);
            }
        }
        std::ptr::null_mut()
    }
    unsafe extern "C" fn metrics(_: *mut c_void, s: *const BakeTextStyle, out: *mut BakeTextFontMetrics) {
        let size = unsafe { (*s).font_size };
        unsafe { *out = BakeTextFontMetrics { ascent: size, descent: 0.0, leading: 0.0, normal_line_height: size, space_advance: 10.0, x_height: 0.0 } };
    }
    unsafe extern "C" fn breaks(_: *mut c_void, _: *const u16, _: usize, _: *mut usize, _: usize) -> usize {
        0
    }
    unsafe extern "C" fn draw(_: *mut c_void, _: *mut c_void, _: *const BakeTextLine, _: usize, _: f64, _: f64, _: *mut c_void) {}
    unsafe extern "C" fn release(_: *mut c_void, _: *mut c_void) {}

    fn callbacks() -> BakeTextCallbacks {
        BakeTextCallbacks { context: std::ptr::null_mut(), font_metrics: metrics, shape, line_width: None, line_breaks: breaks, draw, release }
    }

    #[test]
    fn the_core_measures_the_ellipsis_through_the_callbacks_marked() {
        let backend = unsafe { CallbackBackend::new(callbacks()) };
        let style = TextStyle { font_size: 16.0, ..Default::default() };
        assert_eq!(ellipsis(&backend, &style), ("\u{2026}", 7.0));
    }

    #[test]
    fn a_host_run_marked_as_the_ellipsis_reaches_the_callbacks_marked() {
        unsafe { bake_text_install_callbacks(&callbacks()) };
        let text: Vec<u16> = "ab\u{2026}".encode_utf16().collect();
        let style = |ellipsis| BakeTextStyle {
            families: std::ptr::null(),
            family_count: 0,
            font_size: 16.0,
            letter_spacing: 0.0,
            color: [0.0, 0.0, 0.0, 1.0],
            font_weight: 400,
            italic: 0,
            underline: 0,
            line_through: 0,
            ellipsis,
            no_synthesis: 0,
        };
        let runs = [BakeTextRun { start: 0, length: 2, style: style(0) }, BakeTextRun { start: 2, length: 1, style: style(1) }];
        let block = BakeTextBlock { style: style(0), line_height: 0.0, line_height_kind: BAKE_TEXT_LINE_HEIGHT_NORMAL, white_space: 1, text_align: 0, word_break: 0, overflow_wrap: 0, direction: 0 };
        let layout = unsafe { bake_text_layout_new(text.as_ptr(), text.len(), runs.as_ptr(), runs.len(), &block) };
        assert!(!layout.is_null());
        let (mut w, mut h) = (0.0, 0.0);
        unsafe { bake_text_layout_measure(layout, 1000.0, &mut w, &mut h) };
        unsafe { bake_text_layout_free(layout) };
        assert_eq!(w, 27.0);
    }
}
