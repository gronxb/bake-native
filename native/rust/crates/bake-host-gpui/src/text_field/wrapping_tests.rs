//! Lines that the width of the field ends. The numbers with a place are Chromium 159's for a `<textarea>` in a
//! monospace font, with 6 letters to a line unless it says otherwise.
use super::*;

const SIX: FieldStyle = FieldStyle { width: 60.0, ..WRAPS };

fn ends(at: usize) -> Place {
    Place { at, ends_line: true }
}

fn starts(at: usize) -> Place {
    at.into()
}

fn lines(text: &str, style: FieldStyle) -> Vec<&str> {
    let ranges = wrap(text, style.width, style.word_break, wide);
    ranges.iter().map(|l| &text[l.start..l.end]).collect()
}

const TEXTS: [&str; 12] = [
    "",
    "\n",
    "aaaa bbbb cccc",
    "aaaa   bbbb",
    "abcdefghijklmnop",
    "가나다라마바 사아 자",
    "ab\ncdefghij kl\n",
    "a\tb cdefgh",
    "trailing   ",
    "  leading spaces",
    "x 😀😀😀😀 y\n\n한글 abc 한글",
    "a-b-c-d-e-f-g h",
];

#[test]
fn a_line_ends_after_the_last_word_that_fits_and_keeps_the_spaces() {
    assert_eq!(lines("aaaa bbbb cccc", SIX), ["aaaa ", "bbbb ", "cccc"]);
    assert_eq!(lines("aaaa   bbbb", SIX), ["aaaa   ", "bbbb"]);
    assert_eq!(lines("abcdefghij", SIX), ["abcdef", "ghij"]);
    assert_eq!(lines("가나다라", SIX), ["가나다", "라"]);
    assert_eq!(lines("ab cdefg", FieldStyle { word_break: 1, ..SIX }), ["ab cde", "fg"]);
    assert_eq!(lines("aaaa bbbb\ncc\n", SIX), ["aaaa ", "bbbb", "cc", ""]);
}

#[test]
fn every_byte_is_on_one_line_and_only_line_feeds_are_between() {
    for text in TEXTS {
        for width in [10.0, 25.0, 60.0, 95.0, 1000.0] {
            let lines = wrap(text, width, 0, wide);
            assert_eq!(lines[0].start, 0);
            assert_eq!(lines.last().expect("a line").end, text.len());
            for pair in lines.windows(2) {
                let between = &text[pair[0].end..pair[1].start];
                assert!(between.is_empty() || between == "\n", "{text:?} at {width}: {pair:?}");
            }
        }
    }
}

#[test]
fn a_field_without_a_width_keeps_its_paragraphs() {
    assert_eq!(lines("aaaa bbbb\nc", FieldStyle { width: 0.0, ..SIX }), ["aaaa bbbb", "c"]);
}

#[test]
fn every_place_becomes_a_point_and_the_same_offset_again() {
    for text in TEXTS {
        for align in 0..3 {
            let f = field(text, FieldStyle { align, ..SIX });
            for offset in stops(text) {
                for place in [starts(offset), ends(offset)] {
                    let c = f.caret(place);
                    let back = f.hit(c.x, c.y + 1.0);
                    let on_edge = c.x + c.w >= SIX.width;
                    assert!(back.at == offset || on_edge, "{text:?} align {align} {place:?}: {back:?}");
                    assert_eq!(f.line_of(back), f.line_of(place), "{text:?} align {align} {place:?}");
                }
            }
        }
    }
}

#[test]
fn home_and_end_stay_on_the_drawn_line() {
    let f = field("aaaa bbbb cccc", SIX);
    assert_eq!(f.edge(starts(2), true), ends(5));
    assert_eq!(f.line_of(ends(5)), 0);
    assert_eq!(f.edge(ends(5), false).at, 0);
    assert_eq!(f.edge(starts(5), false).at, 5);
    assert_eq!(f.edge(starts(7), true).at, 10);
    for text in TEXTS {
        let f = field(text, SIX);
        for offset in stops(text) {
            let line = f.line_of(offset);
            for end in [true, false] {
                assert_eq!(f.line_of(f.edge(starts(offset), end)), line, "{text:?} {offset} {end}");
            }
        }
    }
}

#[test]
fn up_and_down_go_by_drawn_lines() {
    let f = field("aaaa bbbb cccc", SIX);
    let x = f.caret(ends(5)).x;
    let down = f.vertical(ends(5), x, true);
    assert_eq!((down, f.line_of(down)), (ends(10), 1));
    assert_eq!(f.vertical(starts(5), 0.0, false).at, 0);
    let f = field("abcdefghij", FieldStyle { width: 40.0, ..WRAPS });
    let end = f.edge(starts(0), true);
    assert_eq!(end, ends(4));
    assert_eq!(f.vertical(end, f.caret(end).x, true), ends(8));
}

#[test]
fn a_click_past_the_end_is_on_the_line_that_was_clicked() {
    let f = field("aaaa bbbb cccc", SIX);
    assert_eq!(f.hit(59.0, 5.0), ends(5));
    let start = f.hit(1.0, 25.0);
    assert_eq!((start.at, f.line_of(start)), (5, 1));
}

#[test]
fn a_selection_over_a_wrap_has_a_box_on_each_line() {
    let f = field("aaaa bbbb", SIX);
    let on = |x, y, w| Some(Rect { x, y, w, h: 20.0 });
    assert_eq!(f.span(0, &(2..7)), on(20.0, 0.0, 30.0));
    assert_eq!(f.span(1, &(2..7)), on(0.0, 20.0, 20.0));
}

#[test]
fn a_wrapped_text_never_moves_sideways() {
    for text in TEXTS {
        let f = field(text, SIX);
        for offset in stops(text) {
            for place in [starts(offset), ends(offset)] {
                assert_eq!(f.reveal(at(500.0, 0.0), place).x, 0.0, "{text:?} {place:?}");
                let c = f.caret(place);
                assert!(c.x >= 0.0 && c.x + c.w <= SIX.width, "{text:?} {place:?}: {c:?}");
            }
        }
        assert_eq!(f.wheel(Scroll::default(), 40.0, 0.0, 0), None);
    }
}

/// ㅎ, 하 and 한 are equally wide.
#[test]
fn a_syllable_without_room_is_composed_on_the_next_line() {
    for end in ["ㅎ", "하", "한"] {
        let text = format!("가나다{end}");
        let f = field(&text, SIX);
        assert_eq!(f.line_text(1), end);
        assert_eq!(f.caret(text.len()), Rect { x: 20.0, y: 20.0, w: CARET_WIDTH, h: 20.0 });
        assert_eq!(f.span(1, &(9..text.len())), Some(Rect { x: 0.0, y: 20.0, w: 20.0, h: 20.0 }));
    }
}

/// The lines after the edit `gone` -> `put`, and how many pieces were measured.
fn edited(text: &str, gone: Range<usize>, put: &str) -> (Vec<FieldLine>, usize) {
    let old = wrap(text, 60.0, 0, wide);
    let new = format!("{}{put}{}", &text[..gone.start], &text[gone.end..]);
    let mut calls = 0;
    let (gone, now) = edit_between(text, &new);
    let lines = rewrap(&old, &new, gone, now, 60.0, 0, |s| {
        calls += 1;
        wide(s)
    });
    assert_eq!(lines, wrap(&new, 60.0, 0, wide), "{text:?} -> {new:?}");
    (lines, calls)
}

#[test]
fn an_edit_gives_the_lines_that_a_new_search_finds() {
    for text in TEXTS {
        let stops: Vec<usize> = stops(text).collect();
        for (i, &from) in stops.iter().enumerate() {
            for &to in &stops[i..] {
                for put in ["", "z", " ", "\n", "한", "aa bb\ncc"] {
                    edited(text, from..to, put);
                }
            }
        }
    }
}

#[test]
fn a_word_that_got_shorter_or_went_lets_the_text_below_come_up() {
    let count = |gone, put| edited("aaaa bbbb cccc", gone, put).0.len();
    assert_eq!(count(5..10, ""), 2);
    assert_eq!(count(1..8, ""), 2);
    // The cut word below pulls a letter up into a line before the edited one.
    assert_eq!(lines("ab cdefghijk", SIX), ["ab ", "cdefgh", "ijk"]);
    assert_eq!(edited("ab cdefghijk", 6..12, "").0.len(), 1);
}

#[test]
fn an_edit_measures_only_its_own_paragraph() {
    let text = "aaaa bbbb cccc\n".repeat(500);
    let at = 15 * 250;
    let one = edited("aaaa bbbb cccc", 5..10, "").1;
    let (lines, calls) = edited(&text, at + 5..at + 10, "");
    assert_eq!(lines.len(), 3 * 499 + 2 + 1);
    assert!(calls <= one + 1, "{calls} for one of 500 paragraphs, {one} for it alone");
}
