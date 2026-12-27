//! Two texts that meet inside a word of a joined script. The host shapes each piece on its own, which would give the
//! letters at the edge the forms of a word's end, so it is told which pieces belong to one word.
//! Every glyph is half its font size wide (`fixed_measure`), so 8px at 16px.
use super::tests::{decoded_paint, fixed_measure};
use super::*;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};

const CSS: &str = r#"
.p { width: 240px; height: 24px; font-size: 16px; line-height: 24px; }
.wide { width: 9000px; font-size: 16px; line-height: 24px; }
.cut { width: 60px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.fill { background-color: #eef6ff; }
.fit { position: absolute; font-size: 16px; line-height: 24px; }
.color { color: #cc0000; text-decoration: underline; }
.large { font-size: 32px; }
.bold { font-weight: 700; }
.pad { padding: 0 6px; }
.block { display: inline-block; }
.spaced { letter-spacing: 2px; }
.narrow { width: 28px; height: 48px; word-break: break-all; }
.clamp1 { -webkit-line-clamp: 1; overflow: hidden; }
.clamp2 { -webkit-line-clamp: 2; overflow: hidden; }
"#;

// The word "محمد", in parts.
const MEEM: &str = "\u{645}";
const HAH_MEEM: &str = "\u{62D}\u{645}";
const DAL: &str = "\u{62F}";

thread_local!(static CALLS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) });

/// As `fixed_measure`, and 4px more for every Arabic letter that joins the next one: a font whose joined word is
/// wider than its parts. A mark and a joiner have no width, and a mark does not end a join.
unsafe fn joined_measure(
    _ctx: *mut std::ffi::c_void, _families: &[String], text: &str, size: f32, _weight: u16, _italic: bool,
    _word_break: u8, _letter_spacing: f32, _white_space: u8, _font_variant_numeric: u8,
) -> Option<(f32, f32)> {
    CALLS.set(CALLS.get() + 1);
    let letters: Vec<char> = text.chars().filter(|&c| c != '\u{64F}').collect();
    let arabic = |c: char| ('\u{620}'..='\u{64A}').contains(&c);
    let joins = letters.windows(2).filter(|pair| arabic(pair[0]) && (arabic(pair[1]) || pair[1] == '\u{200D}')).count();
    let wide = letters.iter().filter(|&&c| c != '\u{200D}').count();
    Some((wide as f32 * size * 0.5 + joins as f32 * 4., size * 1.25))
}

struct Word {
    doc: Box<Doc<MockHostConfig>>,
    p: *mut Node,
    parts: Vec<*mut Node>,
}

/// One paragraph; the second part has `inner` as its class.
unsafe fn word(class: &str, inner: &str, parts: &[&str]) -> Word {
    word_in(fixed_measure, class, inner, parts)
}

unsafe fn word_in(measure: StyledMeasureFn, class: &str, inner: &str, parts: &[&str]) -> Word {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(measure);
    doc.load_stylesheet(CSS);
    let p = doc.create_node(Tag::Text);
    doc.set_class_list(p, class);
    doc.insert_node(doc.root, p, std::ptr::null_mut());
    let parts = parts.iter().enumerate().map(|(i, text)| {
        let n = doc.create_node(Tag::Text);
        doc.set_class_list(n, if i == 1 { inner } else { "" });
        doc.set_text(n, text);
        doc.insert_node(p, n, std::ptr::null_mut());
        n
    });
    let parts = parts.collect();
    doc.commit(300., 200.);
    Word { doc, p, parts }
}

impl Word {
    /// How many pieces of text the host has.
    unsafe fn pieces(&self) -> usize {
        match (*self.p).inline_items {
            0 => 0,
            _ => decoded_paint(&self.doc, self.p).inline_texts.len(),
        }
    }

    /// The paragraph's `(paint, text)` host calls of the next commit.
    unsafe fn commit(&mut self) -> (usize, usize) {
        self.doc.host.calls.clear();
        self.doc.commit(300., 200.);
        let id = MockHostConfig::view_from_raw((*self.p).view);
        let calls = &self.doc.host.calls;
        (
            calls.iter().filter(|c| matches!(c, HostCall::SetVisual { view, .. } if *view == id)).count(),
            calls.iter().filter(|c| matches!(c, HostCall::SetText { view, .. } if *view == id)).count(),
        )
    }

    /// The sign the host has to draw when it cuts the text itself. 0: none.
    unsafe fn host_sign(&self) -> u8 {
        let id = MockHostConfig::view_from_raw((*self.p).view);
        self.doc.host.views[&id].text_runs.as_ref().unwrap().text_overflow
    }

    /// The width of the paragraph's box.
    unsafe fn width(&self) -> f32 {
        let id = MockHostConfig::view_from_raw((*self.p).view);
        self.doc.host.views[&id].frame.unwrap().w
    }

    unsafe fn background(&mut self, on: bool) {
        let (color, unit) = if on { (0xff00_aa00u32, UNIT_POINT) } else { (0, crate::style_keys::UNIT_UNSET) };
        self.doc.set_style(self.parts[1], StyleKey::BackgroundColor, f64::from(color), unit);
        self.commit();
    }

    unsafe fn host_text(&self) -> String {
        let id = MockHostConfig::view_from_raw((*self.p).view);
        let runs = &self.doc.host.views[&id].text_runs.as_ref().unwrap().runs;
        runs.iter().map(|r| r.text.as_str()).collect()
    }
}

/// The host shapes only these runs together with the one before. At any other edge kerning ends, as in the core's sum.
#[test]
fn the_host_is_told_which_runs_join_the_one_before() {
    const CASES: &[(&str, &str, &[&str], &[usize])] = &[
        ("a part of the word", "color", &[MEEM, HAH_MEEM, DAL], &[1, 2]),
        ("a part that is only a mark", "color", &[MEEM, "\u{64F}", HAH_MEEM], &[1, 2]),
        ("Latin beside it", "color", &["A", "V", MEEM, HAH_MEEM, " A", "V"], &[3]),
        ("two words", "color", &[MEEM, "\u{62D} ", MEEM, DAL], &[1, 3]),
        ("another font", "large", &[MEEM, HAH_MEEM], &[]),
        ("no joined word", "color", &["A", "V"], &[]),
    ];
    unsafe {
        for &(name, inner, parts, want) in CASES {
            let mut w = word("p", inner, parts);
            let joined = |w: &Word| -> Vec<usize> {
                let id = MockHostConfig::view_from_raw((*w.p).view);
                let runs = &w.doc.host.views[&id].text_runs.as_ref().unwrap().runs;
                runs.iter().enumerate().filter(|(_, r)| r.joins_previous).map(|(i, _)| i).collect()
            };
            assert_eq!(joined(&w), want, "{name}");
            // Another width breaks the lines of the same shaped paragraph again. A new color then sends its runs.
            w.doc.set_style(w.p, StyleKey::Width, 200., UNIT_POINT);
            w.commit();
            w.doc.set_style(w.parts[0], StyleKey::Color, f64::from(0xff00_aa00u32), UNIT_POINT);
            assert_eq!(w.commit().1, 1, "SETUP: {name}: the runs are sent");
            assert_eq!(joined(&w), want, "{name}, in another width");
        }
    }
}

/// What the host draws of a word: for each line its pieces from left to right, as `(run, x, width)`.
unsafe fn lines(w: &Word) -> Vec<Vec<(usize, f32, f32)>> {
    let mut lines: Vec<Vec<(usize, f32, f32)>> = Vec::new();
    for piece in &decoded_paint(&w.doc, w.p).inline_texts {
        let line = piece.line as usize;
        lines.resize_with(lines.len().max(line + 1), Vec::new);
        lines[line].push((piece.run, piece.xywh[0], piece.xywh[2]));
    }
    lines.iter_mut().for_each(|line| line.sort_by(|a, b| a.1.total_cmp(&b.1)));
    lines
}

/// The left and the right end of each line. Its pieces follow each other without a gap and without an overlap.
unsafe fn ends(name: &str, w: &Word) -> Vec<(f32, f32)> {
    let ends = lines(w).into_iter().map(|line| {
        let start = line.first().unwrap_or_else(|| panic!("{name}: a line without a piece")).1;
        let end = line.iter().fold(start, |at, &(run, x, width)| {
            assert_eq!(x, at, "{name}: the piece of run {run} starts where the one before it ends: {line:?}");
            x + width
        });
        (start, end)
    });
    ends.collect()
}

/// Another color inside a joined word moves no letter and no line break: the core gives its pieces and their places,
/// and together they are the word measured as one text. Chromium 159.0.8154.6 does the same.
#[test]
fn the_pieces_of_a_joined_word_are_the_whole_word() {
    unsafe {
        for (name, parts) in [
            ("a part of the word", &[MEEM, HAH_MEEM, DAL][..]),
            ("one edge", &[MEEM, "\u{62D}\u{645}\u{62F}"]),
            ("a mark at the edge", &["\u{645}\u{64F}", HAH_MEEM]),
            ("a part that is only a mark", &[MEEM, "\u{64F}", HAH_MEEM]),
            ("in a Latin line", &["see \u{645}", HAH_MEEM, "\u{62F} now"]),
            ("a joiner at the edge", &["\u{645}\u{200D}", HAH_MEEM]),
        ] {
            let text = parts.concat();
            for class in ["p", "p spaced"] {
                let name = format!("{name}, {class}");
                let w = word_in(joined_measure, class, "color", parts);
                assert!(w.pieces() > 1, "{name}: the host has pieces");
                assert_eq!(w.host_text(), text, "{name}: the host has the runs");
                let one = word_in(joined_measure, class, "", &[&text]);
                assert_eq!(ends(&name, &w), ends(&name, &one), "{name}: as wide as one text");
            }
        }
    }
}

/// `(run, UTF-16 range, units before and after that only shape it)` of the pieces that have such units.
unsafe fn shaped_with(w: &Word) -> Vec<(usize, (usize, usize), [usize; 2])> {
    let texts = decoded_paint(&w.doc, w.p).inline_texts;
    let joined = texts.iter().filter(|t| t.joined_around != [0, 0]);
    joined.map(|t| (t.run, (t.utf16_start, t.utf16_end), t.joined_around)).collect()
}

/// The core says which letters around a piece shape it: those of its word, over the edge of a color and the end of a
/// line, and nothing of the other words, the Latin letters and the digits of the same runs. A word of one text that
/// breaks inside keeps its joined letters too, as in Chromium 159.0.8154.6 (`docs/design/cut-words/two-lines.cjs`).
#[test]
fn a_piece_names_the_letters_of_its_word_and_no_others() {
    const LONG: &[&str] = &[
        "\u{645}\u{62D}\u{645}\u{62F} abc 12 \u{645}", HAH_MEEM, "\u{62F} 34 xyz \u{645}\u{62D} \u{645}\u{62D}\u{645}",
    ];
    unsafe {
        for (name, class, inner, parts, want) in [
            ("a long paragraph", "wide", "color", LONG, &[(0, (12, 13), [0, 3]), (1, (0, 2), [1, 1]), (2, (0, 1), [3, 0])][..]),
            ("over two lines", "p narrow", "color", &[MEEM, HAH_MEEM, DAL],
                &[(0, (0, 1), [0, 3]), (1, (0, 1), [1, 2]), (1, (1, 2), [2, 1]), (2, (0, 1), [3, 0])]),
            ("the edge is the break", "p narrow", "color", &["\u{645}\u{62D}", "\u{645}\u{62F}"],
                &[(0, (0, 2), [0, 2]), (1, (0, 2), [2, 0])]),
            ("one text that breaks in the word", "p narrow", "fill", &["\u{645}\u{62D}\u{645}\u{62F}", " a"],
                &[(0, (0, 2), [0, 2]), (0, (2, 4), [2, 0])]),
            ("an edge at a space", "p", "fill", &["\u{645}\u{62D} ", HAH_MEEM], &[]),
            ("a non-joiner", "p", "fill", &["\u{645}\u{200C}", HAH_MEEM], &[]),
            ("an inline-block ends the word", "p", "block", &[MEEM, HAH_MEEM, DAL], &[]),
            ("another font ends it", "p", "bold fill", &[MEEM, HAH_MEEM, DAL], &[]),
            ("Latin", "p", "fill", &["A", "V"], &[]),
        ] {
            let w = word_in(joined_measure, class, inner, parts);
            assert!(w.pieces() >= parts.len(), "SETUP: {name}: pieces");
            assert_eq!(shaped_with(&w), want, "{name}");
        }
    }
}

/// The count has seven bits. Letters farther away change no letter of the piece.
#[test]
fn a_very_long_word_names_the_nearest_letters() {
    unsafe {
        let long = "\u{62D}".repeat(200);
        let w = word_in(joined_measure, "wide", "color", &[&long, MEEM, &long]);
        assert_eq!(shaped_with(&w), [(0, (0, 200), [0, 127]), (1, (0, 1), [127, 127]), (2, (0, 200), [127, 0])]);
    }
}

/// The edge is where the joined letter ends, not where it would end as the last one of a word: a letter that joins
/// the next one is 12px wide here, the last one 8px.
#[test]
fn a_piece_of_a_joined_word_starts_where_its_joined_letters_start() {
    unsafe {
        let w = word_in(joined_measure, "p", "color", &[MEEM, HAH_MEEM, DAL]);
        assert_eq!(lines(&w), [[(2, 0., 8.), (1, 8., 24.), (0, 32., 12.)]]);
    }
}

/// Lam and alef are one glyph here, and a mark has no width.
fn ligature(
    _: &[String], text: &str, _: f32, _: u16, _: bool, _: RunDirection<'_>, _: u8,
) -> Option<Vec<f32>> {
    let before = std::iter::once(' ').chain(text.chars());
    Some(before.zip(text.chars()).map(|(before, c)| match (before, c) {
        ('\u{644}', '\u{627}') | (_, '\u{64F}') => 0.,
        _ => 8.,
    }).collect())
}

/// What has no width of its own is drawn with the letter before it and has its color. Chromium 159.0.8154.6 gives the
/// whole glyph of lam and alef the color of the lam, and a mark the color of its letter.
#[test]
fn a_mark_or_the_rest_of_a_ligature_belongs_to_the_letter_before_it() {
    unsafe {
        for (name, parts, want) in [
            ("a ligature", &["\u{644}", "\u{627}\u{645}"][..], &[(0, (0, 2), (0, 4), 8.), (1, (1, 2), (2, 4), 8.)][..]),
            ("the rest of it alone", &["\u{644}", "\u{627}"], &[(0, (0, 2), (0, 4), 8.)]),
            ("a mark alone", &[MEEM, "\u{64F}", "\u{62D}"], &[(0, (0, 2), (0, 4), 8.), (2, (0, 1), (0, 2), 8.)]),
            ("two marks", &[MEEM, "\u{64F}", "\u{64F}\u{62D}"], &[(0, (0, 3), (0, 6), 8.), (2, (1, 2), (2, 4), 8.)]),
        ] {
            let mut w = word_in(joined_measure, "p", "color", &[]);
            w.doc.run_advances = Some(ligature);
            for (i, text) in parts.iter().enumerate() {
                let n = w.doc.create_node(Tag::Text);
                w.doc.set_class_list(n, if i == 1 { "color" } else { "" });
                w.doc.set_text(n, text);
                w.doc.insert_node(w.p, n, std::ptr::null_mut());
            }
            w.commit();
            let mut pieces: Vec<_> = decoded_paint(&w.doc, w.p).inline_texts.iter().map(|t| {
                (t.run, (t.utf16_start, t.utf16_end), (t.utf8_start, t.utf8_end), t.xywh[2])
            }).collect();
            pieces.sort_by_key(|piece| piece.0);
            assert_eq!(pieces, want, "{name}");
        }
    }
}

/// An edge asks the host for nothing more: one question for each letter, as without the color.
#[test]
fn an_edge_inside_a_joined_word_costs_no_measuring_call() {
    unsafe {
        let calls = |parts: &[&str]| {
            CALLS.set(0);
            word_in(joined_measure, "p", "color", parts);
            CALLS.get()
        };
        for parts in [&[MEEM, HAH_MEEM, DAL][..], &["a", "bc", "d"]] {
            assert_eq!(calls(&[&parts.concat()]), 4, "SETUP: one for each letter");
            assert_eq!(calls(parts), 4, "{parts:?}");
        }
    }
}

/// A joined word that is broken keeps its letters: each line has the letters and the width it has without the color.
#[test]
fn a_joined_word_over_two_lines_breaks_as_without_the_color() {
    unsafe {
        let one = word_in(joined_measure, "p narrow", "", &["\u{645}\u{62D}\u{645}\u{62F}"]);
        assert_eq!(ends("one text", &one), [(0., 24.), (0., 20.)], "SETUP: two letters on each line");
        for (name, parts) in [
            ("an edge on each line", &[MEEM, HAH_MEEM, DAL][..]),
            ("the edge is the break", &["\u{645}\u{62D}", "\u{645}\u{62F}"]),
        ] {
            let w = word_in(joined_measure, "p narrow", "color", parts);
            assert_eq!(ends(name, &w), [(0., 24.), (0., 20.)], "{name}");
        }
    }
}

#[test]
fn an_edge_that_joins_nothing_sends_the_pieces() {
    unsafe {
        for (name, parts) in [
            ("at a space", &["\u{645}\u{62D} ", HAH_MEEM][..]),
            ("at a space of the second text", &[MEEM, " \u{62D}\u{645}"]),
            ("at a full stop", &["\u{645}\u{62D}", ". \u{62F}"]),
            ("at an Arabic question mark", &["\u{645}\u{62D}", "\u{61F}"]),
            ("at a digit", &["\u{645}\u{62D}", "12"]),
            ("at a non-joiner", &["\u{645}\u{200C}", HAH_MEEM]),
            ("at a Latin word", &["\u{645}\u{62D}", "ab"]),
            ("Hebrew", &["\u{5E9}\u{5DC}", "\u{5D5}\u{5DD}"]),
            ("Latin", &["f", "in", "d"]),
            ("Hangul", &["\u{D55C}", "\u{AE00}"]),
            ("Han and Kana", &["\u{65E5}", "\u{672C}", "\u{306E}"]),
        ] {
            assert!(word("p", "", parts).pieces() >= parts.len(), "{name}");
        }
    }
}

/// A painted box, box geometry and the sign of a cut line are drawn from the pieces only.
#[test]
fn a_joined_word_with_a_box_or_a_sign_sends_its_pieces() {
    unsafe {
        for inner in ["fill", "pad", "block"] {
            assert_eq!(word("p", inner, &[MEEM, HAH_MEEM, DAL]).pieces(), 3, "{inner}");
        }
        let long = "\u{62D}\u{645}\u{62D}\u{645}\u{62D}\u{645}\u{62D}\u{645}\u{62D}\u{645}";
        let w = word("p cut", "", &[MEEM, long, DAL]);
        let signs = decoded_paint(&w.doc, w.p).inline_texts.iter().filter(|t| t.is_ellipsis).count();
        assert_eq!(signs, 1);
    }
}

#[test]
fn the_pieces_follow_the_text() {
    unsafe {
        let mut w = word("p", "", &["\u{645}\u{62D} ", HAH_MEEM]);
        // A space at the end of a right-to-left text is a piece of its own.
        assert_eq!(w.pieces(), 3, "SETUP: the edge is at a space");
        for _ in 0..2 {
            w.doc.set_text(w.parts[0], "\u{645}\u{62D}\u{645}");
            assert_eq!(w.commit(), (1, 1), "the edge is inside the word");
            assert_eq!(w.pieces(), 2);
            assert_eq!(w.host_text(), "\u{645}\u{62D}\u{645}\u{62D}\u{645}");

            w.doc.set_style(w.parts[1], StyleKey::Color, f64::from(0xff11_2233u32), UNIT_POINT);
            assert_eq!(w.commit(), (0, 1), "a color");
            assert_eq!(w.pieces(), 2);
            w.doc.set_style(w.parts[1], StyleKey::Color, 0., crate::style_keys::UNIT_UNSET);
            w.commit();
            assert_eq!(w.commit(), (0, 0), "a commit without a change");

            w.doc.set_text(w.parts[0], "\u{645}\u{62D} ");
            assert_eq!(w.commit(), (1, 1), "the edge is at the space again");
            assert_eq!(w.pieces(), 3);
        }
    }
}

/// The word is 4 letters of 8px and 3 joins of 4px. In parts it has one join only.
const WHOLE: f32 = 44.;
const IN_PARTS: f32 = 36.;

/// The host shapes it as one text, so a box that takes its width from the text has the width of the joined word.
#[test]
fn a_joined_word_is_measured_as_one_text() {
    unsafe {
        assert_eq!(word_in(joined_measure, "fit", "", &["\u{645}\u{62D}\u{645}\u{62F}", ""]).width(), WHOLE, "SETUP: one text");
        for (inner, parts) in [
            ("", &[MEEM, HAH_MEEM, DAL][..]),
            ("color", &[MEEM, HAH_MEEM, DAL]),
            ("color", &["\u{645}\u{62D}", "\u{645}\u{62F}"]),
            ("", &[MEEM, "", "\u{62D}\u{645}\u{62F}"]),
        ] {
            let mut w = word_in(joined_measure, "fit", inner, parts);
            let filled = parts.iter().filter(|part| !part.is_empty()).count();
            assert_eq!((w.pieces(), w.width()), (filled, WHOLE), "{inner} {parts:?}");
            w.doc.commit(280., 180.);
            assert_eq!(w.width(), WHOLE, "{inner} {parts:?}: another window");
        }
        // Two words, each with an edge: 9 characters and 3 joins in each word.
        let two = word_in(joined_measure, "fit", "color", &[MEEM, "\u{62D}\u{645}\u{62F} \u{645}\u{62D}", "\u{645}\u{62F}"]);
        assert_eq!(two.width(), 9. * 8. + 6. * 4., "two words");
    }
}

/// Another font or size has its own advances. The host still draws the word as one text, so its width can differ from
/// the measured one, as before. A box changes no letter: Chromium 159.0.8154.6 gives a word of 136.33px that width with
/// a background too, and 144.33px with 8px of padding.
#[test]
fn a_joined_word_in_two_fonts_is_measured_in_parts() {
    unsafe {
        let parts = [MEEM, HAH_MEEM, DAL];
        for (inner, pieces, width) in [
            ("fill", 3, WHOLE), ("pad", 3, WHOLE + 12.), ("bold", 0, IN_PARTS), ("large", 0, IN_PARTS + 16.),
        ] {
            let w = word_in(joined_measure, "fit", inner, &parts);
            assert_eq!((w.pieces(), w.width()), (pieces, width), "{inner}");
        }
    }
}

/// The letters also join in an inline-block: Chromium 159.0.8154.6 makes it 136.33px wide with and without the edges.
#[test]
fn a_joined_word_in_an_inline_block_is_measured_as_one_text() {
    unsafe {
        let mut w = word_in(joined_measure, "fit", "block", &["ab ", ""]);
        for text in [MEEM, HAH_MEEM, DAL] {
            let n = w.doc.create_node(Tag::Text);
            w.doc.set_text(n, text);
            w.doc.insert_node(w.parts[1], n, std::ptr::null_mut());
        }
        w.commit();
        assert_eq!((w.pieces(), w.width()), (4, 24. + WHOLE));
    }
}

/// A background moves no letter and is no new layout. A text color lays a paragraph out as often as one without such a
/// word.
#[test]
fn a_background_or_a_color_leaves_a_joined_word_where_it_is() {
    unsafe {
        let mut w = word_in(joined_measure, "fit", "", &[MEEM, HAH_MEEM, DAL]);
        let mut latin = word_in(joined_measure, "fit", "", &["a", "bc", "d"]);
        let before = lines(&w);
        for on in [true, false, true] {
            let layouts = w.doc.layout_runs;
            w.background(on);
            assert_eq!((lines(&w), w.width()), (before.clone(), WHOLE), "background: {on}");
            assert_eq!(w.doc.layout_runs, layouts, "background: {on}");

            latin.background(on);
            let [joined, plain] = [&mut w, &mut latin].map(|w| {
                let layouts = w.doc.layout_runs;
                for color in [0xff11_2233u32, 0xff44_5566] {
                    w.doc.set_style(w.parts[1], StyleKey::Color, f64::from(color), UNIT_POINT);
                    w.commit();
                }
                w.doc.layout_runs - layouts
            });
            assert_eq!((lines(&w), w.width()), (before.clone(), WHOLE), "a text color");
            assert_eq!(joined, plain, "a text color, background: {on}");
        }
    }
}

/// Without an edge inside a joined word nothing is laid out again.
#[test]
fn a_background_in_another_text_is_no_new_layout() {
    unsafe {
        for parts in [["a", "b", "c"], ["\u{645}\u{62D} ", MEEM, " \u{62F}"]] {
            let mut w = word_in(joined_measure, "fit", "", &parts);
            let layouts = w.doc.layout_runs;
            for on in [true, false, true] {
                w.background(on);
            }
            assert_eq!(w.doc.layout_runs, layouts, "{parts:?}");
        }
    }
}

/// The host breaks a paragraph without pieces itself, one with a joined word in two fonts, and can get more lines than
/// the core. It has to know the sign for the words that a clamp then cuts. With the pieces it draws the lines of the
/// core, which are all there.
#[test]
fn a_host_that_breaks_the_lines_gets_the_sign_of_a_clamp() {
    unsafe {
        for clamp in ["p clamp1", "p clamp2"] {
            let mut w = word(clamp, "bold", &[MEEM, HAH_MEEM, DAL]);
            assert_eq!((w.pieces(), w.host_sign()), (0, 1), "{clamp}: the core cuts nothing");
            assert_eq!(w.commit(), (0, 0), "{clamp}: a commit without a change");

            w.doc.set_style(w.parts[1], StyleKey::BackgroundColor, f64::from(0xff00_aa00u32), UNIT_POINT);
            w.commit();
            assert_eq!((w.pieces(), w.host_sign()), (3, 0), "{clamp}: the background needs the pieces");
            w.doc.set_style(w.parts[1], StyleKey::BackgroundColor, 0., crate::style_keys::UNIT_UNSET);
            w.commit();
            assert_eq!((w.pieces(), w.host_sign()), (0, 1), "{clamp}: the background goes");

            let joined = word(clamp, "", &[MEEM, HAH_MEEM, DAL]);
            assert_eq!((joined.pieces(), joined.host_sign()), (3, 0), "{clamp}: a joined word in one font");
            let latin = word(clamp, "", &["one ", "two"]);
            assert_eq!((latin.pieces(), latin.host_sign()), (2, 0), "{clamp}: a text in pieces");
        }
        assert_eq!(word("p", "bold", &[MEEM, HAH_MEEM, DAL]).host_sign(), 0, "nothing asks for a sign");
    }
}

/// Without its pieces the host would cut the word that is too wide.
#[test]
fn a_narrow_text_in_place_of_a_joined_word_has_its_pieces() {
    unsafe {
        let mut w = word("fit", "", &[MEEM, HAH_MEEM, DAL]);
        assert_eq!(w.pieces(), 0, "SETUP: a joined word");
        for part in std::mem::take(&mut w.parts) {
            w.doc.remove_node(w.p, part);
        }
        // `fixed_measure` says one line at any width. The mock host wraps, and the first word is 124.8px wide there.
        w.doc.styled_measure = None;
        w.doc.set_text(w.p, "extraordinary tale");
        w.doc.set_style(w.p, StyleKey::Width, 40., UNIT_POINT);
        w.commit();
        assert_eq!(w.pieces(), 2);
    }
}

/// Another width breaks the paragraph again and keeps what was shaped.
#[test]
fn another_width_keeps_the_answer() {
    unsafe {
        let mut w = word("p", "", &[MEEM, HAH_MEEM, DAL]);
        w.doc.set_style(w.p, StyleKey::Width, 200., UNIT_POINT);
        w.commit();
        assert_eq!(w.pieces(), 3);
        w.doc.commit(280., 180.);
        assert_eq!(w.pieces(), 3, "another window");
    }
}
