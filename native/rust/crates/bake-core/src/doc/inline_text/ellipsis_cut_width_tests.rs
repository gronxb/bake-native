//! Where a line that is too long is cut, against Chromium 159.0.8154.6: "The menu is in the middle" in Geist with
//! `white-space: nowrap; text-overflow: ellipsis`, at 1, 2, 2.625 and 3 device px per px.
//!
//! Chromium keeps letters when their width and the width of "…", each rounded up to 1/64 device px, fit the box.
//! In a box 1/64 device px narrower it drops one letter more, also when the text is split into two spans there.
use super::ellipsis::apply_inline_ellipsis;
use super::*;

const TEXT: &str = "The menu is in the middle";
/// The width of the first 1, 2, … 25 letters of `TEXT` in Geist, in 1/1000 of the font size.
const ADVANCES: [f64; 25] = [
    552.0, 1103.0, 1652.0, 1902.0, 2779.0, 3328.0, 3899.0, 4459.0, 4709.0, 4953.0, 5463.0, 5713.0, 5957.0, 6544.0,
    6794.0, 7186.0, 7751.0, 8300.0, 8550.0, 9427.0, 9665.0, 10250.0, 10835.0, 11092.0, 11647.0,
];
const SIGN: f64 = 571.0;

/// Device px per px, font size in device px, letters kept, and the narrowest box in which Chromium keeps them, in
/// steps of 1/64 device px.
const ROWS: [(f64, f64, usize, u32); 14] = [
    (1.0, 12.0, 14, 5465),
    (1.0, 12.0, 18, 6814),
    (1.0, 16.0, 18, 9085),
    (2.0, 24.0, 14, 10930),
    (2.0, 24.0, 18, 13627),
    (2.0, 32.0, 18, 18169),
    (2.625, 31.5, 14, 14345),
    (2.625, 31.5, 18, 17885),
    (2.625, 42.0, 14, 19126),
    (2.625, 42.0, 18, 23846),
    (3.0, 36.0, 14, 16394),
    (3.0, 36.0, 18, 20440),
    (3.0, 48.0, 14, 21859),
    (3.0, 48.0, 18, 27253),
];

/// A width in px, rounded up to 1/64 device px, as Chromium has it.
fn px(advance: f64, size: f64, scale: f64) -> f32 {
    ((advance * size * 64.0 / 1000.0).ceil() / 64.0 / scale) as f32
}

fn piece(text: &str, x: f32, w: f32) -> PaintFragment {
    let bytes = text.len() as u32;
    PaintFragment {
        run: 0,
        text: text.to_owned(),
        frame: Frame { x, y: 0.0, w, h: 20.0 },
        baseline: 16.0,
        ascent: 14.0,
        descent: 4.0,
        utf8_start: 0,
        utf8_end: bytes,
        utf16_start: 0,
        utf16_end: bytes,
        line: 0,
        rtl: false,
        is_ellipsis: false,
    }
}

/// The line in a box of `steps`, whole or in two pieces that meet after `split` letters.
fn shown(scale: f64, size: f64, steps: u32, split: Option<usize>) -> String {
    let width = |letters: usize| px(ADVANCES[letters - 1], size, scale);
    let full = width(TEXT.len());
    let mut pieces = match split {
        None => vec![piece(TEXT, 0.0, full)],
        Some(at) => vec![piece(&TEXT[..at], 0.0, width(at)), piece(&TEXT[at..], width(at), full - width(at))],
    };
    let line = InlineLine { start: 0, end: 0, top: 0.0, height: 20.0, baseline: 16.0, x: 0.0, width: f64::from(full) };
    let content_width = (f64::from(steps) / 64.0 / scale) as f32;
    let cut = apply_inline_ellipsis(
        &mut pieces, &[], &mut Vec::new(), &[], &[None, None], 0, &line, 14.0, 4.0, content_width, false, false, true,
        px(SIGN, size, scale), 0,
        |_, part, _| if TEXT.starts_with(part) { width(part.len()) } else { width(split.unwrap() + part.len()) - width(split.unwrap()) },
    );
    assert!(cut, "SETUP: the text is wider than its box");
    pieces.iter().map(|p| p.text.as_str()).collect()
}

/// One line for each row that differs from Chromium.
fn wrong(narrower: u32, split: bool) -> Vec<String> {
    ROWS.iter()
        .filter_map(|&(scale, size, kept, steps)| {
            let got = shown(scale, size, steps - narrower, split.then_some(kept));
            let want = format!("{}…", &TEXT[..kept - narrower as usize]);
            (got != want).then(|| format!("{size} px at {scale}, {} steps: \"{got}\", Chromium \"{want}\"", steps - narrower))
        })
        .collect()
}

#[test]
fn letters_that_fill_the_box_with_the_sign_stay() {
    assert_eq!(wrong(0, false), Vec::<String>::new());
    assert_eq!(wrong(0, true), Vec::<String>::new());
}

#[test]
fn one_step_less_drops_one_letter() {
    assert_eq!(wrong(1, false), Vec::<String>::new());
}

#[test]
fn one_step_less_drops_one_letter_where_two_pieces_meet() {
    assert_eq!(wrong(1, true), Vec::<String>::new());
}
