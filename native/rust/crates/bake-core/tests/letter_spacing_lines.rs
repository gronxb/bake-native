//! The host measures a text without its `letter-spacing`, and the core adds it. These are the lines of Chromium
//! 159.0.8154.6 at 16px, headless on Windows: "Malgun Gothic" for the Korean text and "Geist Mono" for the Latin one.
//! The host here has their advances and breaks as they do: after a space, and between two Hangul syllables.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use std::{cell::RefCell, ffi::c_void, ptr::null_mut};
use support::{MockDoc, mock_doc};

const LINE: f32 = 20.0;
const KOREAN: &str = "다람쥐 헌 쳇바퀴에 타고파 오늘 저녁에는 새로 생긴";
const KOREAN_TWO: &str = "다람쥐\n헌 쳇바퀴에 타고파 오늘 저녁에는 새로 생긴";
const LATIN: &str = "the quick brown fox jumps over a lazy";
const LATIN_TWO: &str = "the\nquick brown fox jumps over a lazy";

thread_local!(static ROOMS: RefCell<Vec<f32>> = const { RefCell::new(vec![]) });

fn hangul(c: char) -> bool {
    ('가'..='힣').contains(&c)
}

fn font(text: &str, max_lines: u8, room: f32) -> (f32, f32) {
    if text != "Ag" {
        ROOMS.with_borrow_mut(|rooms| rooms.push(room));
    }
    let korean = text.contains(hangul);
    let advance = |c: char| match c {
        c if hangul(c) => 16.0,
        ' ' if korean => 5.625,
        _ => 9.601_562_5,
    };
    let (mut lines, mut widest) = (0u8, 0.0f32);
    for line in text.split('\n') {
        let (mut rest, mut x) = (line, 0.0);
        lines += 1;
        while let Some(first) = rest.chars().next() {
            let end = match first {
                c if c == ' ' || hangul(c) => c.len_utf8(),
                _ => rest.find(|c| c == ' ' || hangul(c)).unwrap_or(rest.len()),
            };
            let (piece, after) = rest.split_at(end);
            let width: f32 = piece.chars().map(advance).sum();
            if first != ' ' && x > 0.0 && x + width > room {
                lines += 1;
                x = 0.0;
            }
            x += width;
            widest = widest.max(x);
            rest = after;
        }
    }
    if max_lines > 0 {
        lines = lines.min(max_lines);
    }
    (widest.min(room), f32::from(lines) * LINE)
}

unsafe extern "C" fn system_font(
    _: *mut c_void, text: *const u8, len: usize, _: f32, _: u16, max_lines: u8, room: f32, w: *mut f32, h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
    (*w, *h) = font(text, max_lines, room);
}

/// One text in a document. With `own`, its font is one of the app.
unsafe fn laid_out(value: &str, own: bool, class: &str, style: &str) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet("body { margin: 0 } .one { -webkit-line-clamp: 1; overflow: hidden }");
    doc.hooks_mut().measure_text = Some(system_font);
    doc.styled_measure = Some(|_, _, text, _, _, _, max_lines, room, _, _| Some(font(text, max_lines, room)));
    let node = doc.create_node(Tag::Text);
    let family = if own { "font-family: Own; " } else { "" };
    doc.set_attr(node, "style", Some(&format!("display: block; font-size: 16px; white-space: pre-wrap; {family}{style}")));
    doc.set_class_list(node, class);
    let root = doc.root;
    doc.insert_node(root, node, null_mut());
    doc.set_text(node, value);
    ROOMS.with_borrow_mut(Vec::clear);
    doc.commit(800., 900.);
    (doc, node)
}

/// (text, spacing, width of the box, lines in Chromium)
const LINES: [(&str, f32, u32, u32); 18] = [
    ("다람쥐 헌", 1.0, 74, 2),
    ("다람쥐 헌", 1.0, 81, 1),
    ("the quick", 1.0, 88, 2),
    ("the quick", 1.0, 102, 1),
    (KOREAN, 1.0, 74, 7),
    (KOREAN, 1.0, 102, 5),
    (KOREAN, 2.0, 88, 6),
    (KOREAN, -1.0, 102, 4),
    (KOREAN, -0.5, 60, 7),
    (KOREAN_TWO, 1.0, 109, 5),
    (KOREAN_TWO, -1.0, 88, 5),
    (LATIN, 1.0, 88, 7),
    (LATIN, 1.0, 102, 5),
    (LATIN, 2.0, 95, 7),
    (LATIN, -1.0, 60, 7),
    (LATIN, -0.5, 88, 5),
    (LATIN_TWO, 1.0, 109, 5),
    (LATIN_TWO, -1.0, 74, 7),
];

unsafe fn other_lines_than_chromium(own: bool) -> Vec<String> {
    let mut wrong = vec![];
    for (value, spacing, width, lines) in LINES {
        let (doc, node) = laid_out(value, own, "", &format!("letter-spacing: {spacing}px; width: {width}px"));
        let box_h = (*node).applied.frame.unwrap().h;
        let counted = doc.text_lines(node);
        if box_h != lines as f32 * LINE || counted != Some(lines) {
            wrong.push(format!("{value:?}, {spacing} px in {width} px: {lines} lines, box for {}, dump {counted:?}", box_h / LINE));
        }
    }
    wrong
}

#[test]
fn a_text_in_a_font_of_the_app_has_the_lines_of_chromium() {
    let wrong = unsafe { other_lines_than_chromium(true) };
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_text_in_the_system_font_has_the_lines_of_chromium() {
    let wrong = unsafe { other_lines_than_chromium(false) };
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// One call for a text that fits and for one without spacing, and one more only for a text that has to break.
#[test]
fn only_a_spaced_text_that_does_not_fit_is_measured_twice() {
    for own in [true, false] {
        for (class, style, calls) in [
            ("", "width: 102px", 1),
            ("", "width: 600px", 1),
            ("", "letter-spacing: 1px; width: 600px", 1),
            ("", "letter-spacing: 1px; width: 102px", 2),
            ("", "letter-spacing: -1px; width: 102px", 2),
            // Cut to one line, it is one line high at every width.
            ("one", "letter-spacing: 1px; width: 102px", 1),
        ] {
            unsafe { laid_out(LATIN, own, class, style) };
            let rooms = ROOMS.with_borrow(Vec::clone);
            assert_eq!(rooms.len(), calls, "own font {own}, {class} {style}: measured for {rooms:?}");
        }
    }
}

/// Each line has the spacing of its own letters. Chromium: 53 px at 1px, five letters of 9.6 px.
#[test]
fn a_box_is_as_wide_as_its_widest_line_with_the_spacing_of_that_line() {
    for own in [true, false] {
        unsafe {
            let (_doc, node) = laid_out("the\nquick", own, "", "letter-spacing: 1px; position: absolute");
            let frame = (*node).applied.frame.unwrap();
            assert!((frame.w - 53.0).abs() < 0.05, "own font {own}: {} px", frame.w);
            assert_eq!(frame.h, 2.0 * LINE, "own font {own}");
        }
    }
}
