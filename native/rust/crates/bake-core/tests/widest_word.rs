//! Which words the host is asked for to know whether one of them is wider than its box (#1159). Each word that could be too
//! wide counts, however many there are, and what the core keeps from older texts saves questions but changes no answer.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use std::cell::{Cell, RefCell};
use std::ffi::c_void;
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

/// "WWWWW" is 100px wide, and shorter than each of the others.
const NUMBERS: &str = "111111 222222 333333 444444 555555 666666 777777 888888 WWWWW";
const THIN: &str = "iiiiii llllll ililil lilili iiilll llliii iilill lliill WWWWW";
const FONT: &str = "display: block; flex-shrink: 0; font-size: 16px; line-height: 20px";
const FIXED: &str = "width: 96px; height: 20px; overflow: hidden";
const AUTO: &str = "width: 96px";

thread_local! {
    static ASKED: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    /// How often the host was asked how wide the characters of a number are.
    static NUMBERS_ASKED: Cell<usize> = const { Cell::new(0) };
}

/// "W" is the widest letter, as in most fonts.
fn advance(c: char) -> f32 {
    match c {
        'W' => 20.,
        '0'..='9' => 10.,
        'i' | 'l' | ' ' => 4.,
        _ => 8.,
    }
}

unsafe extern "C" fn measure(
    _: *mut c_void, text: *const u8, len: usize, _: f32, _: u16, limit: u8, room: f32, w: *mut f32, h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
    ASKED.with_borrow_mut(|asked| asked.push(text.to_owned()));
    let whole = text.chars().map(advance).sum::<f32>();
    let lines = if whole > room { (whole / room).ceil() } else { 1. };
    *w = whole.min(room);
    *h = 20. * if limit > 0 { lines.min(f32::from(limit)) } else { lines };
}

unsafe fn page(style: &str, words: &str) -> (Box<Doc>, *mut Node) {
    let mut doc = mock_doc();
    doc.hooks_mut().measure_text = Some(measure);
    // The characters of numbers, and of the lines that the core breaks. Neither is a question about a word.
    doc.word_advances = Some(|_, _, text, _, _, _, _| {
        NUMBERS_ASKED.set(NUMBERS_ASKED.get() + 1);
        Some(text.chars().map(advance).collect())
    });
    doc.run_advances = Some(|_, text, _, _, _, _, _| Some(text.chars().map(advance).collect()));
    doc.load_stylesheet("html, body, #root { height: 100%; margin: 0 }");
    let text = doc.create_node(Tag::Text);
    doc.set_attr(text, "style", Some(&format!("{FONT}; {style}")));
    doc.set_text(text, words);
    doc.insert_node(doc.root, text, null_mut());
    doc.commit(390., 844.);
    (doc, text)
}

/// The words the host was asked for since the last time, in order.
fn asked_words() -> Vec<String> {
    ASKED.take().into_iter().filter(|text| !text.contains(' ') && !matches!(&**text, "Ag" | "W")).collect()
}

/// The pieces of the core: their text, place and width. None when the host draws the text.
unsafe fn pieces(node: *const Node) -> Vec<(String, f32, f32, f32)> {
    (*node).text_fragments().iter().map(|p| (p.text.clone(), p.frame.x, p.frame.y, p.frame.w)).collect()
}

/// `count` different words of four Arabic letters, 32px each. Nothing but a measure tells how wide such a word is.
fn arabic(count: usize) -> String {
    let letters = ['ب', 'ت', 'ث', 'ج', 'ح', 'خ'];
    let word = |n: usize| [216, 36, 6, 1].map(|step| letters[n / step % 6]).iter().collect::<String>();
    (0..count).map(word).collect::<Vec<_>>().join(" ")
}

#[test]
fn a_word_behind_eight_longer_ones_sticks_out_whatever_text_was_there_before() {
    let mut wrong = Vec::new();
    for (style, core) in [
        (FIXED, true),
        (AUTO, true),
        ("display: flex; width: 96px", true),
        // 110px, and 90px.
        ("width: 96px; letter-spacing: 2px", true),
        ("width: 96px; height: 20px; letter-spacing: 2px", true),
        ("width: 88px; letter-spacing: -2px", true),
        ("width: 96px; letter-spacing: -2px", false),
        ("width: 101px", false),
    ] {
        for words in [NUMBERS, THIN] {
            unsafe {
                let (_new, new_text) = page(style, words);
                let want = pieces(new_text);
                if want.is_empty() == core {
                    wrong.push(format!("{words:?} {{ {style} }}, a new page: {want:?}"));
                }
                // After "1" the page knows how wide each digit is.
                for old in ["", "1", "a", NUMBERS, THIN] {
                    let (mut doc, text) = page(style, old);
                    doc.set_text(text, "2");
                    doc.commit(390., 844.);
                    doc.set_text(text, words);
                    doc.commit(390., 844.);
                    if pieces(text) != want {
                        wrong.push(format!("{words:?} {{ {style} }} after {old:?}: {:?}, not {want:?}", pieces(text)));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}:\n{}", wrong.len(), wrong.join("\n"));
}

/// At 90px only the widest word is too wide, at 60px it is too, and at 101px none is.
#[test]
fn another_width_of_the_box_gives_the_lines_of_a_new_page() {
    let mut wrong = Vec::new();
    for more in ["", "height: 20px"] {
        unsafe {
            let words = format!("{THIN} WWWW");
            let (mut doc, text) = page(&format!("width: 120px; {more}"), &words);
            for (width, core) in [(90, true), (101, false), (60, true), (90, true), (101, false)] {
                let style = format!("width: {width}px; {more}");
                doc.set_attr(text, "style", Some(&format!("{FONT}; {style}")));
                doc.commit(390., 844.);
                let (_new, new_text) = page(&style, &words);
                if pieces(text) != pieces(new_text) || pieces(text).is_empty() == core {
                    wrong.push(format!("{{ {style} }}: {:?}, a new page {:?}", pieces(text), pieces(new_text)));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}:\n{}", wrong.len(), wrong.join("\n"));
}

/// At 96px "WWWW", 80px wide, surely fits, so it is no part of the answer there. Back at 50px it counts again, also when the
/// layout still has its answer for that width.
#[test]
fn a_box_that_was_wider_for_a_moment_has_the_lines_of_a_new_page() {
    const WORDS: &str = "WWWW lllllll WWWW lllllll";
    /// The text in a box of `width`, its own or the one of its parent, and the node that has the width.
    unsafe fn at(own: bool, more: &str, width: u32) -> (Box<Doc>, *mut Node, *mut Node) {
        let (mut doc, text) = page(more, WORDS);
        if own {
            doc.set_attr(text, "style", Some(&format!("{FONT}; {more}; width: {width}px")));
            doc.commit(390., 844.);
            return (doc, text, text);
        }
        let parent = doc.create_node(Tag::View);
        doc.set_attr(parent, "style", Some(&format!("width: {width}px")));
        doc.insert_node(doc.root, parent, null_mut());
        doc.insert_node(parent, text, null_mut());
        doc.commit(390., 844.);
        (doc, parent, text)
    }
    let mut wrong = Vec::new();
    for own in [true, false] {
        for more in ["overflow: hidden", "height: 20px; overflow: hidden"] {
            unsafe {
                let (mut doc, sized, text) = at(own, more, 50);
                for (step, width) in [50, 96, 50, 96, 50].into_iter().enumerate() {
                    if step > 0 {
                        let style = if own { format!("{FONT}; {more}; width: {width}px") } else { format!("width: {width}px") };
                        doc.set_attr(sized, "style", Some(&style));
                        doc.commit(390., 844.);
                    }
                    let (_new, _, new_text) = at(own, more, width);
                    if pieces(text) != pieces(new_text) || pieces(text).is_empty() != (width == 96) {
                        let (seen, want) = (pieces(text), pieces(new_text));
                        wrong.push(format!("own width {own}, {more}, step {step}, {width}px: {seen:?}, a new page {want:?}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}:\n{}", wrong.len(), wrong.join("\n"));
}

/// The second text with a number learns its characters, all at once for the same price.
#[test]
fn a_price_that_is_there_twenty_times_is_one_question() {
    unsafe {
        let (mut doc, text) = page(FIXED, "1");
        ASKED.take();
        NUMBERS_ASKED.set(0);
        // 76px, and at most 160px by its number of characters.
        doc.set_text(text, &["$1234.50"; 20].join(" "));
        doc.commit(390., 844.);
        assert_eq!((NUMBERS_ASKED.get(), asked_words().len()), (1, 0));
        assert!(pieces(text).is_empty(), "each price fits");
    }
}

/// 52 words of two letters, which surely fit, and `more`.
fn latin(more: &str) -> String {
    let short = (0..52).map(|n| format!("{}{}", char::from(b'a' + n % 26), if n < 26 { 'a' } else { 'b' }));
    format!("{} {more}", short.collect::<Vec<_>>().join(" "))
}

/// The word that could be widest comes first. As soon as an answer is as wide as the next word can be, no other counts.
#[test]
fn a_word_that_cannot_be_the_widest_is_not_asked_for() {
    for (more, core, want) in [
        // At most 160px, and it is: seven words of at most 100px to 140px are left out.
        ("banana orange kitchen sunset marble vases WWWWWWWW papers", true, &["WWWWWWWW"][..]),
        // At most 200px, but it is only 40px wide. The next one is 120px. "banana" could be too, "vases" could not.
        ("banana llllllllll vases WWWWWW", true, &["llllllllll", "WWWWWW", "banana"][..]),
        // All fit, so each could be the one that does not.
        ("banana orange banana vases", false, &["banana", "orange", "vases"][..]),
    ] {
        for style in [FIXED, AUTO] {
            unsafe {
                ASKED.take();
                let (_doc, text) = page(style, &latin(more));
                assert_eq!(!pieces(text).is_empty(), core, "{more:?} {{ {style} }}");
                assert_eq!(asked_words(), want, "{more:?} {{ {style} }}");
            }
        }
    }
}

#[test]
fn each_different_word_of_a_long_text_is_asked_for_once() {
    unsafe {
        ASKED.take();
        let words = arabic(200);
        // Each word twice.
        let (mut doc, text) = page(AUTO, &format!("{words} {words}"));
        let mut asked = asked_words();
        let count = asked.len();
        asked.sort();
        asked.dedup();
        assert_eq!((count, asked.len()), (200, 200), "questions, and different words");
        assert!(pieces(text).is_empty(), "each word fits");
        doc.set_text(text, &format!("{words} {words}"));
        doc.commit(390., 844.);
        assert_eq!(asked_words().len(), 0, "the same text again");
    }
}

/// The page keeps 2,048 measured texts. One text of a thousand words must not push out all the others.
#[test]
fn a_very_long_text_keeps_the_widths_of_its_first_words_only() {
    unsafe {
        let (mut doc, text) = page(AUTO, "Mina Kim Mina Kim Mina Kim");
        let before = doc.text_cache.stats();
        ASKED.take();
        doc.set_text(text, &arabic(1000));
        doc.commit(390., 844.);
        let mut asked = asked_words();
        asked.sort();
        asked.dedup();
        assert_eq!(asked.len(), 1000, "different words asked for");
        let after = doc.text_cache.stats();
        assert!(after.len - before.len <= 256 + 8, "{before:?}, then {after:?}");
        assert_eq!(after.evictions, 0);
    }
}
