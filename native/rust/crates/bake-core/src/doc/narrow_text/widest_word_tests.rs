//! The exact width of the widest word where a shortcut would find a smaller one: a wrong width moves the lines of a flex
//! text (`line_width`), or leaves a word that is too wide to its host, which cuts it.
use super::super::*;
use bake_host::MockHostConfig;
use std::cell::Cell;
use std::ptr::null_mut;

thread_local! {
    /// How often the host was asked how wide the characters of a number are.
    static NUMBERS_ASKED: Cell<usize> = const { Cell::new(0) };
}

unsafe fn page(style: &str, text: &str, change: impl FnOnce(&mut Doc<MockHostConfig>)) -> (Box<Doc<MockHostConfig>>, *mut Node) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    change(&mut doc);
    let node = doc.create_node(Tag::Text);
    doc.set_attr(node, "style", Some(&format!("display: block; font-size: 16px; line-height: 20px; {style}")));
    doc.set_text(node, text);
    doc.insert_node(doc.root, node, null_mut());
    doc.commit(390., 844.);
    (doc, node)
}

/// The size of a text, as a host tells it: each "\n" ends a line, and the text is as wide as its widest line.
fn size(text: &str, advance: impl Fn(char) -> f32, limit: u8, room: f32) -> (f32, f32) {
    let (mut widest, mut lines) = (0_f32, 0_f32);
    for line in text.split('\n') {
        let whole: f32 = line.chars().map(&advance).sum();
        widest = widest.max(whole.min(room));
        lines += if whole > room { (whole / room).ceil() } else { 1. };
    }
    (widest, 20. * if limit > 0 { lines.min(f32::from(limit)) } else { lines })
}

/// The default font: each character is 3.5px wide.
unsafe extern "C" fn narrow_font(
    _: *mut std::ffi::c_void, text: *const u8, len: usize, _: f32, _: u16, limit: u8, room: f32, w: *mut f32, h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
    (*w, *h) = size(text, |_| 3.5, limit, room);
}

/// The font that the page names: each character is 9px wide. Its face for Thai did not load, so there is no answer for a
/// text with a Thai character in it, as on macOS. The default font measures all of such a text.
unsafe fn wide_font_without_thai(
    _: *mut std::ffi::c_void, _: &[String], text: &str, _: f32, _: u16, _: bool, limit: u8, room: f32, _: u8, _: u8,
) -> Option<(f32, f32)> {
    let thai = text.chars().any(|c| ('\u{E00}'..='\u{E7F}').contains(&c));
    (!thai).then(|| size(text, |_| 9., limit, room))
}

#[test]
fn a_word_is_as_wide_as_in_its_own_font_beside_words_whose_face_is_missing() {
    // 13 characters: 117px in its font, 45.5px in the default one. A no-break space has no known bound.
    let text = "iiiiiiiiii\u{A0}ii ก ข ค ง จ ฉ ช ซ";
    for style in ["font-family: Wide; width: 80px", "font-family: Wide; width: 80px; height: 20px; overflow: hidden"] {
        unsafe {
            let (_doc, node) = page(style, text, |doc| {
                doc.hooks_mut().measure_text = Some(narrow_font);
                doc.styled_measure = Some(wide_font_without_thai);
            });
            assert_eq!((*node).narrow_below.get(), 117., "{style}");
            assert!(!(*node).text_fragments().is_empty(), "{style}: the core breaks the lines");
        }
    }
}

/// "W" is the widest letter, as in most fonts.
fn advance(c: char) -> f32 {
    match c {
        'W' => 20.,
        '0'..='9' => 10.,
        _ => 8.,
    }
}

unsafe extern "C" fn letters(
    _: *mut std::ffi::c_void, text: *const u8, len: usize, _: f32, _: u16, limit: u8, room: f32, w: *mut f32, h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
    (*w, *h) = size(text, advance, limit, room);
}

/// The Arabic word has no bound and is 80px wide. The page knows the characters of the price, 68px in all. "WWWWWW" can be
/// 120px wide, and it is: the search may not end at the price.
#[test]
fn a_word_without_a_bound_and_a_known_price_do_not_hide_the_widest_word() {
    let text = "a بببببببببب ₩123456 WWWWWW iii iil ili ill lii lil";
    let hooks = |doc: &mut Doc<MockHostConfig>| {
        unsafe { doc.hooks_mut().measure_text = Some(letters) };
        doc.word_advances = Some(|_, _, text, _, _, _, _| {
            NUMBERS_ASKED.set(NUMBERS_ASKED.get() + 1);
            Some(text.chars().map(advance).collect())
        });
        doc.run_advances = Some(|_, text, _, _, _, _, _| Some(text.chars().map(advance).collect()));
    };
    unsafe {
        let style = "width: 50px; height: 20px; overflow: hidden";
        let (mut doc, node) = page(style, "1", hooks);
        NUMBERS_ASKED.set(0);
        doc.set_text(node, "₩123456");
        doc.commit(390., 844.);
        assert!(NUMBERS_ASKED.get() > 0, "SETUP: the page learns the characters of the price");
        doc.set_text(node, text);
        doc.commit(390., 844.);
        assert_eq!((*node).narrow_below.get(), 120., "after the price");
        let (_doc, node) = page(style, text, hooks);
        assert_eq!((*node).narrow_below.get(), 120., "a new page");
    }
}
