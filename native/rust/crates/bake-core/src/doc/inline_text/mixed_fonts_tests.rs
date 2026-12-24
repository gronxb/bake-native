//! Which paragraphs give the host placed pieces because their parts differ in font (#970).
//! Every glyph is half its font size wide (`fixed_measure`): 8px at 16px, 12px at 24px.
use super::tests::{decoded_paint, fixed_measure};
use super::*;
use crate::paint_effects::display::InlineTextCmd;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};

const CSS: &str = r#"
.p { width: 240px; font-size: 16px; line-height: 32px; font-family: One; }
.narrow { width: 64px; }
.center { text-align: center; }
.right { text-align: right; }
.justify { text-align: justify; }
.rtl { direction: rtl; }
.clamp { -webkit-line-clamp: 2; overflow: hidden; }
.link { color: #0a84ff; text-decoration: underline; }
.same { font-size: 16px; font-weight: 400; font-style: normal; font-family: One; }
.size { font-size: 24px; }
.weight { font-weight: 700; }
.style { font-style: italic; }
.family { font-family: Two; }
.list { font-family: One, Two; }
.block { display: inline-block; font-size: 24px; }
"#;

struct Paragraph {
    doc: Box<Doc<MockHostConfig>>,
    p: *mut Node,
    span: *mut Node,
}

/// `lead` and a span with `text`. `places`: the host has asked for the pieces.
unsafe fn paragraph(places: bool, class: &str, lead: &str, span_class: &str, text: &str) -> Paragraph {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(fixed_measure);
    doc.places_mixed_fonts = places;
    doc.load_stylesheet(CSS);
    let p = doc.create_node(Tag::Text);
    doc.set_class_list(p, class);
    doc.insert_node(doc.root, p, std::ptr::null_mut());
    let mut span = std::ptr::null_mut();
    for (class, text) in [("", lead), (span_class, text)] {
        span = doc.create_node(Tag::Text);
        doc.set_class_list(span, class);
        doc.set_text(span, text);
        doc.insert_node(p, span, std::ptr::null_mut());
    }
    doc.commit(300., 200.);
    Paragraph { doc, p, span }
}

impl Paragraph {
    unsafe fn texts(&self) -> Vec<InlineTextCmd> {
        decoded_paint(&self.doc, self.p).inline_texts
    }

    /// Each piece as (run, x, width, line), from left to right on each line.
    unsafe fn places(&self) -> Vec<(usize, f32, f32, u32)> {
        let mut out: Vec<_> = self.texts().iter().map(|t| (t.run, t.xywh[0], t.xywh[2], t.line)).collect();
        out.sort_by(|a, b| (a.3, a.1).partial_cmp(&(b.3, b.1)).unwrap());
        out
    }

    /// Commits and counts the paint calls for the paragraph.
    unsafe fn commit(&mut self) -> usize {
        self.doc.host.calls.clear();
        self.doc.commit(300., 200.);
        let id = MockHostConfig::view_from_raw((*self.p).view);
        let calls = self.doc.host.calls.iter();
        calls.filter(|c| matches!(c, HostCall::SetVisual { view, .. } if *view == id)).count()
    }
}

const FONTS: [&str; 5] = ["size", "weight", "style", "family", "list"];

#[test]
fn only_a_paragraph_whose_parts_differ_in_font_has_pieces() {
    unsafe {
        for class in FONTS {
            assert_eq!(paragraph(true, "p", "Hi ", class, "one").texts().len(), 2, "{class}");
        }
        for class in ["", "same", "link"] {
            let m = paragraph(true, "p", "Hi ", class, "one");
            assert!(m.texts().is_empty(), "one font: {class}");
            assert_eq!((*m.p).inline_items, 0, "one font: {class}");
        }
    }
}

#[test]
fn a_text_without_parts_has_no_pieces() {
    unsafe {
        let mut m = paragraph(true, "p", "Hi ", "size", "one");
        let plain = m.doc.create_node(Tag::Text);
        m.doc.set_class_list(plain, "p size");
        m.doc.set_text(plain, "Plain text");
        m.doc.insert_node(m.doc.root, plain, std::ptr::null_mut());
        m.doc.commit(300., 200.);
        assert_eq!((*plain).inline_items, 0);
        assert_eq!(m.texts().len(), 2, "its neighbor has them");
    }
}

#[test]
fn a_host_that_did_not_ask_gets_no_pieces() {
    unsafe {
        for class in FONTS {
            let m = paragraph(false, "p", "Hi ", class, "one");
            assert_eq!((*m.p).inline_items, 0, "{class}");
            assert!(m.texts().is_empty(), "{class}");
        }
    }
}

#[test]
fn both_fonts_stand_on_one_baseline() {
    unsafe {
        let texts = paragraph(true, "p", "Hi ", "size", "one").texts();
        assert_eq!(texts.len(), 2);
        assert_eq!(texts[0].baseline, texts[1].baseline);
        assert!(texts[1].ascent > texts[0].ascent, "the larger font reaches higher");
    }
}

#[test]
fn the_pieces_follow_text_align() {
    unsafe {
        // "Hi " is 24px and "one" 36px wide: 180px of the 240 are free.
        for (class, x) in [("p", 0.), ("p center", 90.), ("p right", 180.)] {
            let m = paragraph(true, class, "Hi ", "size", "one");
            assert_eq!(m.places(), [(0, x, 24., 0), (1, x + 24., 36., 0)], "{class}");
        }
    }
}

#[test]
fn a_justified_text_stays_with_the_host() {
    unsafe {
        // The core places no stretched spaces.
        assert!(paragraph(true, "p justify", "Hi ", "size", "one").texts().is_empty());
    }
}

#[test]
fn right_to_left_pieces_start_at_the_right_edge() {
    unsafe {
        // The word at 216..240, its space at 208..216, the larger word at 184..208.
        let m = paragraph(true, "p rtl", "אבג ", "size", "דה");
        assert_eq!(m.places(), [(1, 184., 24., 0), (0, 208., 8., 0), (0, 216., 24., 0)]);
        assert!(m.texts().iter().all(|t| t.rtl));
    }
}

#[test]
fn an_inline_box_with_a_font_of_its_own_is_placed_too() {
    unsafe {
        let m = paragraph(true, "p", "Hi ", "block", "one");
        assert_eq!(m.places(), [(0, 0., 24., 0), (1, 24., 36., 0)]);
        assert!(decoded_paint(&m.doc, m.p).inline_boxes.is_empty(), "the box itself paints nothing");
    }
}

#[test]
fn a_clamp_places_the_shown_lines_and_nothing_of_the_hidden_ones() {
    unsafe {
        // 64px hold "Hi one" (60px). Two lines fit the clamp.
        let shown = paragraph(true, "p narrow clamp", "Hi ", "size", "one two");
        let lines = |m: &Paragraph| m.texts().iter().map(|t| t.line).max();
        assert_eq!(lines(&shown), Some(1));
        assert!(!shown.texts().iter().any(|t| t.is_ellipsis));

        let cut = paragraph(true, "p narrow clamp", "Hi ", "size", "one two six");
        assert_eq!(lines(&cut), Some(1));
        assert_eq!(cut.texts().iter().filter(|t| t.is_ellipsis).count(), 1);
    }
}

#[test]
fn the_pieces_come_and_go_with_the_second_font() {
    unsafe {
        for class in FONTS {
            let mut m = paragraph(true, "p", "Hi ", "", "one");
            assert_eq!((*m.p).inline_items, 0);
            m.doc.set_class_list(m.span, class);
            assert_eq!(m.commit(), 1, "{class}");
            assert_eq!(m.texts().len(), 2, "{class}");
            m.doc.set_class_list(m.span, "");
            assert_eq!(m.commit(), 1, "{class}: gone");
            assert!(m.texts().is_empty(), "{class}: gone");
            assert_eq!((*m.p).inline_items, 0, "{class}: gone");
        }
    }
}

#[test]
fn a_color_or_a_text_of_the_same_size_sends_no_pieces_again() {
    unsafe {
        let mut m = paragraph(true, "p", "Hi ", "size", "one");
        m.doc.set_style(m.span, StyleKey::Color, f64::from(0xff11_2233u32), UNIT_POINT);
        assert_eq!(m.commit(), 0, "color");
        m.doc.set_text(m.span, "two");
        assert_eq!(m.commit(), 0, "text");
        m.doc.set_text(m.span, "longer");
        assert_eq!(m.commit(), 1, "a wider text");
    }
}
