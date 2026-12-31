//! A host that breaks lines itself is told when the core made the box for unbroken lines: a paragraph of several styles
//! and a text with `letter-spacing` can be drawn a little wider than the core measured them, and the height of the box
//! does not tell how many lines it was made for. When it is not told so, it breaks by the width of the text.
//!
//! The mock host measures 6 px for each character at 10 px, and the core adds the spacing.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{doc::{Doc, HostFontMetrics, NativeDoc}, node::Node, style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use bake_host::{HostCall, MockHostConfig, MockViewId, NativeHostConfig};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const FONT: &str = "display: block; font-size: 10px; line-height: 20px";
/// 63 px on one line, and 28 px for each word.
const WORDS: &str = "abcd efgh";
const SPACED: &str = "letter-spacing: 1px";

unsafe fn add<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn text<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, value: &str, style: &str) -> *mut Node {
    let node = add(doc, parent, Tag::Text, &format!("{FONT}; {style}"));
    doc.set_text(node, value);
    node
}

/// Two styles, so the core lays the lines out itself.
unsafe fn paragraph<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, parts: [&str; 2], style: &str) -> *mut Node {
    let node = add(doc, parent, Tag::Text, &format!("{FONT}; {style}"));
    for (part, color) in parts.into_iter().zip(["red", "blue"]) {
        let run = add(doc, node, Tag::Text, &format!("display: inline; color: {color}"));
        doc.set_text(run, part);
    }
    node
}

fn mock() -> Box<MockDoc> {
    let mut doc = mock_doc();
    unsafe { doc.load_stylesheet(
            "body { margin: 0 } .one { -webkit-line-clamp: 1 } .two { -webkit-line-clamp: 2 }",
        ) };
    doc
}

unsafe fn commit<H: NativeHostConfig>(doc: &mut Doc<H>) {
    doc.commit(400., 900.);
}

unsafe fn told(doc: &MockDoc, node: *mut Node) -> bool {
    doc.host.views[&MockViewId((*node).view as usize)].text_runs.as_ref().expect("the text was sent").unbroken
}

/// The text that the host has.
unsafe fn sent(doc: &MockDoc, node: *mut Node) -> String {
    let runs = &doc.host.views[&MockViewId((*node).view as usize)].text_runs.as_ref().expect("the text was sent").runs;
    runs.iter().map(|run| run.text.as_str()).collect()
}

/// `set_text`, `set_text_insets` and measure calls since the last `clear`.
fn calls(doc: &MockDoc) -> (usize, usize, usize) {
    let count = |f: fn(&&HostCall) -> bool| doc.host.calls.iter().filter(f).count();
    (
        count(|c| matches!(c, HostCall::SetText { .. })),
        count(|c| matches!(c, HostCall::SetTextInsets { .. })),
        count(|c| matches!(c, HostCall::MeasureText { .. })),
    )
}

#[test]
fn a_text_with_letter_spacing_is_told_of_its_unbroken_lines() {
    for (value, style, expected) in [
        (WORDS, "width: 64px", true),
        (WORDS, "width: 62px", false),
        // The box is higher than one line, and tells nothing.
        (WORDS, "width: 64px; min-height: 60px", true),
        // Its own line breaks end these lines, and an empty last line is no line of the core.
        ("ab\ncd", "white-space: pre-wrap; width: 64px", true),
        ("ab\ncd\n\n", "white-space: pre-wrap; width: 64px", true),
        ("abcd efgh\ncd", "white-space: pre-wrap; width: 40px", false),
        // It goes out of the box, and the host cuts it there or not.
        (WORDS, "width: 62px; white-space: nowrap", false),
    ] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let node = text(&mut doc, root, value, &format!("{SPACED}; {style}"));
            commit(&mut doc);
            assert_eq!(told(&doc, node), expected, "{value:?}, {style}");
        }
    }
}

#[test]
fn a_clamp_does_not_make_a_broken_line_whole() {
    for (class, width, expected) in [("two", 62, false), ("two", 64, true), ("one", 62, false)] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let node = text(&mut doc, root, WORDS, &format!("{SPACED}; width: {width}px"));
            doc.set_class_list(node, class);
            commit(&mut doc);
            assert_eq!(told(&doc, node), expected, "{class}, {width} px");
        }
    }
    // The core has the lines of a paragraph before it cuts them.
    for (width, expected) in [(50, false), (60, true)] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let node = paragraph(&mut doc, root, ["abcd ", "efgh"], &format!("width: {width}px"));
            doc.set_class_list(node, "one");
            commit(&mut doc);
            assert_eq!(told(&doc, node), expected, "a paragraph, {width} px");
        }
    }
}

/// The host measured these letters, so it finds the same lines again. The height of the box does not matter.
#[test]
fn a_text_without_letter_spacing_is_the_hosts_to_decide() {
    for style in ["width: 62px", "width: 40px", "width: 62px; min-height: 60px", "width: 40px; height: 20px"] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let node = text(&mut doc, root, WORDS, style);
            commit(&mut doc);
            assert!(!told(&doc, node), "{style}");
        }
    }
}

#[test]
fn a_paragraph_of_several_styles_is_told_of_its_unbroken_lines() {
    for (parts, style, expected) in [
        (["abcd ", "efgh"], "width: 60px", true),
        (["abcd ", "efgh"], "width: 50px", false),
        // A fixed width and height: the core lays the lines out all the same.
        (["abcd ", "efgh"], "width: 60px; height: 40px", true),
        (["abcd ", "efgh"], "width: 50px; height: 20px", false),
        (["ab\n", "cd"], "width: 60px; white-space: pre-wrap", true),
        (["abcd efgh\n", "cd"], "width: 50px; white-space: pre-wrap", false),
        // No line is broken, but one is wider than its box.
        (["abcd", "efgh"], "width: 30px", false),
        (["abcd ", "efgh"], "width: 30px; white-space: nowrap", false),
    ] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let node = paragraph(&mut doc, root, parts, style);
            commit(&mut doc);
            assert_eq!(told(&doc, node), expected, "{parts:?}, {style}");
        }
    }
}

/// The value belongs to the width that the box has in the end, and goes alone: the text is the old one.
#[test]
fn a_resize_without_a_new_text_sends_the_value_for_the_new_width() {
    for several in [false, true] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let column = add(&mut doc, root, Tag::View, "width: 100px");
            let node = if several {
                paragraph(&mut doc, column, ["abcd ", "efgh"], "")
            } else {
                text(&mut doc, column, WORDS, SPACED)
            };
            commit(&mut doc);
            assert!(told(&doc, node), "several styles {several}");
            for (width, expected, sent) in [(50, false, 1), (40, false, 0), (100, true, 1), (50, false, 1)] {
                doc.host.calls.clear();
                doc.set_attr(column, "style", Some(&format!("width: {width}px")));
                commit(&mut doc);
                let what = format!("several styles {several}, {width} px");
                assert_eq!(told(&doc, node), expected, "{what}");
                let (texts, insets, _) = calls(&doc);
                assert_eq!((texts, insets), (0, sent), "{what}");
            }
        }
    }
}

/// Both widths were there before, so a cache has every answer and the host measures nothing. The text is 63 px wide.
#[test]
fn a_resize_that_measures_nothing_sends_the_value_for_the_new_width() {
    for style in ["", "width: 100%; height: 20px"] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let column = add(&mut doc, root, Tag::View, "width: 64px");
            let node = text(&mut doc, column, WORDS, &format!("{SPACED}; {style}"));
            commit(&mut doc);
            let mut resized = |width: u8| {
                doc.host.calls.clear();
                doc.set_attr(column, "style", Some(&format!("width: {width}px")));
                commit(&mut doc);
                ((*node).applied.frame.unwrap().w, told(&doc, node), calls(&doc))
            };
            resized(62);
            resized(64);
            let sent = [resized(62), resized(64)];
            assert_eq!(sent, [(62., false, (0, 1, 0)), (64., true, (0, 1, 0))], "{style:?}");
        }
    }
}

/// The row leaves the text a width that is not its own. The value is the one of that width.
#[test]
fn a_text_is_told_for_the_width_that_its_row_leaves() {
    for (row, width, expected) in [(50, 50., false), (100, 63., true)] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let row = add(&mut doc, root, Tag::View, &format!("flex-direction: row; width: {row}px; height: 20px"));
            let node = text(&mut doc, row, WORDS, &format!("{SPACED}; height: 20px"));
            commit(&mut doc);
            assert_eq!((*node).applied.frame.unwrap().w, width);
            assert_eq!(told(&doc, node), expected, "{width} px");
        }
    }
}

/// A text in a box of fixed width and height is sent without a layout and without measuring. So nothing is known of
/// its lines, and what was known of the text before it must not stay.
#[test]
fn a_new_text_without_a_layout_takes_the_old_value_away() {
    for (first, width, next) in [(WORDS, 64, "abcd efgh i"), ("ab", 50, WORDS)] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let style = format!("{SPACED}; width: {width}px");
            let node = text(&mut doc, root, first, &style);
            // The page is higher than any lines of the text, so nobody has to know how many there are.
            add(&mut doc, root, Tag::View, "height: 800px");
            commit(&mut doc);
            doc.set_attr(node, "style", Some(&format!("{FONT}; {style}; height: 20px")));
            commit(&mut doc);
            assert!(told(&doc, node), "SETUP: {first:?} in a box that has become fixed");

            doc.host.calls.clear();
            doc.set_text(node, next);
            assert_eq!(calls(&doc), (1, 0, 0), "{next:?}: one text, nothing measured");
            assert!(!told(&doc, node), "{next:?} at the tick");
            commit(&mut doc);
            assert_eq!(calls(&doc), (1, 0, 0), "{next:?}: nothing more at the commit");
            assert!(!told(&doc, node), "{next:?} after the commit");
        }
    }
}

/// The same for a spacing that the text inherits. It reaches another place then, and a new `style` runs a layout in any
/// case, so that one measures it, once.
#[test]
fn a_new_letter_spacing_in_a_fixed_box_takes_the_old_value_away() {
    unsafe {
        let mut doc = mock();
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 100px; letter-spacing: 1px");
        let node = text(&mut doc, column, WORDS, "width: 64px; height: 20px");
        commit(&mut doc);
        assert!(told(&doc, node), "SETUP");
        doc.host.calls.clear();
        doc.set_attr(column, "style", Some("width: 100px; letter-spacing: 2px"));
        commit(&mut doc);
        assert_eq!(calls(&doc), (1, 0, 1), "one text, measured once");
        assert!(!told(&doc, node));
    }
}

/// A new theme gives every text another color. The text reaches as far as before, so nothing is measured.
#[test]
fn a_new_color_in_a_fixed_box_measures_nothing() {
    unsafe {
        let mut doc = mock();
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 100px; letter-spacing: 1px; color: black");
        let node = text(&mut doc, column, WORDS, "width: 64px; height: 20px");
        commit(&mut doc);
        assert!(told(&doc, node), "SETUP");
        doc.host.calls.clear();
        doc.set_attr(column, "style", Some("width: 100px; letter-spacing: 1px; color: red"));
        commit(&mut doc);
        assert_eq!(calls(&doc), (1, 0, 0), "one text, nothing measured");
        assert!(told(&doc, node));
    }
}

#[test]
fn a_commit_that_changes_no_line_sends_and_measures_nothing() {
    unsafe {
        let mut doc = mock();
        let root = doc.root;
        let above = add(&mut doc, root, Tag::View, "height: 10px");
        let one = text(&mut doc, root, WORDS, &format!("{SPACED}; width: 64px"));
        let several = paragraph(&mut doc, root, ["abcd ", "efgh"], "width: 60px");
        commit(&mut doc);
        assert_eq!((told(&doc, one), told(&doc, several)), (true, true));

        doc.host.calls.clear();
        commit(&mut doc);
        assert_eq!(calls(&doc), (0, 0, 0), "an empty commit");
        doc.set_attr(above, "style", Some("height: 20px"));
        commit(&mut doc);
        assert_eq!(calls(&doc), (0, 0, 0), "the texts move");
        // Not by the `style` attribute: a change of that sends the text again, whatever is in it.
        doc.set_style(one, StyleKey::Opacity, 0.5, UNIT_POINT);
        commit(&mut doc);
        assert_eq!(calls(&doc), (0, 0, 0), "an opacity");
        assert_eq!((told(&doc, one), told(&doc, several)), (true, true));
    }
}

/// The app's own fonts, at 10 px. A line of the system font is 12 px, and each family here has another one. "Parted"
/// takes its letters from two files by their range: the font of these texts has another line than the one of "Ag".
unsafe fn own_fonts(doc: &mut MockDoc) {
    doc.styled_measure = Some(|_, families, text, _, _, _, max_lines, width, _, _| {
        let line = match families.first()?.as_str() {
            "Low" => 10.2,
            "High" => 14.88,
            "Parted" if text == "Ag" => 12.0,
            "Parted" => 14.88,
            _ => return None,
        };
        let widths = || text.split('\n').map(|part| part.chars().count() as f32 * 6.0);
        let mut lines = widths().map(|w| (w / width).ceil().max(1.0)).sum::<f32>();
        if max_lines > 0 {
            lines = lines.min(f32::from(max_lines));
        }
        Some((widths().fold(0.0, f32::max).min(width), lines * line))
    });
}

/// The height of a line, which only the font knows, plays no part.
#[test]
fn a_text_in_a_font_of_the_app_is_told_by_its_width() {
    const FIVE: &str = "ab\nab\nab\nab\nabcd efgh";
    const THREE: &str = "ab\nab\nabcd efgh";
    let mut wrong = vec![];
    for (family, value, width, expected) in [
        ("Low", FIVE, 100, true),
        ("Low", FIVE, 40, false),
        ("Low", THREE, 100, true),
        ("Low", THREE, 40, false),
        ("High", FIVE, 100, true),
        ("High", FIVE, 40, false),
        ("High", THREE, 100, true),
        ("High", THREE, 40, false),
        ("Parted", THREE, 100, true),
        ("Parted", THREE, 40, false),
    ] {
        unsafe {
            let mut doc = mock();
            own_fonts(&mut doc);
            let root = doc.root;
            let style = format!("{SPACED}; font-family: {family}; line-height: normal; white-space: pre-wrap; width: {width}px");
            let node = text(&mut doc, root, value, &style);
            commit(&mut doc);
            if told(&doc, node) != expected {
                wrong.push((family, value, width, told(&doc, node)));
            }
        }
    }
    assert!(wrong.is_empty(), "told another value: {wrong:?}");
}

/// The width tells it, so the host is not asked for the height of a line.
#[test]
fn a_text_asks_its_font_for_no_line() {
    thread_local!(static LINES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) });
    let mut wrong = vec![];
    for (line_height, width, expected, asked) in [
        ("20px", 100, true, 0),
        ("20px", 40, false, 0),
        ("normal", 100, true, 0),
        ("normal", 40, false, 0),
    ] {
        unsafe {
            let mut doc = mock();
            doc.styled_measure = Some(|_, _, text, _, _, _, _, width, _, _| {
                LINES.with(|n| n.set(n.get() + usize::from(text == "Ag")));
                let w = text.chars().count() as f32 * 6.0;
                Some((w.min(width), (w / width).ceil().max(1.0) * 12.0))
            });
            doc.styled_font_metrics = Some(|_, _, _, _, _| {
                Some(HostFontMetrics { ascent: 9.0, descent: 3.0, normal_line_height: 12.0, ..Default::default() })
            });
            LINES.with(|n| n.set(0));
            let root = doc.root;
            let style = format!("{SPACED}; font-family: Own; line-height: {line_height}; width: {width}px");
            let node = text(&mut doc, root, WORDS, &style);
            commit(&mut doc);
            let got = (told(&doc, node), LINES.with(|n| n.get()));
            if got != (expected, asked) {
                wrong.push((line_height, width, got));
            }
        }
    }
    assert!(wrong.is_empty(), "told another value, or asked for a line: {wrong:?}");
}

/// The questions about the font in the first commit, and then in each one that gives the box of the text another width.
/// On Android each question is a call into Java that makes objects.
unsafe fn font_questions(spacing: &str) -> Vec<usize> {
    thread_local!(static ASKED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) });
    let mut doc = mock();
    doc.styled_measure = Some(|_, _, text, _, _, _, _, width, _, _| {
        let w = text.chars().count() as f32 * 6.0;
        Some((w.min(width), (w / width).ceil().max(1.0) * 12.0))
    });
    doc.styled_font_metrics = Some(|_, _, _, _, _| {
        ASKED.set(ASKED.get() + 1);
        Some(HostFontMetrics { ascent: 9.0, descent: 3.0, normal_line_height: 12.0, ..Default::default() })
    });
    let root = doc.root;
    let holder = add(&mut doc, root, Tag::View, "width: 90px; height: 28px");
    let node = text(&mut doc, holder, WORDS, &format!("font-family: Own; {spacing}"));
    ASKED.set(0);
    commit(&mut doc);
    let mut asked = vec![ASKED.get()];
    for i in 0..8 {
        let whole = i % 2 == 1;
        doc.set_attr(holder, "style", Some(if whole { "width: 90px; height: 28px" } else { "width: 40px; height: 28px" }));
        ASKED.set(0);
        commit(&mut doc);
        assert_eq!(told(&doc, node), whole && !spacing.is_empty(), "SETUP: commit {i}, {spacing:?}");
        asked.push(ASKED.get());
    }
    asked
}

#[test]
fn a_text_with_letter_spacing_asks_for_its_font_as_often_as_one_without() {
    let (spaced, plain) = unsafe { (font_questions(SPACED), font_questions("")) };
    assert!(plain[0] > 0, "SETUP: the questions are counted, {plain:?}");
    assert_eq!(spaced, plain, "questions of each commit, with spacing and without");
}

/// A box that takes its width from the text.
#[test]
fn a_box_as_wide_as_its_text_asks_the_host_for_no_line() {
    unsafe {
        let mut doc = mock();
        let root = doc.root;
        let node = text(&mut doc, root, WORDS, &format!("{SPACED}; line-height: normal; position: absolute"));
        commit(&mut doc);
        assert!(told(&doc, node));
        let asked: Vec<_> = doc.host.calls.iter().filter_map(|c| match c {
            HostCall::MeasureText { req, .. } if req.text != WORDS => Some(req.text.as_str()),
            _ => None,
        }).collect();
        assert_eq!(asked, ["W"], "only the text is measured, and once a letter of its font");
    }
}

/// The box has the width of the whole text, as the core measured it: no line was broken, whatever the clamp would hide.
/// Android's own width can be a little more, and it would end the line in "…".
#[test]
fn a_clamped_text_in_a_box_of_its_own_width_is_whole() {
    let mut wrong = vec![];
    for (class, style) in [
        ("one", ""),
        ("two", ""),
        ("", "white-space: nowrap; overflow: hidden; text-overflow: ellipsis"),
    ] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let node = text(&mut doc, root, WORDS, &format!("{SPACED}; position: absolute; {style}"));
            doc.set_class_list(node, class);
            commit(&mut doc);
            assert_eq!((*node).applied.frame.unwrap().w, 63., "SETUP: {class} {style}");
            if !told(&doc, node) {
                wrong.push((class, style));
            }
        }
    }
    assert!(wrong.is_empty(), "not told of unbroken lines: {wrong:?}");
}

/// The core sends the lines of `text-wrap` as the text's own line breaks when they are others than the host would make.
#[test]
fn a_balanced_text_with_letter_spacing_has_the_lines_of_the_core() {
    const FOUR: &str = "ab cd ef gh";
    for (spacing, wrap, width, value, lines, expected) in [
        (SPACED, "balance", 60, FOUR, "ab cd\nef gh", true),
        // The host measured these letters itself.
        ("letter-spacing: 0", "balance", 60, FOUR, "ab cd\nef gh", false),
        (SPACED, "pretty", 60, "aa bb cc dd", "aa bb\ncc dd", true),
    ] {
        unsafe {
            let mut doc = mock();
            let root = doc.root;
            let node = text(&mut doc, root, value, &format!("{spacing}; text-wrap: {wrap}; width: {width}px"));
            commit(&mut doc);
            assert_eq!((*node).balanced_text.as_deref(), Some(lines), "SETUP: {spacing}, {wrap}");
            assert_eq!(told(&doc, node), expected, "{spacing}, {wrap}");
        }
    }
}

/// Chromium balances no text with a word that is wider than its box (`docs/design/narrow-text/text-wrap.cjs`).
#[test]
fn a_text_with_a_word_wider_than_its_box_has_the_same_lines_with_every_text_wrap() {
    for (width, value, lines) in [
        (40, "aa bb c abcdefghijk dd", ["aa bb", "c", "abcdefghijk", "dd"]),
        // Balanced, the last two lines would be "ab cd" and "ef gh".
        (60, "abcdefghijk ab cd ef gh", ["abcdefghijk", "ab cd ef", "gh", ""]),
        (60, "aa bb cc abcdefghijk dd ee f", ["aa bb cc", "abcdefghijk", "dd ee f", ""]),
    ] {
        for wrap in ["wrap", "balance", "pretty"] {
            unsafe {
                let mut doc = mock();
                let root = doc.root;
                let node = text(&mut doc, root, value, &format!("{SPACED}; text-wrap: {wrap}; width: {width}px"));
                commit(&mut doc);
                let mut placed = [const { String::new() }; 4];
                for piece in (*node).text_fragments() {
                    placed[piece.line as usize].push_str(&piece.text);
                }
                assert_eq!(placed.each_ref().map(|line| line.trim_end()), lines, "{value}, {wrap}");
                assert!(!told(&doc, node), "{value}, {wrap}");
            }
        }
    }
}

/// The host gets the text again with its color, and the core knows the lines.
#[test]
fn a_new_color_of_a_balanced_text_measures_nothing() {
    unsafe {
        let mut doc = mock();
        let root = doc.root;
        let style = format!("{SPACED}; text-wrap: balance; width: 60px");
        let node = text(&mut doc, root, "ab cd ef gh", &style);
        commit(&mut doc);
        assert_eq!((sent(&doc, node).as_str(), told(&doc, node)), ("ab cd\nef gh", true), "SETUP");
        doc.host.calls.clear();
        doc.set_attr(node, "style", Some(&format!("{FONT}; {style}; color: red")));
        commit(&mut doc);
        assert_eq!(calls(&doc), (1, 0, 0), "one text, nothing measured");
        assert_eq!((sent(&doc, node).as_str(), told(&doc, node)), ("ab cd\nef gh", true));
    }
}

/// The balanced lines and their value belong to one width. At 30 px the balanced lines are the ones that the host makes
/// from the text, so it gets the text as it is and decides.
#[test]
fn a_balanced_text_is_told_anew_for_each_width() {
    unsafe {
        let mut doc = mock();
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 60px");
        let node = text(&mut doc, column, "ab cd ef gh", &format!("{SPACED}; text-wrap: balance"));
        for (width, lines, expected) in [
            (60, "ab cd\nef gh", true),
            (30, "ab cd ef gh", false),
            (70, "ab cd\nef gh", true),
            (100, "ab cd ef gh", true),
            (30, "ab cd ef gh", false),
            (60, "ab cd\nef gh", true),
        ] {
            doc.set_attr(column, "style", Some(&format!("width: {width}px")));
            commit(&mut doc);
            assert_eq!(sent(&doc, node), lines, "{width} px");
            assert_eq!(told(&doc, node), expected, "{width} px");
        }
    }
}

/// Balanced lines of a wider box say nothing about a box that is narrower than a word: the core breaks the lines there.
#[test]
fn a_balanced_text_that_gets_too_narrow_for_a_word_is_told_of_its_broken_lines() {
    unsafe {
        let mut doc = mock();
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 65px");
        let node = text(&mut doc, column, "abcdefgh ab cd efg hi", &format!("{SPACED}; text-wrap: balance"));
        // The long word is 56 px wide and the widest balanced line. Balanced lines may be 0.05 px wider than their box.
        for (width, lines, expected) in [
            (65., "abcdefgh\nab cd\nefg hi", true),
            (55.97, "abcdefgh ab cd efg hi", false),
            (65., "abcdefgh\nab cd\nefg hi", true),
        ] {
            doc.set_attr(column, "style", Some(&format!("width: {width}px")));
            commit(&mut doc);
            assert_eq!((sent(&doc, node).as_str(), told(&doc, node)), (lines, expected), "{width} px");
        }
    }
}

/// The balanced lines have breaks that the name of the text does not have, so a new text takes the commit and is
/// balanced there, also in a fixed box. Nothing measures it when it is not balanced.
#[test]
fn a_new_balanced_text_in_a_fixed_box_is_told_by_its_own_lines() {
    unsafe {
        let mut doc = mock();
        let root = doc.root;
        let node = text(&mut doc, root, "ab cd", &format!("{SPACED}; text-wrap: balance; width: 60px; height: 40px"));
        commit(&mut doc);
        assert_eq!((sent(&doc, node).as_str(), told(&doc, node)), ("ab cd", true), "SETUP");
        for (value, lines, expected) in [
            // The greedy lines are the balanced ones.
            ("ij kl mnopqrst", "ij kl mnopqrst", false),
            ("ij kl mn op", "ij kl\nmn op", true),
            ("mnopqrst ij kl", "mnopqrst ij kl", false),
        ] {
            let before = sent(&doc, node);
            doc.set_text(node, value);
            assert_eq!(sent(&doc, node), before, "{value}: it waits for the commit");
            commit(&mut doc);
            assert_eq!((sent(&doc, node).as_str(), told(&doc, node)), (lines, expected), "{value}");
        }
    }
}

/// It is cut to one line that is wider than its box. No later commit asks again.
#[test]
fn a_clamped_text_is_not_measured_again() {
    unsafe {
        let mut doc = mock();
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 62px");
        let node = text(&mut doc, column, WORDS, SPACED);
        doc.set_class_list(node, "one");
        commit(&mut doc);
        assert!(!told(&doc, node), "SETUP");
        for opacity in [0.5, 0.6] {
            doc.host.calls.clear();
            doc.set_style(node, StyleKey::Opacity, opacity, UNIT_POINT);
            commit(&mut doc);
            assert_eq!(calls(&doc), (0, 0, 0), "opacity {opacity}");
            assert!(!told(&doc, node));
        }
    }
}

/// iOS and the C hosts: no value, and no call because of one.
#[test]
fn a_host_that_breaks_no_lines_hears_nothing() {
    unsafe {
        let mut recorded = MockHostConfig::new();
        recorded.with_c_vtable(|v| {
            let mut doc = NativeDoc::new_with_host(*v, MockHostConfig::ROOT_ID.0 as _);
            let root = doc.root;
            let column = add(&mut doc, root, Tag::View, "width: 100px");
            text(&mut doc, column, WORDS, SPACED);
            paragraph(&mut doc, column, ["abcd ", "efgh"], "");
            commit(&mut doc);
            doc.set_attr(column, "style", Some("width: 50px"));
            commit(&mut doc);
        });
        let texts = recorded.calls.iter().filter_map(|c| match c {
            HostCall::SetText { runs, .. } => Some(runs.unbroken),
            _ => None,
        });
        assert_eq!(texts.collect::<Vec<_>>(), [false, false]);
        assert!(!recorded.calls.iter().any(|c| matches!(c, HostCall::SetTextInsets { .. })));
    }
}

/// A text in a box that is `steps` of 1/64 device px narrower than the `natural` width of its one line: how many lines
/// the core gave it, and whether the host is told of an unbroken one.
unsafe fn narrower(scale: f32, natural: f32, steps: f32, spaced: bool) -> (f32, bool) {
    let mut doc = mock();
    doc.dpr = scale;
    let root = doc.root;
    let width = natural - steps / 64.0 / scale;
    let node = if spaced {
        text(&mut doc, root, WORDS, &format!("{SPACED}; width: {width}px"))
    } else {
        paragraph(&mut doc, root, ["abcd ", "efgh"], &format!("width: {width}px"))
    };
    commit(&mut doc);
    (((*node).applied.frame.unwrap().h / 20.0).round(), told(&doc, node))
}

/// Chromium 159.0.8154.6 keeps a line that is 1/64 device px wider than its box and breaks one that is 2/64 wider: 400 of
/// 400 and 0 of 400 lines at `--force-device-scale-factor` 1, 2, 2.625 and 3 (`src/test/chromium/line-fit.mjs` of the
/// Android host). The core has that rule for the lines it breaks, and tells the host of the same boxes.
#[test]
fn a_line_one_step_of_the_device_wider_than_its_box_stays() {
    let mut wrong = vec![];
    for (natural, spaced) in [(54.0, false), (63.0, true)] {
        for scale in [1.0, 2.0, 2.625, 3.0] {
            for (steps, expected) in [(0.0, (1.0, true)), (1.0, (1.0, true)), (2.0, (2.0, false)), (64.0 * scale, (2.0, false))] {
                let seen = unsafe { narrower(scale, natural, steps, spaced) };
                if seen != expected {
                    wrong.push((spaced, scale, steps, seen));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "(spaced, scale, steps, (lines, told)): {wrong:?}");
}
