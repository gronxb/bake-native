//! Long lines of a desktop text area (#747): they break at the width of the field, and the caret, clicks, keys and the
//! input method go by the drawn lines. The numbers are what Chromium 159 gives for the same text and breaks.
use super::text_field::*;
use super::*;

const AREA: (&str, &str) = ("multiline", "true");
/// Wide enough for one of the words below and not for two.
const LARGE: [(StyleKey, f32); 2] = [(StyleKey::FontSize, 26.0), (StyleKey::LineHeight, 32.0)];

fn area(value: &str) -> BakeDesktopHost {
    let mut host = styled_field_at(2.0, &[AREA], &LARGE, 200.0, value);
    host.handle_click(LEFT + 9.0, TOP + 8.0);
    key(&mut host, "Home");
    assert_eq!(cursor(&host), 0);
    host
}

/// The line the caret is drawn on, by the box that the input method gets.
fn row(host: &mut BakeDesktopHost) -> usize {
    let (_, y) = caret_in_view(host, 200.0);
    let scroll = drawn_scroll(host).1;
    ((y - TOP - 6.0 + scroll) / 32.0).round() as usize
}

/// The field in the layout dump.
fn field_node(host: &BakeDesktopHost) -> serde_json::Value {
    let dump: serde_json::Value = serde_json::from_str(&host.layout_dump_json()).expect("a dump");
    let nodes = dump["nodes"].as_array().expect("nodes");
    nodes.iter().find(|n| n["field"].is_object()).expect("the field").clone()
}

fn after(value: &str, keys: &[&str]) -> (usize, usize) {
    let mut host = area(value);
    for name in keys {
        key(&mut host, name);
    }
    (cursor(&host), row(&mut host))
}

#[test]
fn keys_go_by_the_drawn_lines() {
    let words = "aaaa bbbb cccc";
    assert_eq!(after(words, &["End"]), (5, 0));
    assert_eq!(after(words, &["End", "Home"]), (0, 0));
    assert_eq!(after(words, &["End", "ArrowDown"]), (10, 1));
    assert_eq!(after(words, &["End", "ArrowRight"]), (6, 1));
    assert_eq!(after(words, &["End", "ArrowLeft"]), (4, 0));
    assert_eq!(after(words, &["End", "ArrowLeft", "ArrowRight"]), (5, 1));
    assert_eq!(after(words, &["ArrowDown", "ArrowUp"]), (0, 0));
}

#[test]
fn a_letter_typed_at_the_end_of_a_line_goes_to_the_next() {
    let mut host = area("aaaa bbbb cccc");
    key(&mut host, "End");
    assert!(host.insert_text_at_cursor("x"));
    assert_eq!((cursor(&host), row(&mut host)), (6, 1));
}

#[test]
fn a_click_puts_the_caret_on_the_line_that_was_clicked() {
    let mut host = area("aaaa bbbb cccc");
    let right = LEFT + WIDTH - 9.0;
    host.handle_click(right, TOP + 10.0);
    assert_eq!((cursor(&host), row(&mut host)), (5, 0));
    key(&mut host, "ArrowDown");
    assert_eq!((cursor(&host), row(&mut host)), (10, 1));
    let second = caret_in_view(&mut host, 200.0).1 + 5.0;
    host.handle_click(LEFT + 8.5, second);
    assert_eq!((cursor(&host), row(&mut host)), (5, 1));
    key(&mut host, "ArrowUp");
    assert_eq!(cursor(&host), 0);
}

#[test]
fn a_syllable_that_has_no_room_is_composed_on_the_next_line_with_its_input_method_box() {
    let mut host = area("");
    let mut text = String::new();
    // As many syllables as the first line takes.
    loop {
        assert!(host.insert_text_at_cursor("가"));
        if row(&mut host) == 1 {
            break;
        }
        text.push('가');
    }
    assert!(text.chars().count() >= 2);
    let mut host = area("");
    assert!(host.insert_text_at_cursor(&text));
    assert_eq!(row(&mut host), 0);
    for syllable in ["ㅎ", "하", "한"] {
        let at = text.chars().count();
        assert!(host.ime_replace_and_mark_text_in_range(None, syllable, Some(1..1)));
        let (_, caret_y) = caret_in_view(&mut host, 200.0);
        assert_eq!(row(&mut host), 1, "{syllable}");
        let marked = host.ime_bounds_for_utf16_range(at..at + 1).expect("the composed syllable");
        assert_eq!((marked.x, marked.y), (LEFT + 8.0, caret_y), "{syllable}");
        assert!(marked.w > 2.0);
        assert_eq!(drawn_scroll(&mut host).0, 0.0);
    }
}

#[test]
fn the_field_draws_as_many_lines_as_the_core_lays_out() {
    let texts = [
        "aaaa bbbb cccc dddd eeee",
        "가나다라마바사 아자차카 타파하",
        "a\tb\tc some more words after tabs",
        "words and spaces at the end          ",
        "ends with a line feed after some words\n",
        "\n\na-hyphen-ated-long-word 한글 mixed with letters\n\nabcdefghijklmnopqrstuvwxyz",
    ];
    let mut wrapped = 0;
    for text in texts {
        for size in 10..32 {
            for (white_space, word_break) in [(0.0, 0.0), (0.0, 1.0), (0.0, 2.0), (1.0, 0.0), (3.0, 0.0)] {
                let styles = [
                    (StyleKey::FontSize, size as f32),
                    (StyleKey::WhiteSpace, white_space),
                    (StyleKey::WordBreak, word_break),
                ];
                let host = styled_field_at(1.0, &[AREA], &styles, 200.0, text);
                let node = field_node(&host);
                assert_eq!(
                    node["drawnLines"], node["lines"],
                    "{text:?} at {size}px, white-space {white_space}, word-break {word_break}"
                );
                wrapped += usize::from(node["drawnLines"].as_u64() > Some(text.split('\n').count() as u64));
            }
        }
    }
    assert!(wrapped > 300, "most of them wrap: {wrapped}");
}

#[test]
fn a_placeholder_wraps_and_nowrap_scrolls_sideways() {
    let drawn = |attrs: &[(&str, &str)], styles: &[(StyleKey, f32)], value| {
        field_node(&styled_field_at(2.0, attrs, styles, 200.0, value))["drawnLines"].as_u64()
    };
    let words = "aaaa bbbb cccc";
    assert_eq!(drawn(&[AREA, ("placeholder", words)], &LARGE, ""), Some(3));
    let nowrap = [LARGE[0], (StyleKey::WhiteSpace, 1.0)];
    assert_eq!(drawn(&[AREA], &nowrap, words), Some(1));
    let mut host = styled_field_at(2.0, &[AREA], &nowrap, 200.0, words);
    key(&mut host, "End");
    assert_eq!(cursor(&host), 14);
    assert!(drawn_scroll(&mut host).0 > 0.0);
}

#[test]
fn a_wrapped_text_follows_the_caret_down_and_never_sideways() {
    let mut host = styled_field_at(1.5, &[AREA], &LARGE, 80.0, "");
    for word in ["aaaa ", "bbbb ", "cccc ", "dddddddddddddddd ", "eeee "] {
        for letter in word.chars() {
            assert!(host.insert_text_at_cursor(&letter.to_string()));
            caret_in_view(&mut host, 80.0);
            assert_eq!(drawn_scroll(&mut host).0, 0.0);
        }
    }
    assert!(drawn_scroll(&mut host).1 > 80.0);
}
