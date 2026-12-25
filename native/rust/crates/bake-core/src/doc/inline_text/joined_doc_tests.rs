//! Two texts that meet inside a word of a joined script. The host shapes each piece on its own, which would give the
//! letters at the edge the forms of a word's end, so it gets no pieces and draws the runs as one text.
//! Every glyph is half its font size wide (`fixed_measure`), so 8px at 16px.
use super::tests::{decoded_paint, fixed_measure};
use super::*;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};

const CSS: &str = r#"
.p { width: 240px; height: 24px; font-size: 16px; line-height: 24px; }
.cut { width: 60px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.fill { background-color: #eef6ff; }
.pad { padding: 0 6px; }
.block { display: inline-block; }
.clamp1 { -webkit-line-clamp: 1; overflow: hidden; }
.clamp2 { -webkit-line-clamp: 2; overflow: hidden; }
"#;

// The word "محمد", in parts.
const MEEM: &str = "\u{645}";
const HAH_MEEM: &str = "\u{62D}\u{645}";
const DAL: &str = "\u{62F}";

struct Word {
    doc: Box<Doc<MockHostConfig>>,
    p: *mut Node,
    parts: Vec<*mut Node>,
}

/// One paragraph; the second part has `inner` as its class.
unsafe fn word(class: &str, inner: &str, parts: &[&str]) -> Word {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(fixed_measure);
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

    unsafe fn host_text(&self) -> String {
        let id = MockHostConfig::view_from_raw((*self.p).view);
        let runs = &self.doc.host.views[&id].text_runs.as_ref().unwrap().runs;
        runs.iter().map(|r| r.text.as_str()).collect()
    }
}

#[test]
fn an_edge_inside_a_joined_word_sends_no_pieces() {
    unsafe {
        for (name, parts) in [
            ("a part of the word", &[MEEM, HAH_MEEM, DAL][..]),
            ("one edge", &[MEEM, "\u{62D}\u{645}\u{62F}"]),
            ("a mark at the edge", &["\u{645}\u{64F}", HAH_MEEM]),
            ("a part that is only a mark", &[MEEM, "\u{64F}", HAH_MEEM]),
            ("in a Latin line", &["see \u{645}", HAH_MEEM, "\u{62F} now"]),
            ("a joiner at the edge", &["\u{645}\u{200D}", HAH_MEEM]),
        ] {
            let w = word("p", "", parts);
            assert_eq!(w.pieces(), 0, "{name}");
            assert_eq!(w.host_text(), parts.concat(), "{name}: the host has the runs");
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
fn the_pieces_go_and_come_back_with_the_text() {
    unsafe {
        let mut w = word("p", "", &["\u{645}\u{62D} ", HAH_MEEM]);
        // A space at the end of a right-to-left text is a piece of its own.
        assert_eq!(w.pieces(), 3, "SETUP: the edge is at a space");
        for _ in 0..2 {
            w.doc.set_text(w.parts[0], "\u{645}\u{62D}\u{645}");
            assert_eq!(w.commit(), (1, 1), "the pieces are taken away");
            assert_eq!(w.pieces(), 0);
            assert_eq!(w.host_text(), "\u{645}\u{62D}\u{645}\u{62D}\u{645}");

            w.doc.set_style(w.parts[1], StyleKey::Color, f64::from(0xff11_2233u32), UNIT_POINT);
            assert_eq!(w.commit(), (0, 1), "a color");
            assert_eq!(w.pieces(), 0);
            w.doc.set_style(w.parts[1], StyleKey::Color, 0., crate::style_keys::UNIT_UNSET);
            w.commit();
            assert_eq!(w.commit(), (0, 0), "a commit without a change");

            w.doc.set_text(w.parts[0], "\u{645}\u{62D} ");
            assert_eq!(w.commit(), (1, 1), "the pieces are given again");
            assert_eq!(w.pieces(), 3);
        }
    }
}

/// The box comes and goes without a new text, so the answer for the text has to stay.
#[test]
fn a_background_gives_the_pieces_and_takes_them_away() {
    unsafe {
        let mut w = word("p", "", &[MEEM, HAH_MEEM, DAL]);
        let layouts = w.doc.layout_runs;
        for _ in 0..2 {
            w.doc.set_style(w.parts[1], StyleKey::BackgroundColor, f64::from(0xff00_aa00u32), UNIT_POINT);
            w.commit();
            assert_eq!(w.pieces(), 3);
            w.doc.set_style(w.parts[1], StyleKey::BackgroundColor, 0., crate::style_keys::UNIT_UNSET);
            w.commit();
            assert_eq!(w.pieces(), 0);
        }
        assert_eq!(w.doc.layout_runs, layouts, "SETUP: only the style changed");
    }
}

/// The host breaks a paragraph without pieces itself, and can get more lines than the core. It has to know the sign
/// for the words that a clamp then cuts. With the pieces it draws the lines of the core, which are all there.
#[test]
fn a_host_that_breaks_the_lines_gets_the_sign_of_a_clamp() {
    unsafe {
        for clamp in ["p clamp1", "p clamp2"] {
            let mut w = word(clamp, "", &[MEEM, HAH_MEEM, DAL]);
            assert_eq!((w.pieces(), w.host_sign()), (0, 1), "{clamp}: the core cuts nothing");
            assert_eq!(w.commit(), (0, 0), "{clamp}: a commit without a change");

            w.doc.set_style(w.parts[1], StyleKey::BackgroundColor, f64::from(0xff00_aa00u32), UNIT_POINT);
            w.commit();
            assert_eq!((w.pieces(), w.host_sign()), (3, 0), "{clamp}: the background needs the pieces");
            w.doc.set_style(w.parts[1], StyleKey::BackgroundColor, 0., crate::style_keys::UNIT_UNSET);
            w.commit();
            assert_eq!((w.pieces(), w.host_sign()), (0, 1), "{clamp}: the background goes");

            let latin = word(clamp, "", &["one ", "two"]);
            assert_eq!((latin.pieces(), latin.host_sign()), (2, 0), "{clamp}: a text in pieces");
        }
        assert_eq!(word("p", "", &[MEEM, HAH_MEEM, DAL]).host_sign(), 0, "nothing asks for a sign");
    }
}

/// Another width breaks the paragraph again and keeps what was shaped.
#[test]
fn another_width_keeps_the_answer() {
    unsafe {
        let mut w = word("p", "", &[MEEM, HAH_MEEM, DAL]);
        w.doc.set_style(w.p, StyleKey::Width, 200., UNIT_POINT);
        w.commit();
        assert_eq!(w.pieces(), 0);
        w.doc.commit(280., 180.);
        assert_eq!(w.pieces(), 0, "another window");
    }
}
