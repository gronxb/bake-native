//! Kerning over the seam between two texts of one font. The law: for every text, giving a part of it another color
//! alone moves no letter and no line break. Chromium 159.0.8154.6 kerns over a change of color ("AV" in Arial at
//! 44px: 55.44px as one text, 55.45px with a red "V", 58.70px without kerning).
//! The font of these tests is `kerned`: every letter is half its font size wide, and `KERNING` is added for a pair.
use super::tests::decoded_paint;
use super::*;
use bake_host::{MockHostConfig, NativeHostConfig};
use std::cell::RefCell;

const CSS: &str = r#"
.fit { position: absolute; font-size: 16px; line-height: 24px; white-space: pre-line; }
.p { font-size: 16px; line-height: 24px; }
.right { width: 200px; text-align: right; }
.w37 { width: 37px; }
.w36 { width: 36px; }
.w30 { width: 30px; }
.w28 { width: 28px; }
.w13 { width: 13px; }
.w12 { width: 12px; }
.end { text-align: right; }
.anywhere { overflow-wrap: anywhere; }
.rtl { direction: rtl; }
.spaced { letter-spacing: 2px; }
.tight { letter-spacing: -1px; }
.tint { color: #cc0000; }
.bold { font-weight: 700; }
.large { font-size: 32px; }
.numeric { font-variant-numeric: tabular-nums; }
.pad { padding-left: 4px; }
.margin { margin-left: 4px; }
.border { border-left: 4px solid #0a84ff; }
.block { display: inline-block; }
.pulled { margin-left: -4px; padding-left: 4px; }
.raised { vertical-align: super; }
.shifted { vertical-align: 2px; }
.frame { background-color: #eeeeee; border-top: 2px solid #0a84ff; }
"#;

/// CSS px at a font size of 16px. Kerning also pushes letters apart. "fi" is a ligature, narrower than its letters.
/// "\u{62F}\u{645}" are Arabic letters that do not join.
const KERNING: &[(&str, f32)] = &[
    ("AV", -3.), ("VA", -3.), ("To", -2.), ("LT", -2.), ("P.", -3.), (" T", -1.), ("T ", -1.), ("qj", 2.),
    ("가,", -2.), ("가나", -3.), ("fi", -4.), ("\u{5DC}\u{5D5}", -4.), ("\u{62F}\u{645}", 3.), ("A\u{5D5}", -3.),
];

thread_local! {
    static MEASURED: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// The width of `text` in the font. Bold has no kerning: a pair measured in the wrong one of two fonts shows.
fn ink(text: &str, size: f32, weight: u16) -> f32 {
    let kerning = |at: usize| KERNING.iter().find(|(pair, _)| text[at..].starts_with(pair)).map_or(0., |(_, k)| *k);
    let pairs: f32 = if weight < 700 { text.char_indices().map(|(at, _)| kerning(at)).sum() } else { 0. };
    text.chars().filter(|&c| c != '\u{200D}').count() as f32 * size * 0.5 + pairs * size / 16.
}

unsafe fn kerned(
    _ctx: *mut std::ffi::c_void, _families: &[String], text: &str, size: f32, weight: u16, _italic: bool,
    _word_break: u8, _letter_spacing: f32, _white_space: u8, _font_variant_numeric: u8,
) -> Option<(f32, f32)> {
    MEASURED.with_borrow_mut(|all| all.push(text.to_owned()));
    Some((ink(text, size, weight), size * 1.25))
}

struct Para {
    doc: Box<Doc<MockHostConfig>>,
    p: *mut Node,
}

/// Where a piece of text stands: its first byte in the paragraph, its text, its line and its left edge.
#[derive(Debug)]
struct Piece {
    at: usize,
    text: String,
    line: usize,
    x: f32,
}

/// A paragraph with one text for each part, given as (class, text).
unsafe fn para(class: &str, parts: &[(&str, &str)]) -> Para {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(kerned);
    doc.load_stylesheet(CSS);
    let p = add(&mut doc, class, parts);
    doc.commit(300., 200.);
    Para { doc, p }
}

unsafe fn add(doc: &mut Doc<MockHostConfig>, class: &str, parts: &[(&str, &str)]) -> *mut Node {
    let p = doc.create_node(Tag::Text);
    doc.set_class_list(p, class);
    doc.insert_node(doc.root, p, std::ptr::null_mut());
    for (class, text) in parts {
        let n = doc.create_node(Tag::Text);
        doc.set_class_list(n, class);
        doc.set_text(n, text);
        doc.insert_node(p, n, std::ptr::null_mut());
    }
    p
}

impl Para {
    unsafe fn width(&self) -> f32 {
        self.doc.host.views[&MockHostConfig::view_from_raw((*self.p).view)].frame.unwrap().w
    }

    /// In the order of the text.
    unsafe fn pieces(&self) -> Vec<Piece> {
        let view = &self.doc.host.views[&MockHostConfig::view_from_raw((*self.p).view)];
        let runs = &view.text_runs.as_ref().unwrap().runs;
        let mut out: Vec<Piece> = decoded_paint(&self.doc, self.p)
            .inline_texts
            .iter()
            .map(|t| Piece {
                at: runs[..t.run].iter().map(|r| r.text.len()).sum::<usize>() + t.utf8_start,
                text: runs[t.run].text[t.utf8_start..t.utf8_end].to_owned(),
                line: t.line as usize,
                x: t.xywh[0],
            })
            .collect();
        out.sort_by_key(|piece| piece.at);
        out
    }
}

/// Where the letter at `at` starts in a text of one color, from the start of the text.
fn start(text: &str, at: usize, spacing: f32) -> f32 {
    let letter = text[at..].chars().next().unwrap().len_utf8();
    ink(&text[..at + letter], 16., 400) - 8. + text[..at].chars().count() as f32 * spacing
}

fn near(got: f32, want: f32, what: &str) {
    assert!((got - want).abs() <= 0.05, "{what}: {got}, want {want}");
}

/// Every way to give the end of `text` another color.
fn cuts(text: &str) -> impl Iterator<Item = [(&'static str, &str); 2]> {
    text.char_indices().skip(1).map(move |(at, _)| [("", &text[..at]), ("tint", &text[at..])])
}

#[test]
fn a_color_alone_moves_no_letter() {
    unsafe {
        for (class, spacing) in [("fit", 0.), ("fit spaced", 2.), ("fit tight", -1.)] {
            for text in ["AV", "To", "LT", "P.", "a To", "AVAVA", "qj", "가,", "x fi", "plain"] {
                let want = ink(text, 16., 400) + text.chars().count() as f32 * spacing;
                if spacing == 0. {
                    near(para(class, &[("", text)]).width(), want, &format!("SETUP: {text:?} in one color"));
                }
                for parts in cuts(text) {
                    let what = format!("{class}: {parts:?}");
                    let para = para(class, &parts);
                    near(para.width(), want, &format!("{what}: the box"));
                    let pieces = para.pieces();
                    assert!(pieces.len() >= 2, "SETUP: {what}: drawn in pieces");
                    for piece in pieces {
                        near(piece.x, start(text, piece.at, spacing), &format!("{what}: {:?}", piece.text));
                    }
                }
            }
        }
    }
}

/// Three texts, one of them a single letter: it has a seam on each side.
#[test]
fn a_letter_with_a_color_is_kerned_on_both_sides() {
    unsafe {
        let para = para("fit", &[("", "A"), ("tint", "V"), ("", "A")]);
        near(para.width(), 18., "the box");
        let places: Vec<f32> = para.pieces().iter().map(|piece| piece.x).collect();
        assert_eq!(places, [0., 5., 10.]);
    }
}

/// An empty text between two letters is no edge.
#[test]
fn an_empty_text_does_not_end_the_kerning() {
    unsafe {
        near(para("fit", &[("", "A"), ("tint", ""), ("", "V")]).width(), 13., "the box");
    }
}

#[test]
fn a_color_alone_moves_no_line_break() {
    unsafe {
        // "ab AV" is 37px wide with its kerning, and 40px without.
        for (class, lines) in [("p w37", 1), ("p w36", 2)] {
            for parts in cuts("ab AV") {
                let pieces = para(class, &parts).pieces();
                assert_eq!(pieces.last().unwrap().line, lines - 1, "{class}: {parts:?}: {pieces:?}");
            }
        }
    }
}

/// The two letters are on two lines, so the second one starts at the edge of the box.
#[test]
fn a_line_that_breaks_at_the_seam_has_no_kerning_there() {
    unsafe {
        let pieces = para("p w30", &[("", "ab "), ("tint", "To")]).pieces();
        let last = pieces.last().unwrap();
        assert_eq!((last.text.as_str(), last.line, last.x), ("To", 1, 0.));
        // A forced break.
        let broken = para("fit", &[("", "A\n"), ("tint", "V")]);
        near(broken.width(), 8., "the box");
        assert_eq!(broken.pieces().last().unwrap().x, 0.);
    }
}

/// The line ends inside a word, exactly between the two texts: neither line has a part of the kerning.
#[test]
fn a_word_cut_at_the_seam_has_no_kerning_there() {
    unsafe {
        for (class, first, second, places) in [
            ("p w12 anywhere", "A", "V", [0., 0.]),
            ("p w28 anywhere", "abA", "Vab", [0., 0.]),
            // Each line is 24px wide in a box of 28px.
            ("p w28 anywhere end", "abA", "Vab", [4., 4.]),
            // Korean breaks between two syllables without `overflow-wrap`.
            ("p w12", "가", "나", [0., 0.]),
        ] {
            let pieces = para(class, &[("", first), ("tint", second)]).pieces();
            let got: Vec<_> = pieces.iter().map(|piece| (piece.text.as_str(), piece.line, piece.x)).collect();
            assert_eq!(got, [(first, 0, places[0]), (second, 1, places[1])], "{class}");
        }
    }
}

/// "AV" is 13px wide with its kerning, so it is not cut in a box of 13px.
#[test]
fn a_word_that_fits_with_its_kerning_is_not_cut() {
    unsafe {
        let pieces = para("p w13 anywhere", &[("", "A"), ("tint", "V")]).pieces();
        assert_eq!(pieces.iter().map(|piece| (piece.line, piece.x)).collect::<Vec<_>>(), [(0, 0.), (0, 5.)]);
    }
}

/// An update, not a mount: a text gets a color, another one and none after the first layout.
#[test]
fn a_color_that_changes_later_moves_no_letter() {
    unsafe {
        for (class, first, second, width) in [("fit", "A", "V", 13.), ("p w37", "ab A", "V", 37.)] {
            let text = format!("{first}{second}");
            let mut para = para(class, &[("", first), ("", second)]);
            let node = *(*para.p).children.as_ptr().add(1);
            for step in ["the first layout", "tint", "a color of its own", ""] {
                match step {
                    "the first layout" => {}
                    "a color of its own" => {
                        para.doc.set_style(node, StyleKey::Color, f64::from(0xff11_2233u32), UNIT_POINT)
                    }
                    class => para.doc.set_class_list(node, class),
                }
                para.doc.commit(300., 200.);
                let what = format!("{class}: {step:?}");
                near(para.width(), width, &format!("{what}: the box"));
                for piece in para.pieces() {
                    assert_eq!(piece.line, 0, "{what}: {piece:?}");
                    near(piece.x, start(&text, piece.at, 0.), &format!("{what}: {:?}", piece.text));
                }
            }
        }
    }
}

#[test]
fn the_alignment_uses_the_width_with_the_kerning() {
    unsafe {
        let pieces = para("p right", &[("", "A"), ("tint", "V")]).pieces();
        assert_eq!(pieces.iter().map(|piece| piece.x).collect::<Vec<_>>(), [187., 192.]);
    }
}

/// The text runs to the left: the second letter is the left one, and it is the one that moves.
#[test]
fn right_to_left_the_left_piece_moves() {
    unsafe {
        let para = para("fit rtl", &[("", "\u{5DC}"), ("tint", "\u{5D5}")]);
        near(para.width(), 12., "the box");
        assert_eq!(para.pieces().iter().map(|piece| piece.x).collect::<Vec<_>>(), [4., 0.]);
    }
}

/// Chromium ends the kerning at each of these, or shapes the two letters apart.
#[test]
fn another_font_or_a_box_ends_the_kerning() {
    unsafe {
        for (name, second, place, width) in [
            ("another weight", "bold", 8., 16.),
            ("another size", "large", 8., 24.),
            ("another numeric form", "numeric", 8., 16.),
            ("padding", "pad", 12., 20.),
            ("a margin", "margin", 12., 20.),
            ("a border", "border", 12., 20.),
            ("a margin and a padding that add up to nothing", "pulled", 8., 16.),
            ("a raised text", "raised", 8., 16.),
            ("a text 2px higher", "shifted", 8., 16.),
        ] {
            let para = para("fit", &[("", "A"), (second, "V")]);
            near(para.width(), width, &format!("{name}: the box"));
            near(para.pieces()[1].x, place, name);
        }
        // The letter spacing stands behind each letter. Equal on both sides it switches ligatures off in Chromium, but
        // not the kerning.
        near(para("fit spaced", &[("", "A"), ("tint", "V")]).width(), 17., "the same letter spacing");
        near(para("fit", &[("", "A"), ("spaced", "V")]).width(), 18., "another letter spacing");
        near(para("fit", &[("", "A"), ("block", "V")]).width(), 16., "an inline-block");
        near(para("fit", &[("", "A"), ("", "\u{5D5}")]).width(), 16., "another direction");
    }
}

/// A background and a border above the text take no room on the line.
#[test]
fn a_box_without_an_edge_on_the_line_keeps_the_kerning() {
    unsafe {
        let para = para("fit", &[("", "A"), ("frame", "V")]);
        near(para.width(), 13., "the box");
        assert_eq!(para.pieces()[1].x, 5.);
        let paint = decoded_paint(&para.doc, para.p);
        assert_eq!((paint.inline_boxes[0].xywh[0], paint.inline_boxes[0].xywh[2]), (5., 8.), "the background");
    }
}

/// The host draws a paragraph with a joined word in two fonts as one text and breaks its lines itself. Android does not
/// kern over a color there, so a narrower box would break the line. Limit: such a paragraph has no kerning over an edge
/// with a painted box either, which makes pieces of it.
#[test]
fn a_paragraph_that_the_host_draws_as_one_text_has_no_kerning_of_its_own() {
    unsafe {
        let mut para = para("fit", &[("", "\u{645}"), ("bold", "\u{62D}"), ("", " A"), ("tint", "V")]);
        near(para.width(), 40., "the box");
        assert_eq!((*para.p).inline_items, 0, "SETUP: no pieces");
        // A box that is painted makes pieces of it.
        let last = *(*para.p).children.last().unwrap();
        para.doc.set_class_list(last, "frame");
        para.doc.commit(300., 200.);
        assert!((*para.p).inline_items > 0, "SETUP: pieces");
        near(para.width(), 40., "the box of the pieces");
    }
}

/// With a color alone the core places the pieces of the joined word, and "AV" beside it is kerned.
#[test]
fn a_paragraph_with_a_joined_word_in_one_font_is_kerned() {
    unsafe {
        let para = para("fit", &[("", "\u{645}"), ("tint", "\u{62D}"), ("", " A"), ("tint", "V")]);
        near(para.width(), 37., "the box");
    }
}

/// Two letters of a joining script in one font are measured as one text, 19px here, over every edge of an inline box:
/// Chromium 159.0.8154.6 joins over padding and a border too, where CSS Text has the other rule. Only an inline-block
/// ends the word (`docs/design/cut-words/box-edges.cjs`).
#[test]
fn letters_of_a_joining_script_are_one_text_over_the_edge_of_a_box() {
    unsafe {
        for (inner, width) in [("tint", 19.), ("frame", 19.), ("pad", 23.), ("block", 16.)] {
            let para = para("fit", &[("", "\u{62F}"), (inner, "\u{645}")]);
            assert_eq!(para.pieces().len(), 2, "SETUP: {inner}: drawn in pieces");
            near(para.width(), width, inner);
        }
    }
}

/// The same font on a host that shapes a text in one call, each part of it apart. The advances are those of the letters.
fn shaped(
    _: &[String], text: &str, size: f32, weight: u16, _: bool, direction: RunDirection<'_>, _: u8,
) -> Option<Vec<f32>> {
    MEASURED.with_borrow_mut(|all| all.push(text.to_owned()));
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut widths = Vec::new();
    for (end, _) in direction.parts(units.len()) {
        let part = String::from_utf16(&units[widths.len()..end]).unwrap();
        let mut before = 0.;
        for (at, c) in part.char_indices() {
            let width = ink(&part[..at + c.len_utf8()], size, weight);
            widths.push(width - before);
            if part[..at + c.len_utf8()].ends_with("fi") {
                // One sign: its width stands at the first letter.
                let second = std::mem::take(widths.last_mut().unwrap());
                let first = widths.len() - 2;
                widths[first] += second;
            }
            widths.extend((1..c.len_utf16()).map(|_| 0.));
            before = width;
        }
    }
    Some(widths)
}

/// On Android each question is a JNI call. A pair goes with the question about the second text, so a seam adds none.
#[test]
fn a_pair_is_no_question_of_its_own() {
    unsafe {
        for (class, first, second, pair, places) in [
            ("fit", "A", "V", "AV", [0., 5.]),
            ("fit", "😀A", "Vb", "AV", [0., 13.]),
            ("fit rtl", "\u{5DC}", "\u{5D5}", "\u{5DC}\u{5D5}", [4., 0.]),
        ] {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.run_advances = Some(shaped);
            doc.load_stylesheet(CSS);
            // The first paragraph asks for the pair too, the second one knows it. An empty text asks nothing.
            for known in [false, true] {
                MEASURED.take();
                let p = add(&mut doc, class, &[("", first), ("", ""), ("tint", second)]);
                doc.commit(300., 200.);
                let asked = MEASURED.take();
                // The pair, and then each of its letters.
                let second_question = if known { second.to_owned() } else { format!("{second}{pair}{pair}") };
                assert_eq!(asked, [first.to_owned(), second_question], "{first}|{second}, known: {known}");
                let para = Para { doc, p };
                let got: Vec<f32> = para.pieces().iter().map(|piece| piece.x).collect();
                assert_eq!(got, places, "{first}|{second}, known: {known}");
                doc = para.doc;
            }
        }
    }
}

/// Letter spacing switches ligatures off. Chromium 159.0.8154.6, "f" and a red "i" in Constantia at 44px: 25.70px as the
/// ligature is, and with 2px of spacing 31.17px as without ligatures. Both spacings are in one document, in both orders.
#[test]
fn a_ligature_says_nothing_about_letters_with_spacing() {
    unsafe {
        // "x fi" is 32px wide, and 28px with its ligature.
        let cases = [("fit", 28., 20.), ("fit spaced", 40., 30.), ("fit tight", 28., 21.)];
        for order in [[0, 1, 2], [2, 1, 0]] {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.run_advances = Some(shaped);
            doc.load_stylesheet(CSS);
            for (class, width, place) in order.map(|i| cases[i]) {
                let p = add(&mut doc, class, &[("", "x f"), ("tint", "i")]);
                doc.commit(300., 200.);
                let para = Para { doc, p };
                near(para.width(), width, &format!("{class}: the box"));
                near(para.pieces().last().unwrap().x, place, &format!("{class}: the \"i\""));
                doc = para.doc;
            }
        }
        // Kerning stays with a spacing.
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.run_advances = Some(shaped);
        doc.load_stylesheet(CSS);
        let p = add(&mut doc, "fit spaced", &[("", "A"), ("tint", "V")]);
        doc.commit(300., 200.);
        near(Para { doc, p }.width(), 17., "\"AV\" with spacing");
    }
}

#[test]
fn a_text_in_one_color_measures_no_pair() {
    unsafe {
        MEASURED.take();
        para("fit", &[("", "AVATo")]);
        let measured = MEASURED.take();
        assert!(!measured.is_empty(), "SETUP: the font was asked");
        for text in measured {
            assert!("AVATo".starts_with(&text) || text == "Ag", "{text:?} was measured");
        }
    }
}

/// One pair more than the cache keeps. The paragraph keeps its kerning itself, so no frame measures a pair again.
#[test]
fn a_paragraph_with_more_pairs_than_are_kept_measures_none_again() {
    unsafe {
        let letters: Vec<String> = (0..514).map(|i| char::from_u32(0xAC00 + i).unwrap().to_string()).collect();
        let parts: Vec<(&str, &str)> =
            letters.iter().enumerate().map(|(i, letter)| (["", "tint"][i % 2], letter.as_str())).collect();
        MEASURED.take();
        let mut para = para("p", &parts);
        let pairs = || MEASURED.take().iter().filter(|text| text.chars().count() == 2 && *text != "Ag").count();
        assert_eq!(pairs(), 513, "each pair once");
        let first = (&(*para.p).children)[0];
        for frame in 0..3 {
            para.doc.commit(300., 200.);
            assert_eq!(pairs(), 0, "frame {frame}: nothing changed");
            para.doc.set_class_list(first, ["tint", ""][frame % 2]);
            para.doc.commit(300., 200.);
            assert_eq!(pairs(), 0, "frame {frame}: another color");
            para.doc.commit(280. - 20. * frame as f32, 200.);
            assert_eq!(pairs(), 0, "frame {frame}: another width");
        }
    }
}

/// The key names a font by its families, and a font that is loaded later can answer for the same name.
#[test]
fn a_pair_is_measured_again_when_the_fonts_change() {
    unsafe {
        MEASURED.take();
        let mut para = para("fit", &[("", "A"), ("tint", "V")]);
        let pairs = || MEASURED.take().iter().filter(|text| *text == "AV").count();
        assert_eq!(pairs(), 1);
        para.doc.invalidate_font_metrics();
        para.doc.commit(300., 200.);
        assert_eq!(pairs(), 1);
        near(para.width(), 13., "the box");
    }
}

/// The first part ends in "A" and has another word in each paragraph, so only the pair is the same.
#[test]
fn a_pair_is_measured_once_for_all_paragraphs() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(kerned);
        doc.load_stylesheet(CSS);
        MEASURED.take();
        let mut last = std::ptr::null_mut();
        for i in 0..500 {
            last = add(&mut doc, "fit", &[("", &format!("{i} A")), ("tint", "V")]);
        }
        doc.commit(300., 200.);
        let width = doc.host.views[&MockHostConfig::view_from_raw((*last).view)].frame.unwrap().w;
        near(width, 6. * 8. - 3., "\"499 AV\" has its kerning");
        assert_eq!(MEASURED.take().iter().filter(|text| *text == "AV").count(), 1);
    }
}
