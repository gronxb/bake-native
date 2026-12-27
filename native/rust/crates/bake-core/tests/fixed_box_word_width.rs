//! A new text in a box of fixed width and height with a word that could be too wide (#1164). The host is asked how wide
//! that word is. It does not break the whole text into lines for it, because it does that when it draws.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{doc::HostFontMetrics, node::Node, tags::Tag};
use bake_host::HostCall;
use std::cell::{Cell, RefCell};
use std::ffi::c_void;
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

/// Half an em for each character: a word of 9 is 72px wide. By the size of its font it could be 144px.
const BOX: &str = "width: 104px; height: 20px; font-size: 16px; line-height: 20px";
const WORD: &str = "Workspace";
const WORDS: &str = "Workspace Dashboard";
/// 160px.
const LONG: &str = "Internationalization";

thread_local! {
    /// The text and the width of the room of each question.
    static ASKED: RefCell<Vec<(String, f32)>> = const { RefCell::new(Vec::new()) };
    /// How much wider than its room a line may be before the host breaks it.
    static SLACK: Cell<f32> = const { Cell::new(0.) };
}

fn size(text: &str, em: f32, room: f32) -> (f32, f32) {
    ASKED.with_borrow_mut(|asked| asked.push((text.to_owned(), room)));
    let whole = text.chars().count() as f32 * em / 2.;
    let lines = if whole <= room + SLACK.get() { 1. } else { (whole / room).ceil() };
    (whole.min(room), 20. * lines)
}

unsafe extern "C" fn measure(
    _: *mut c_void, text: *const u8, len: usize, em: f32, _: u16, _: u8, room: f32, w: *mut f32, h: *mut f32,
) {
    (*w, *h) = size(std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap(), em, room);
}

unsafe fn node(doc: &mut Doc, parent: *mut Node, style: &str, words: &str) -> *mut Node {
    let n = doc.create_node(Tag::Text);
    doc.set_attr(n, "style", Some(style));
    if !words.is_empty() {
        doc.set_text(n, words);
    }
    doc.insert_node(parent, n, null_mut());
    n
}

unsafe fn commit(doc: &mut Doc) {
    doc.commit(390., 844.);
}

/// A page as high as the window, so that more lines in the box change nothing that scrolls.
unsafe fn empty(scale: f32) -> Box<Doc> {
    let mut doc = mock_doc();
    doc.dpr = scale;
    doc.hooks_mut().measure_text = Some(measure);
    doc.load_stylesheet("html, body, #root { height: 100%; margin: 0 }");
    doc
}

unsafe fn page(scale: f32, style: &str, words: &str) -> (Box<Doc>, *mut Node) {
    let mut doc = empty(scale);
    let root = doc.root;
    let text = node(&mut doc, root, &format!("display: block; flex-shrink: 0; {style}"), words);
    commit(&mut doc);
    (doc, text)
}

/// The questions since the last time: how many break lines or are for more than a word, and how many are for the width
/// of a word. "Ag" and "W" are asked once for each font.
fn asked() -> (usize, usize) {
    let asked: Vec<_> = ASKED.take().into_iter().filter(|(text, _)| !matches!(&**text, "Ag" | "W")).collect();
    let words = asked.iter().filter(|(text, room)| room.is_infinite() && !text.contains(' ')).count();
    (asked.len() - words, words)
}

/// The pieces of the core: their text, place and width. None when the host draws the text.
unsafe fn pieces(node: *const Node) -> Vec<(String, f32, f32, f32)> {
    (*node).text_fragments().iter().map(|p| (p.text.clone(), p.frame.x, p.frame.y, p.frame.w)).collect()
}

#[test]
fn an_update_asks_only_for_the_width_of_the_words_in_doubt() {
    let mut wrong = Vec::new();
    for (more, words, widths) in [
        ("", WORD, 1),
        ("", WORDS, 2),
        ("letter-spacing: 1px", WORD, 1),
        ("letter-spacing: 1px", WORDS, 2),
        // Exactly as wide as the word.
        ("width: 72px", WORD, 1),
        ("overflow: hidden", WORDS, 2),
        ("-webkit-line-clamp: 1", WORDS, 2),
    ] {
        unsafe {
            let (mut doc, text) = page(1., &format!("{BOX}; {more}"), "a");
            let layouts = doc.layout_runs;
            asked();
            // From a word that surely fits, the same text again, and back to it.
            for (step, new, want) in
                [("new", words, (0, widths)), ("again", words, (0, 0)), ("short", "b", (0, 0)), ("back", words, (0, 0))]
            {
                doc.set_text(text, new);
                commit(&mut doc);
                let seen = asked();
                if seen != want {
                    wrong.push(format!("{words:?} {{ {more} }}, {step}: {seen:?} whole texts and words, not {want:?}"));
                }
                assert!(pieces(text).is_empty(), "{words:?} {{ {more} }}, {step}: its words fit");
            }
            assert_eq!(doc.layout_runs, layouts, "{words:?} {{ {more} }}");
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// The control: green before the repair too.
#[test]
fn a_word_that_is_too_wide_is_drawn_as_in_a_new_page() {
    for (more, words) in [
        ("", LONG),
        ("", "Workspace Internationalization"),
        ("letter-spacing: 5px", WORD),
        ("letter-spacing: 5px", WORDS),
        ("overflow: hidden", LONG),
        ("-webkit-line-clamp: 1", LONG),
        ("width: 71px", WORDS),
    ] {
        unsafe {
            let style = format!("{BOX}; {more}");
            let (mut doc, text) = page(1., &style, "a");
            for old in ["b", WORD, LONG] {
                doc.set_text(text, old);
                commit(&mut doc);
                doc.set_text(text, words);
                commit(&mut doc);
                let (_new, new_text) = page(1., &style, words);
                assert!(!pieces(new_text).is_empty(), "SETUP: {words:?} {{ {more} }}");
                assert_eq!(pieces(text), pieces(new_text), "{words:?} {{ {more} }} after {old:?}");
            }
        }
    }
}

/// The control: the core broke the old text, and the host draws the new one.
#[test]
fn a_word_that_fits_goes_back_to_the_host_without_a_measure_of_the_whole_text() {
    unsafe {
        let (mut doc, text) = page(1., BOX, LONG);
        assert!(!pieces(text).is_empty(), "SETUP: the core has pieces");
        asked();
        doc.host.calls.clear();
        doc.set_text(text, WORD);
        commit(&mut doc);
        assert!(pieces(text).is_empty());
        assert_eq!(asked(), (0, 1));
        let sent = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count();
        assert_eq!(sent, 1, "the host gets the text once");
    }
}

/// The control at the edge. A width is rounded up to 1/64 device px in both ways, and half of that is noise in both. A
/// host may keep a line that is a unit wider than its box: then that counts, also when the word alone is too wide.
#[test]
fn a_box_as_wide_as_its_word_gives_an_update_the_answer_of_a_new_page() {
    let mut by_core = Vec::new();
    for scale in [1., 2.625, 3.] {
        let unit = 1. / (64. * scale);
        for slack in [0., unit] {
            SLACK.set(slack);
            for units in [-3., -2., -1., -0.5, 0., 0.5, 1.] {
                for words in [WORD, WORDS] {
                    unsafe {
                        let style = format!("{BOX}; width: {}px", 72. + units * unit);
                        let (mut doc, text) = page(scale, &style, "a");
                        doc.set_text(text, words);
                        commit(&mut doc);
                        let (_new, new_text) = page(scale, &style, words);
                        assert_eq!(pieces(text), pieces(new_text), "{words:?}, {units} units at {scale}, slack {slack}");
                        // Half a unit is on no grid: who draws it does not matter here, only that it is the same one.
                        if (scale, words, units.fract()) == (1., WORD, 0.) {
                            by_core.push((slack > 0., units, !pieces(text).is_empty()));
                        }
                    }
                }
            }
        }
    }
    SLACK.set(0.);
    let core = |keeps: bool| -> Vec<f32> {
        by_core.iter().filter(|(slack, _, core)| *slack == keeps && *core).map(|(_, units, _)| *units).collect()
    };
    assert_eq!(core(false), [-3., -2., -1.], "a whole unit too narrow");
    assert_eq!(core(true), [-3., -2.], "the host keeps a line that is one unit wider");
}

/// "Wide" has letters twice as wide.
unsafe fn two_fonts() -> Box<Doc> {
    let mut doc = empty(1.);
    doc.styled_measure = Some(|_, families, text, em, _, _, _, room, _, _| {
        Some(size(text, if families.first().is_some_and(|name| name == "Wide") { 2. * em } else { em }, room))
    });
    doc.styled_font_metrics =
        Some(|_, _, _, _, _| Some(HostFontMetrics { normal_line_height: 20., ..HostFontMetrics::default() }));
    doc
}

#[test]
fn a_word_in_doubt_is_asked_for_in_its_own_font() {
    unsafe {
        let mut doc = two_fonts();
        let root = doc.root;
        let texts = ["Plain", "Wide", "Plain"].map(|font| {
            let style = format!("display: block; flex-shrink: 0; {BOX}; font-family: {font}");
            node(&mut doc, root, &style, "a")
        });
        commit(&mut doc);
        asked();
        doc.set_text(texts[0], WORD);
        commit(&mut doc);
        assert_eq!(asked(), (0, 1), "72px in 104px");
        doc.set_text(texts[1], WORD);
        commit(&mut doc);
        assert_ne!(asked().1, 0, "the width in one font is not the one in another");
        doc.set_text(texts[2], WORD);
        commit(&mut doc);
        assert_eq!(asked(), (0, 0), "the font of the first text");
        assert_eq!(texts.map(|text| !pieces(text).is_empty()), [false, true, false], "144px in 104px");
    }
}

/// The control: a text with inner spans is a paragraph. It runs a layout, and each span is measured in its own font.
#[test]
fn a_new_text_in_an_inner_span_is_measured_in_the_font_of_the_span() {
    unsafe fn spans(words: [&str; 2]) -> (Box<Doc>, *mut Node, [*mut Node; 2]) {
        let mut doc = two_fonts();
        let root = doc.root;
        let text = node(&mut doc, root, &format!("display: block; flex-shrink: 0; {BOX}; font-family: Plain"), "");
        let mut fonts = ["Plain", "Wide"].into_iter().zip(words);
        let inner = [(); 2].map(|()| {
            let (font, words) = fonts.next().unwrap();
            node(&mut doc, text, &format!("display: inline; font-family: {font}"), words)
        });
        commit(&mut doc);
        (doc, text, inner)
    }
    unsafe {
        let mut widths = Vec::new();
        for (at, words) in [(0, [WORD, "a"]), (1, ["a", WORD])] {
            let (mut doc, text, inner) = spans(["a", "a"]);
            doc.set_text(inner[at], words[at]);
            commit(&mut doc);
            let (_new, new_text, _) = spans(words);
            assert_eq!(pieces(text), pieces(new_text), "{words:?}");
            widths.push(pieces(text).iter().map(|piece| piece.3).fold(0., f32::max));
        }
        assert!(widths[1] > 1.5 * widths[0], "the span with the wide font is wider: {widths:?}");
    }
}
