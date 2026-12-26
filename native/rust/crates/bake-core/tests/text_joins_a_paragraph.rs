//! For every text with `position: sticky` or `fixed` that had a view of its own and then becomes a piece of a paragraph,
//! its rectangle, the layout dump and a tap are those of a document in which it was always a piece. The paragraph draws
//! it, so nothing holds it at the edge of the page. A view that is used again later does not stick either.
//!
//! Limit: CSS takes a `fixed` piece out of the line. Here it stays in it, in both documents.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const STYLES: [&str; 2] = ["position:sticky;top:0", "position:fixed;left:2px;top:2px"];
/// The first line is 20 high at 100, so half of it is above the page now.
const SCROLLED: f32 = 110.;

struct Page { doc: Box<MockDoc>, paragraph: *mut Node, piece: *mut Node }

impl Page {
    unsafe fn new(style: &str) -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let mut add = |tag, style: &str, text: Option<&str>| {
            let node = doc.create_node(tag);
            doc.set_attr(node, "style", Some(style));
            if let Some(text) = text {
                doc.set_text(node, text);
            }
            node
        };
        let above = add(Tag::View, "height:100px;flex-shrink:0", None);
        let paragraph = add(Tag::Text, "line-height:20px;flex-shrink:0", None);
        let after = add(Tag::Text, "", Some(" and more"));
        let piece = add(Tag::Text, style, Some("piece"));
        let below = add(Tag::View, "height:3000px;flex-shrink:0", None);
        doc.insert_node(paragraph, after, null_mut());
        for node in [above, paragraph, below] {
            doc.insert_node(root, node, null_mut());
        }
        Self { doc, paragraph, piece }
    }

    unsafe fn join(&mut self) {
        let first = (&(*self.paragraph).children)[0];
        self.doc.insert_node(self.paragraph, self.piece, first);
        self.doc.commit(390., 844.);
    }

    /// It stands at the top of the page, so the scroll holds it at the edge.
    unsafe fn leave(&mut self) {
        let root = self.doc.root;
        let first = (&(*root).children)[0];
        self.doc.insert_node(root, self.piece, first);
        self.doc.commit(390., 844.);
    }

    unsafe fn scroll(&mut self) {
        let root = self.doc.root;
        self.doc.set_scroll_offset(root, 0., SCROLLED);
    }

    /// Whether each place of a grid over the first line belongs to the piece.
    unsafe fn taps(&self) -> Vec<bool> {
        let at = |i: i32| ((i % 20) as f32 * 4. + 1., (i / 20) as f32 * 4. + 1.);
        (0..200).map(|i| self.doc.hit_test(at(i).0, at(i).1) == self.piece).collect()
    }

    /// The places in the dump, without the addresses.
    unsafe fn dump(&self) -> Vec<String> {
        let dump = self.doc.layout_dump_json();
        dump.split("\"rect\":").skip(1).map(|part| part[..=part.find(']').unwrap()].to_owned()).collect()
    }

    fn sticks(&self) -> bool {
        self.doc.host.views[&MockViewId(unsafe { (*self.piece).view } as usize)].sticky.is_some()
    }
}

unsafe fn joins(style: &str) {
    let mut new = Page::new(style);
    new.join();
    new.scroll();
    let mut old = Page::new(style);
    old.leave();
    old.scroll();
    assert!(old.sticks(), "SETUP: the host holds it");
    assert_eq!(old.doc.node_rect(old.piece).y, if style == STYLES[0] { 0. } else { 2. }, "SETUP: at the edge");
    old.join();

    let taps = new.taps();
    assert!(taps.contains(&true) && taps.contains(&false), "SETUP: {taps:?}");
    assert_eq!(old.taps(), taps, "taps");
    assert_eq!(old.doc.node_rect(old.piece), new.doc.node_rect(new.piece), "rectangle");
    assert_eq!(old.dump(), new.dump(), "dump");
}

#[test]
fn a_sticky_text_that_joins_a_paragraph_does_not_stick_any_more() {
    unsafe { joins(STYLES[0]) }
}

#[test]
fn a_fixed_text_that_joins_a_paragraph_does_not_stick_any_more() {
    unsafe { joins(STYLES[1]) }
}

#[test]
fn a_view_that_is_used_again_after_a_paragraph_does_not_stick() {
    for style in STYLES {
        unsafe {
            let mut page = Page::new(style);
            page.leave();
            page.join();
            page.doc.set_attr(page.piece, "style", Some(""));
            page.leave();
            assert!(!page.sticks(), "{style}: a plain text");
            page.join();
            page.doc.set_attr(page.piece, "style", Some(style));
            page.leave();
            assert!(page.sticks(), "{style}: again");
        }
    }
}
