//! Which sign a cut line ends in, "…" or three full stops, and what the host is asked and told.
//! Every glyph is 8px at 16px (`fixed_measure`). The sign is measured by the host's own callback:
//! "…" is 10px, "..." is 24px.
use super::tests::{decoded_paint, fixed_measure};
use super::*;
use crate::baked::{encode_baked_from_doc, load_baked};
use bake_host::{CUT_AT_LETTER, HostCall, MockHostConfig, NativeHostConfig, OwnedTextRuns};
use std::cell::{Cell, RefCell};

const CSS: &str = r#"
.p { width: 100px; font-size: 16px; line-height: 20px; overflow: hidden; font-family: Block, Fallback; }
.cut { white-space: nowrap; text-overflow: ellipsis; }
.nowrap { white-space: nowrap; }
.clamp1 { -webkit-line-clamp: 1; }
.clamp2 { -webkit-line-clamp: 2; }
.clamp9 { -webkit-line-clamp: 9; }
.big { font-size: 20px; }
.own { font-size: 24px; font-weight: 700; font-family: Span; }
"#;
const LONG: &str = "abcdefghijklmnopqrstuvwxyz";

type Doc = crate::doc::Doc<MockHostConfig>;
/// The sign, the font size and the families of one question.
type Question = (String, f32, String);

thread_local! {
    static ASKED: RefCell<Vec<Question>> = const { RefCell::new(Vec::new()) };
    /// Whether the first available font of every list lacks "…".
    static LACKS: Cell<bool> = const { Cell::new(false) };
}

unsafe fn sign_width(
    _: *mut std::ffi::c_void, families: &[String], sign: &str, size: f32, _: u16, _: bool, _: u8,
) -> Option<f32> {
    ASKED.with_borrow_mut(|asked| asked.push((sign.to_owned(), size, families.join(", "))));
    match sign {
        "…" => (!LACKS.get()).then_some(size * 0.625),
        "..." => Some(size * 1.5),
        other => panic!("{other} is no sign"),
    }
}

/// The signs and sizes the host was asked for since the last call.
fn asked() -> Vec<(String, f32)> {
    ASKED.take().into_iter().map(|(sign, size, _)| (sign, size)).collect()
}

fn questions(list: &[(&str, f32)]) -> Vec<(String, f32)> {
    list.iter().map(|&(sign, size)| (sign.to_owned(), size)).collect()
}

fn new_doc(lacks: bool) -> Box<Doc> {
    LACKS.set(lacks);
    ASKED.take();
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(fixed_measure);
    doc.ellipsis_width = Some(sign_width);
    doc
}

/// A text of its own, which the host lays out.
unsafe fn add_plain(doc: &mut Doc, classes: &str, text: &str) -> *mut Node {
    let p = doc.create_node(Tag::Text);
    doc.set_class_list(p, classes);
    doc.set_text(p, text);
    doc.insert_node(doc.root, p, std::ptr::null_mut());
    p
}

/// A paragraph with spans, `(class, text)` each, which the core lays out.
unsafe fn add_paragraph(doc: &mut Doc, classes: &str, spans: &[(&str, &str)]) -> *mut Node {
    let p = doc.create_node(Tag::Text);
    doc.set_class_list(p, classes);
    doc.insert_node(doc.root, p, std::ptr::null_mut());
    for (class, text) in spans {
        let span = doc.create_node(Tag::Text);
        doc.set_class_list(span, class);
        doc.set_text(span, text);
        doc.insert_node(p, span, std::ptr::null_mut());
    }
    p
}

/// What is added to the sign for `classes`: `nowrap` texts are cut at a letter, clamped ones where their line ends.
fn place(classes: &str) -> u8 {
    if classes.contains("cut") { CUT_AT_LETTER } else { 0 }
}

unsafe fn sent(doc: &Doc, node: *mut Node) -> OwnedTextRuns {
    let view = MockHostConfig::view_from_raw((*node).view);
    doc.host.views[&view].text_runs.clone().expect("the host has the text")
}

/// Where the sign stands and how wide it is.
unsafe fn sign_box(doc: &Doc, node: *mut Node) -> (f32, f32) {
    let paint = decoded_paint(doc, node);
    let sign = paint.inline_texts.iter().find(|t| t.is_ellipsis).expect("a sign");
    (sign.xywh[0], sign.xywh[2])
}

unsafe fn sign_text(node: *mut Node) -> String {
    (*node).text_fragments().iter().find(|f| f.is_ellipsis).expect("a sign").text.clone()
}

#[test]
fn a_font_without_the_sign_is_asked_for_three_full_stops_and_the_cut_uses_their_width() {
    unsafe {
        // 100px hold eleven 8px glyphs beside a 10px "…", nine beside 24px of full stops.
        for (lacks, want, signs) in [
            (false, (88., 10.), &[("…", 16.)][..]),
            (true, (72., 24.), &[("…", 16.), ("...", 16.)][..]),
        ] {
            let mut doc = new_doc(lacks);
            doc.load_stylesheet(CSS);
            let p = add_paragraph(&mut doc, "p cut", &[("", LONG)]);
            doc.commit(300., 200.);
            assert_eq!(asked(), questions(signs), "lacks {lacks}");
            let (x, w) = sign_box(&doc, p);
            assert!((x - want.0).abs() <= 0.05 && (w - want.1).abs() <= 0.05, "lacks {lacks}: {x}, {w}");
        }
    }
}

#[test]
fn the_host_is_told_which_sign_a_cut_text_ends_in() {
    unsafe {
        for (lacks, sign) in [(false, 1), (true, 2)] {
            for classes in ["p cut", "p clamp1"] {
                let mut doc = new_doc(lacks);
                doc.load_stylesheet(CSS);
                let plain = add_plain(&mut doc, classes, "several words that wrap past line one");
                let spans = add_paragraph(&mut doc, classes, &[("", "several words that wrap past line one")]);
                doc.commit(300., 200.);
                assert_eq!(sent(&doc, plain).text_overflow, sign | place(classes), "{classes}, lacks {lacks}: plain text");
                assert_eq!(sent(&doc, spans).text_overflow, sign | place(classes), "{classes}, lacks {lacks}: paragraph");
            }
        }
    }
}

/// A box that is narrower than a word gets its lines from the core, and a wider one from the host.
#[test]
fn the_sign_goes_with_the_pieces_of_a_narrow_text_and_comes_back_without_them() {
    unsafe {
        let mut doc = new_doc(false);
        // `fixed_measure` says one line at any width. The mock host wraps, and its glyphs are 9.6px wide: the first word
        // is 124.8px, both together are 163.2px.
        doc.styled_measure = None;
        doc.load_stylesheet(CSS);
        let text = add_plain(&mut doc, "p clamp2", "extraordinary two");
        for (width, pieces, sign) in [(100., 2, 0), (200., 0, 1), (100., 2, 0)] {
            doc.set_style(text, StyleKey::Width, width, UNIT_POINT);
            doc.commit(300., 200.);
            assert_eq!(((*text).inline_items, sent(&doc, text).text_overflow), (pieces, sign), "{width}px");
        }
    }
}

/// One line in a box that is narrower than its first word: under `nowrap` the host cuts it, at a letter, and under a clamp
/// the core does. Chromium 159.0.8154.6 keeps the same letters for both (nowrap.cjs, "long first word"). A clamp that hides
/// no line gives no sign of its own.
#[test]
fn a_line_narrower_than_its_first_word_is_cut_by_the_host_or_by_the_core() {
    unsafe {
        let (several, one) = ("extraordinary two", "extraordinary");
        for (classes, text, overflow, pieces) in [
            ("p cut", several, 1 | CUT_AT_LETTER, &[][..]),
            ("p cut", one, 1 | CUT_AT_LETTER, &[]),
            ("p cut clamp1", several, 1 | CUT_AT_LETTER, &[]),
            ("p clamp1 dots", several, 1, &["extraordina", "…"]),
            ("p clamp1 dots", one, 1, &["extraordina", "…"]),
            ("p clamp1", several, 1, &["extraordina", "…"]),
            ("p clamp1", one, 0, &["extraordinary"]),
        ] {
            let mut doc = new_doc(false);
            doc.load_stylesheet(CSS);
            doc.load_stylesheet(".dots { text-overflow: ellipsis; }");
            let node = add_plain(&mut doc, classes, text);
            doc.commit(300., 200.);
            let placed: Vec<&str> = (*node).text_fragments().iter().map(|f| f.text.as_str()).collect();
            assert_eq!((sent(&doc, node).text_overflow, &placed[..]), (overflow, pieces), "{classes}: {text}");
        }
    }
}

#[test]
fn an_uncut_paragraph_has_no_sign() {
    unsafe {
        for classes in ["p cut", "p clamp1"] {
            let mut doc = new_doc(false);
            doc.load_stylesheet(CSS);
            let p = add_paragraph(&mut doc, classes, &[("", "fits")]);
            doc.commit(300., 200.);
            assert_eq!(sent(&doc, p).text_overflow, 0, "{classes}");
            assert_eq!(asked(), questions(&[]), "{classes}");
            // The sign comes when the text no longer fits.
            doc.set_text((&(*p).children)[0], "several words that wrap past line one");
            doc.commit(300., 200.);
            assert_eq!(sent(&doc, p).text_overflow, 1 | place(classes), "{classes}, longer");
        }
    }
}

/// A host that breaks the lines itself can get more of them than the core made room for. Under a clamp the words of the
/// last one would be gone without a sign, and without a clamp they would stand below the box.
#[test]
fn an_uncut_paragraph_is_drawn_with_the_lines_of_the_core() {
    unsafe {
        for (classes, second) in [("p clamp2", ""), ("p clamp2", "own"), ("p", ""), ("p", "own")] {
            let mut doc = new_doc(false);
            doc.load_stylesheet(CSS);
            doc.load_stylesheet(".own { font-size: 16px; }");
            let p = add_paragraph(&mut doc, classes, &[("", "one two "), (second, "three four")]);
            doc.commit(300., 200.);
            assert_eq!((*p).applied.frame.map(|f| f.h), Some(40.), "SETUP: two lines, {classes} {second}");
            assert_eq!(sent(&doc, p).text_overflow, 0, "SETUP: nothing is cut, {classes} {second}");
            let lines: std::collections::BTreeSet<u32> =
                decoded_paint(&doc, p).inline_texts.iter().map(|t| t.line).collect();
            assert_eq!(lines.into_iter().collect::<Vec<_>>(), [0, 1], "the host has both lines, {classes} {second}");
        }
    }
}

/// The text goes out after the paragraph was laid out, so the host never gets "no sign" first and the sign after it.
#[test]
fn a_paragraph_that_is_cut_is_sent_once_with_its_sign() {
    unsafe fn overflows_sent(doc: &mut Doc, node: *mut Node) -> Vec<u8> {
        let p = MockHostConfig::view_from_raw((*node).view);
        std::mem::take(&mut doc.host.calls)
            .into_iter()
            .filter_map(|call| match call {
                HostCall::SetText { view, runs } if view == p => Some(runs.text_overflow),
                _ => None,
            })
            .collect()
    }
    // With spaces: a clamp cuts lines, and one long word is one line.
    let words = "several words that wrap past line one";
    unsafe {
        for classes in ["p cut", "p clamp1"] {
            let mut doc = new_doc(false);
            doc.load_stylesheet(CSS);
            doc.load_stylesheet(".fade { transition: color 200ms linear; }");
            let p = add_paragraph(&mut doc, &format!("{classes} fade"), &[("", words), ("own", words)]);
            doc.commit(300., 200.);
            assert_eq!(overflows_sent(&mut doc, p), [1 | place(classes)], "{classes}: first mount");

            let [first, second] = [0, 1].map(|i| (&(*p).children)[i]);
            doc.set_text(first, "a");
            doc.set_text(second, "b");
            doc.commit(300., 200.);
            assert_eq!(overflows_sent(&mut doc, p), [0], "{classes}: it fits now");
            doc.set_text(second, words);
            doc.commit(300., 200.);
            assert_eq!(overflows_sent(&mut doc, p), [1 | place(classes)], "{classes}: it is cut again");

            // A frame of a transition goes another way than a commit of the app.
            doc.set_style(p, StyleKey::Color, f64::from(0xff00_aa00u32), UNIT_POINT);
            doc.commit(300., 200.);
            overflows_sent(&mut doc, p);
            doc.tick_motion_and_flush(100.);
            overflows_sent(&mut doc, p);
            doc.tick_motion_and_flush(200.);
            assert_eq!(overflows_sent(&mut doc, p), [1 | place(classes)], "{classes}: a frame of a transition");
        }
    }
}

/// A clamp that cuts nothing moves no piece. Links and their accessibility frames come from these pieces on every host.
#[test]
fn a_clamp_that_cuts_nothing_changes_no_piece_of_the_paragraph() {
    unsafe {
        let css = ".rtl { direction: rtl; } .spaced { letter-spacing: 2px; } .line { text-decoration: underline; }";
        for look in ["", "rtl", "spaced", "line"] {
            let mut doc = new_doc(false);
            doc.load_stylesheet(CSS);
            doc.load_stylesheet(css);
            let spans = [("", "one two "), ("line", "three four"), ("", " five six")];
            let [free, clamped] = ["p", "p clamp9"].map(|p| add_paragraph(&mut doc, &format!("{p} {look}"), &spans));
            doc.commit(300., 400.);
            let pieces = |p: *mut Node| -> Vec<_> {
                let place = |f: &PaintFragment| (f.frame.x, f.frame.y, f.frame.w, f.frame.h, f.baseline);
                (*p).text_fragments().iter().map(|f| (f.run, f.text.clone(), place(f), f.line, f.rtl, f.is_ellipsis)).collect()
            };
            assert!(pieces(free).iter().any(|piece| piece.3 > 0), "SETUP: more than one line, {look}");
            assert_eq!(pieces(clamped), pieces(free), "{look}");
            assert_eq!(sent(&doc, clamped).runs, sent(&doc, free).runs, "{look}");
            assert_eq!([free, clamped].map(|p| sent(&doc, p).text_overflow), [0, 0], "{look}");
        }
    }
}

#[test]
fn the_sign_has_the_font_of_the_block_and_not_of_the_span() {
    unsafe {
        // Cut in a letter of the span, and in the block's own text behind it.
        for (case, spans) in [("inside", [("", "ab "), ("own", LONG)]), ("behind", [("own", "ab"), ("", LONG)])] {
            let mut doc = new_doc(true);
            doc.load_stylesheet(CSS);
            let p = add_paragraph(&mut doc, "p cut", &spans);
            doc.commit(300., 200.);
            let run = sent(&doc, p).runs.last().cloned().expect("runs");
            assert_eq!((run.font_family.as_str(), run.font_size, run.weight), ("Block, Fallback", 16., 400), "{case}");
            for (_, size, families) in ASKED.take() {
                assert_eq!((size, families.as_str()), (16., "Block, Fallback"), "{case}");
            }
            assert_eq!(sign_text(p), "...", "{case}");
        }
    }
}

#[test]
fn another_size_asks_for_the_width_again_but_not_whether_the_font_has_the_sign() {
    unsafe {
        let mut doc = new_doc(true);
        doc.load_stylesheet(CSS);
        let p = add_paragraph(&mut doc, "p cut", &[("", LONG)]);
        doc.commit(300., 200.);
        assert_eq!(asked(), questions(&[("…", 16.), ("...", 16.)]));

        doc.set_class_list(p, "p cut big");
        doc.commit(300., 200.);
        assert_eq!(asked(), questions(&[("...", 20.)]), "another size");

        let (dark, rtl, locale) = (doc.dark_mode, doc.rtl, doc.locale.clone());
        doc.set_environment(dark, 3., rtl, &locale);
        doc.commit(300., 200.);
        assert_eq!(asked(), questions(&[("...", 20.)]), "another scale");

        // The same size at the same scale is known.
        doc.set_text((&(*p).children)[0], "zyxwvutsrqponmlkjihgfedcba");
        doc.commit(300., 200.);
        assert_eq!(asked(), questions(&[]), "another text");
    }
}

#[test]
fn a_plain_text_asks_once_for_a_font_and_not_again_for_a_size() {
    unsafe {
        let mut doc = new_doc(true);
        doc.load_stylesheet(CSS);
        let first = add_plain(&mut doc, "p cut", LONG);
        let second = add_plain(&mut doc, "p cut", "zyxwvutsrqponmlkjihgfedcba");
        doc.commit(300., 200.);
        assert_eq!(asked(), questions(&[("…", 16.), ("...", 16.)]));
        doc.set_class_list(first, "p cut big");
        doc.set_text(second, "another text that is cut");
        doc.commit(300., 200.);
        assert_eq!(asked(), questions(&[]));
        assert_eq!([first, second].map(|n| sent(&doc, n).text_overflow), [2 | CUT_AT_LETTER; 2]);
    }
}

#[test]
fn a_font_that_is_registered_later_can_bring_the_sign() {
    unsafe {
        let mut doc = new_doc(true);
        doc.load_stylesheet(CSS);
        let plain = add_plain(&mut doc, "p cut", LONG);
        let spans = add_paragraph(&mut doc, "p cut", &[("", LONG)]);
        doc.commit(300., 200.);
        assert_eq!([plain, spans].map(|n| sent(&doc, n).text_overflow), [2 | CUT_AT_LETTER; 2], "before");
        assert_eq!(sign_text(spans), "...", "before");

        LACKS.set(false);
        doc.invalidate_font_metrics();
        doc.commit(300., 200.);
        assert_eq!([plain, spans].map(|n| sent(&doc, n).text_overflow), [1 | CUT_AT_LETTER; 2], "after");
        assert_eq!(sign_text(spans), "…", "after");
        let (x, w) = sign_box(&doc, spans);
        assert!((x - 88.).abs() <= 0.05 && (w - 10.).abs() <= 0.05, "laid out again: {x}, {w}");
    }
}

#[test]
fn a_text_that_needs_no_sign_asks_nothing() {
    unsafe {
        for classes in ["p", "p nowrap"] {
            let mut doc = new_doc(true);
            doc.load_stylesheet(CSS);
            let plain = add_plain(&mut doc, classes, LONG);
            let spans = add_paragraph(&mut doc, classes, &[("", LONG)]);
            doc.commit(300., 200.);
            assert_eq!(asked(), questions(&[]), "{classes}");
            assert_eq!([plain, spans].map(|n| sent(&doc, n).text_overflow), [0, 0], "{classes}");
        }
    }
}

#[test]
fn a_first_screen_from_a_file_asks_as_a_new_node_does() {
    unsafe {
        // The file is written where the font has "…", and opened where it does not.
        let mut source = new_doc(false);
        source.load_stylesheet(CSS);
        for kind in ["p cut", "p clamp1"] {
            let p = source.create_baked_node(Tag::Text);
            source.set_class_list(p, kind);
            source.set_text(p, "several words that wrap past line one");
            source.insert_node(source.root, p, std::ptr::null_mut());
        }
        source.commit(300., 200.);
        let file = encode_baked_from_doc(&source, CSS, 0, 0x1234, 300., 200.);

        let mut doc = new_doc(true);
        load_baked(&mut doc, &file, Some(0x1234)).expect("the file loads");
        doc.commit(300., 200.);
        let texts = (*doc.root).children.clone();
        assert_eq!(texts.len(), 2);
        assert_eq!(asked(), questions(&[("…", 16.), ("...", 16.)]));
        for (node, kind) in texts.into_iter().zip(["p cut", "p clamp1"]) {
            assert_eq!(sent(&doc, node).text_overflow, 2 | place(kind), "{kind}");
        }
    }
}

/// Chromium 159.0.8154.6 (docs/design/cut-words/nowrap.cjs) cuts "Cache the product list and more" in 120px as
/// "Cache the pro…" under `nowrap` and as "Cache the…" under a clamp of one line. The host cannot know which one it is.
#[test]
fn a_text_on_one_line_and_a_text_clamped_to_one_line_are_not_the_same_for_the_host() {
    unsafe {
        let text = "several words that wrap past line one";
        let mut doc = new_doc(false);
        doc.load_stylesheet(CSS);
        let node = add_plain(&mut doc, "p clamp1", text);
        doc.commit(300., 200.);
        let clamped = sent(&doc, node);
        doc.set_class_list(node, "p cut");
        doc.commit(300., 200.);
        let one_line = sent(&doc, node);
        assert_eq!([clamped.max_lines, one_line.max_lines], [1, 1]);
        assert_eq!([clamped.text_overflow, one_line.text_overflow], [1, 1 | CUT_AT_LETTER], "the change is sent");
        doc.set_class_list(node, "p clamp1");
        doc.commit(300., 200.);
        assert_eq!(sent(&doc, node).text_overflow, 1, "and back");
        // With both, `nowrap` leaves one line, and the clamp has nothing to cut.
        doc.set_class_list(node, "p cut clamp2");
        doc.commit(300., 200.);
        assert_eq!(sent(&doc, node).text_overflow, 1 | CUT_AT_LETTER, "both");
    }
}

/// Measured in the same script: the one line of a `nowrap` text is the last line of the clamp too, so the box clips it.
#[test]
fn a_clamp_gives_a_text_on_one_line_no_sign() {
    unsafe {
        for classes in ["p nowrap clamp1", "p nowrap clamp2"] {
            let mut doc = new_doc(false);
            doc.load_stylesheet(CSS);
            let plain = add_plain(&mut doc, classes, LONG);
            let spans = add_paragraph(&mut doc, classes, &[("", LONG)]);
            doc.commit(300., 200.);
            assert_eq!([plain, spans].map(|n| sent(&doc, n).text_overflow), [0, 0], "{classes}");
        }
    }
}

/// Measured in the same script ("line break in a part"): the text goes on after the clamp's last line, so that line ends
/// in the sign.
#[test]
fn a_clamp_cuts_a_text_on_one_line_at_a_line_break_in_a_part() {
    unsafe {
        for (lacks, sign) in [(false, 1), (true, 2)] {
            let mut doc = new_doc(lacks);
            doc.load_stylesheet(CSS);
            doc.load_stylesheet(".pre { white-space: pre; }");
            let p = add_paragraph(&mut doc, "p nowrap clamp1", &[("pre", "one line\nand a second")]);
            doc.commit(300., 200.);
            assert_eq!(sign_text(p), if lacks { "..." } else { "…" }, "SETUP: the core cuts it");
            assert_eq!(sent(&doc, p).text_overflow, sign, "lacks {lacks}");
        }
    }
}
