use super::*;

/// A letter is 10 wide, a Korean syllable or an emoji 20.
fn wide(s: &str) -> f32 {
    s.chars()
        .map(|c| if c.is_ascii() { 10.0 } else { 20.0 })
        .sum()
}

const FIELD: FieldStyle = FieldStyle {
    width: 100.0,
    height: 60.0,
    line_height: 20.0,
    align: 0,
    multiline: true,
    longest_piece: Some(super::super::Longest { letters: 1000, width: 10_000.0 }),
};
const ONE_LINE: FieldStyle = FieldStyle {
    height: 30.0,
    multiline: false,
    ..FIELD
};

fn field(text: &str, style: FieldStyle) -> FieldLines<'_, fn(&str) -> f32> {
    FieldLines::of(text, style, wide)
}

fn at(x: f32, y: f32) -> Scroll {
    Scroll { x, y }
}

fn stops(text: &str) -> impl Iterator<Item = usize> + '_ {
    text.char_indices().map(|(b, _)| b).chain([text.len()])
}

#[test]
fn line_feeds_break_lines_also_at_both_ends() {
    let ranges = |s| {
        break_at_line_feeds(s)
            .into_iter()
            .map(|l| (l.start, l.end))
            .collect::<Vec<_>>()
    };
    assert_eq!(ranges(""), [(0, 0)]);
    assert_eq!(ranges("ab"), [(0, 2)]);
    assert_eq!(
        ranges("\nab\n\nc\n"),
        [(0, 0), (1, 3), (4, 4), (5, 6), (7, 7)]
    );
}

#[test]
fn the_count_is_of_all_lines_of_the_text_and_not_of_the_visible_ones() {
    let text = "a\nb\nc\nd\ne\n";
    let f = field(text, FIELD);
    assert_eq!((f.visible(at(0.0, 20.0)), f.count()), (1..4, 6));
    assert_eq!(field(text, ONE_LINE).count(), 1);
    assert_eq!(field("", FIELD).count(), 0);
}

#[test]
fn every_offset_becomes_a_point_and_the_same_offset_again() {
    for text in ["", "abc", "ab\n한글 z\n\n😀x\n", "\n\n"] {
        for align in 0..3 {
            let f = field(text, FieldStyle { align, ..FIELD });
            for offset in stops(text) {
                let c = f.caret(offset);
                assert_eq!(
                    f.hit(c.x, c.y + 1.0),
                    offset,
                    "{text:?} align {align} offset {offset}"
                );
            }
        }
    }
}

#[test]
fn a_point_takes_the_nearer_edge_of_a_character() {
    let f = field("a한b", FIELD);
    assert_eq!(
        [4.0, 6.0, 19.0, 21.0, 34.0, 36.0].map(|x| f.hit(x, 5.0)),
        [0, 1, 1, 4, 4, 5]
    );
}

#[test]
fn a_point_outside_the_text_is_on_the_nearest_line() {
    let f = field("ab\ncd", FIELD);
    assert_eq!(f.hit(-50.0, -50.0), 0);
    assert_eq!(
        f.hit(15.0, -50.0),
        2,
        "above: the first line, at the same x"
    );
    assert_eq!(f.hit(500.0, 5.0), 2);
    assert_eq!(f.hit(-5.0, 500.0), 3, "below: the last line");
    assert_eq!(f.hit(500.0, 500.0), 5);
}

#[test]
fn alignment_moves_a_line_that_fits_and_no_other() {
    let x = |text, align| field(text, FieldStyle { align, ..FIELD }).line_x(0);
    assert_eq!([x("ab", 0), x("ab", 1), x("ab", 2)], [0.0, 40.0, 80.0]);
    assert_eq!([x("0123456789a", 1), x("0123456789a", 2)], [0.0, 0.0]);
}

#[test]
fn the_caret_of_a_line_that_fits_stays_inside_the_field() {
    for text in ["", "ab", "0123456789"] {
        let c = field(text, FieldStyle { align: 2, ..FIELD }).caret(text.len());
        assert_eq!(c.x + c.w, 100.0, "{text:?}");
    }
}

#[test]
fn one_line_is_in_the_middle_and_keeps_a_line_feed() {
    let f = field("ab\ncd", ONE_LINE);
    assert_eq!(f.line_text(0), "ab\ncd");
    assert_eq!(
        f.caret(4),
        Rect {
            x: 40.0,
            y: 5.0,
            w: CARET_WIDTH,
            h: 20.0
        }
    );
    assert_eq!(f.hit(41.0, 500.0), 4);
    assert_eq!(f.visible(Scroll::default()), 0..1);
}

#[test]
fn a_selection_has_one_box_on_each_line_with_a_character_of_it() {
    let f = field("ab\n\n한글", FIELD);
    let spans: Vec<_> = (0..3).map(|i| f.span(i, &(1..7))).collect();
    let on = |x, y, w| Some(Rect { x, y, w, h: 20.0 });
    assert_eq!(spans, [on(10.0, 0.0, 10.0), None, on(0.0, 40.0, 20.0)]);
    assert_eq!(f.span(0, &(1..1)), None);
}

#[test]
fn up_and_down_keep_the_x_the_move_began_with() {
    let text = "abcdefgh\nab\n한글한글\nx";
    let f = field(text, FIELD);
    let x = f.caret(6).x;
    let short = f.vertical(6, x, true);
    assert_eq!(short, 11, "the end of the short line");
    let wide = f.vertical(short, x, true);
    assert_eq!(
        &text[..wide],
        "abcdefgh\nab\n한글한",
        "x 60 is after three syllables of 20"
    );
    assert_eq!(f.vertical(wide, x, false), 11);
    assert_eq!(f.vertical(11, x, false), 6);
}

#[test]
fn up_from_the_first_line_is_the_start_and_down_from_the_last_the_end() {
    let f = field("abc\ndef", FIELD);
    assert_eq!(f.vertical(2, 20.0, false), 0);
    assert_eq!(f.vertical(5, 10.0, true), 7);
}

/// The numbers Chromium gives a field 100 wide with 10 wide letters, but for its caret of 1 px.
#[test]
fn a_long_line_scrolls_sideways_only_as_far_as_the_caret_needs() {
    let text = "0123456789abcdef";
    let f = field(text, ONE_LINE);
    assert_eq!(f.reveal(Scroll::default(), 9), Scroll::default());
    let end = f.reveal(Scroll::default(), 16);
    assert_eq!(end, at(61.5, 0.0));
    assert_eq!(f.reveal(end, 7), end, "still in view");
    assert_eq!(f.reveal(end, 4), at(40.0, 0.0), "at the left edge");
    assert_eq!(f.reveal(end, 0), Scroll::default());
}

#[test]
fn a_text_that_got_shorter_takes_the_scroll_back() {
    assert_eq!(
        field("0123456789ab", ONE_LINE).clamp(at(61.5, 0.0), 12),
        at(21.5, 0.0)
    );
    assert_eq!(
        field("012", ONE_LINE).clamp(at(61.5, 0.0), 3),
        Scroll::default()
    );
    assert_eq!(
        field("a\nb\nc\nd", FIELD).clamp(at(0.0, 90.0), 0),
        at(0.0, 20.0)
    );
}

#[test]
fn the_caret_scrolls_lines_into_view_by_the_smallest_step() {
    let text = "a\nb\nc\nd\ne\nf";
    let f = field(text, FIELD);
    let mut scroll = Scroll::default();
    let ys: Vec<f32> = (0..6)
        .map(|line| {
            scroll = f.reveal(scroll, line * 2);
            scroll.y
        })
        .collect();
    assert_eq!(ys, [0.0, 0.0, 0.0, 20.0, 40.0, 60.0]);
    assert_eq!(f.reveal(scroll, 8).y, 60.0);
    assert_eq!(f.reveal(scroll, 2).y, 20.0);
}

#[test]
fn a_revealed_caret_is_in_view_wherever_the_scroll_was() {
    let text = "0123456789abcdef\nab\n\n한글한글한글한글\nx\ny\n0123456789abcdefghij";
    for align in 0..3 {
        let f = field(text, FieldStyle { align, ..FIELD });
        for from in [at(0.0, 0.0), at(500.0, 0.0), at(35.0, 47.0), at(0.0, 500.0)] {
            for offset in stops(text) {
                let (s, c) = (f.reveal(from, offset), f.caret(offset));
                assert!(
                    s.x <= c.x && c.x + c.w <= s.x + 100.0,
                    "{offset} from {from:?}: {s:?} {c:?}"
                );
                assert!(
                    s.y <= c.y && c.y + c.h <= s.y + 60.0,
                    "{offset} from {from:?}: {s:?} {c:?}"
                );
                assert_eq!(f.clamp(s, offset), s, "never past the text");
            }
        }
    }
}

#[test]
fn a_field_lower_than_a_line_shows_the_top_of_the_caret() {
    let f = field(
        "a\nb",
        FieldStyle {
            height: 12.0,
            ..FIELD
        },
    );
    assert_eq!(f.reveal(Scroll::default(), 2).y, 20.0);
}

#[test]
fn only_lines_in_view_are_drawn() {
    let f = field("a\nb\nc\nd\ne\nf", FIELD);
    assert_eq!(f.visible(Scroll::default()), 0..3);
    assert_eq!(f.visible(at(0.0, 10.0)), 0..4, "a half line at each edge");
    assert_eq!(f.visible(at(0.0, 60.0)), 3..6);
    assert_eq!(field("a", FIELD).visible(Scroll::default()), 0..1);
}

#[test]
fn a_long_line_is_drawn_measured_and_clicked_in_the_same_pieces() {
    let text = "abcdefgh".repeat(20);
    let style = FieldStyle {
        longest_piece: Some(super::super::Longest { letters: 8, width: 80.0 }),
        ..ONE_LINE
    };
    let f = FieldLines::of(&text, style, wide);
    assert_eq!(f.caret(20).x, 200.0);
    for x in [0.0, 400.0, 1501.5] {
        let seen = f.visible_pieces(0, at(x, 0.0));
        let last = seen.last().expect("a piece");
        assert!(seen[0].1.x <= x && last.1.x + 80.0 >= (x + 100.0).min(1600.0), "{x}");
        assert!(seen.len() <= 4, "{x}: {} of 20 pieces", seen.len());
        assert!(seen.iter().all(|(_, r)| r.x % 80.0 == 0.0));
    }
    for b in 0..text.len() {
        assert_eq!(f.hit(f.caret(b).x + 4.0, 15.0), b);
    }
}

/// The painter draws a piece from the left edge of its place, so that place is where the piece's first letter is, also
/// for the selection and the line under a composed text.
#[test]
fn a_piece_starts_at_its_first_letter_in_every_alignment() {
    let long = "abcdefgh".repeat(20);
    for text in ["abcdef", "한글 문", "ab שלום", long.as_str()] {
        for align in 0..3 {
            let longest_piece = Some(super::super::Longest { letters: 8, width: 80.0 });
            let f = field(text, FieldStyle { align, longest_piece, ..ONE_LINE });
            let (pieces, mut from) = (f.visible_pieces(0, Scroll::default()), 0);
            assert!(!pieces.is_empty());
            for (piece, place) in pieces {
                let range = from..from + piece.len();
                assert_eq!(&text[range.clone()], piece);
                assert_eq!(place.x, f.caret(from).x, "{text}, align {align}: the caret");
                assert_eq!(Some(place.x), f.span(0, &range).map(|r| r.x), "{text}, align {align}: the selection");
                from = range.end;
            }
            let room = (100.0 - wide(text)).max(0.0);
            assert_eq!(f.line_x(0), [0.0, room * 0.5, room][align as usize], "{text}, align {align}");
        }
    }
}

#[test]
fn the_wheel_moves_the_text_to_its_end_and_then_leaves_the_turn_to_the_page() {
    let f = field("a\nb\nc\nd", FIELD);
    assert_eq!(
        f.wheel(Scroll::default(), 0.0, 15.0, 0),
        Some(at(0.0, 15.0))
    );
    assert_eq!(f.wheel(at(0.0, 15.0), 0.0, 15.0, 0), Some(at(0.0, 20.0)));
    assert_eq!(f.wheel(at(0.0, 20.0), 0.0, 15.0, 0), None);
    assert_eq!(f.wheel(Scroll::default(), 0.0, -15.0, 0), None);
    let one = field("0123456789abcdef", ONE_LINE);
    assert_eq!(
        one.wheel(Scroll::default(), 0.0, 40.0, 0),
        None,
        "one line does not move up"
    );
    assert_eq!(
        one.wheel(at(61.5, 0.0), -40.0, 0.0, 16),
        Some(at(21.5, 0.0))
    );
}

/// The place after a turn is the old one and the turn, within the text. The turn is the page's when the text stands
/// where it would without it.
#[test]
fn a_turn_of_the_wheel_ends_within_the_text_from_any_place_and_measures_the_line_once() {
    let long = "0123456789abcdef";
    for (text, style, far_x, far_y) in [
        (long, ONE_LINE, 61.5, 0.0),
        // The text became shorter: every place but the start is too far now.
        ("abc", ONE_LINE, 0.0, 0.0),
        ("", ONE_LINE, 0.0, 0.0),
        ("a\nb\nc\nd", FIELD, 0.0, 20.0),
        ("a", FIELD, 0.0, 0.0),
        ("a\nb\nc\nd\n0123456789abcdef", FIELD, 61.5, 40.0),
    ] {
        for align in 0..3 {
            let measured = std::cell::Cell::new(0);
            let count = |s: &str| {
                measured.set(measured.get() + 1);
                wide(s)
            };
            let f = FieldLines::of(text, FieldStyle { align, longest_piece: None, ..style }, count);
            let inside = |x: f32, y: f32| at(x.max(0.0).min(far_x), y.max(0.0).min(far_y));
            for x in [0.0, 21.5, 61.5, 500.0, -5.0] {
                for y in [0.0, 5.0, 20.0, 40.0, 500.0, -5.0] {
                    for (dx, dy) in [(0.0, 0.0), (40.0, 0.0), (-40.0, 0.0), (0.0, 15.0), (0.0, -15.0), (-1000.0, 1000.0)] {
                        let (moved, still) = (inside(x + dx, y + dy), inside(x, y));
                        measured.set(0);
                        let turned = f.wheel(at(x, y), dx, dy, text.len());
                        assert_eq!(turned, (moved != still).then_some(moved), "{text:?} from {x}, {y} by {dx}, {dy}");
                        assert_eq!(measured.get(), 1, "{text:?}");
                    }
                }
            }
        }
    }
}

/// ㅎ, 하 and 한 are equally wide, so the text stands still while a syllable at the end is composed.
#[test]
fn a_syllable_composed_at_the_end_of_a_full_field_does_not_move_the_text() {
    let mut scroll = Scroll::default();
    let xs: Vec<f32> = ["", "ㅎ", "하", "한", "한ㄱ"]
        .into_iter()
        .map(|end| {
            let text = format!("0123456789{end}");
            scroll = field(&text, ONE_LINE).reveal(scroll, text.len());
            scroll.x
        })
        .collect();
    assert_eq!(xs, [0.0, 21.5, 21.5, 21.5, 41.5]);
}

#[test]
fn kept_lines_are_the_ones_a_new_search_finds() {
    for text in ["", "\n", "ab\n가😀\n\ncd", "ab\n"] {
        let kept = kept_lines(text, true, false).expect("several lines");
        assert_eq!(kept[..], break_at_line_feeds(text)[..]);
        let field = FieldLines::kept(text, Some(&kept), FIELD, wide);
        assert!(std::ptr::eq(&*field.lines, &*kept), "no search");
    }
    assert!(kept_lines("ab", false, false).is_none());
    assert!(
        kept_lines("a\nb", true, true).is_none(),
        "bullets have offsets of their own"
    );
}

#[test]
fn kept_lines_of_another_text_or_for_one_line_are_not_used() {
    let kept = break_at_line_feeds("ab\ncd");
    let lines = FieldLines::kept("a\nb\nc\n", Some(&kept), FIELD, wide);
    assert_eq!(lines.visible(at(0.0, 0.0)), 0..3);
    assert_eq!(lines.line_of(6), 3);
    let one = FieldLines::kept("ab\ncd", Some(&kept), ONE_LINE, wide);
    assert_eq!(one.line_text(0), "ab\ncd");
}

#[test]
fn a_line_for_an_engine_that_draws_any_length_is_one_piece() {
    let text = "ab ".repeat(5000);
    let style = FieldStyle { longest_piece: None, ..ONE_LINE };
    let measured = std::cell::Cell::new(0);
    let field = FieldLines::of(&text, style, |s| {
        measured.set(measured.get() + 1);
        wide(s)
    });
    let pieces = field.visible_pieces(0, at(500.0, 0.0));
    assert_eq!(pieces.len(), 1);
    assert_eq!((pieces[0].0, pieces[0].1.x), (&text[..], 0.0));
    assert_eq!(measured.get(), 0, "drawing needs no width");
}
