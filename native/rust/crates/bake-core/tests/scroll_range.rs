//! The host hears how far a scroll view can scroll: once for each new view, then only when the range is another number
//! of device pixels. So a host that keeps the size of the content never has to guess it from the frames of children.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::{node::Node, style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const SCROLL: &str = "overflow: scroll; width: 200px; height: 40px; flex-shrink: 0";
/// Lines of 20 px, of up to ten letters each, in a box of one line.
const TEXT: &str = "font-size: 16px; line-height: 20px; width: 100px; height: 20px; flex-shrink: 0";
const THREE_LINES: &str = "one two three four five";
const FOUR_LINES: &str = "one two three four five six seven";
const NONE: [(f32, f32); 0] = [];

unsafe fn node(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.insert_node(parent, n, null_mut());
    doc.set_attr(n, "style", Some(style));
    n
}

struct Page { doc: Box<Doc>, scroll: *mut Node, child: *mut Node }

impl Page {
    /// Not committed yet.
    unsafe fn new(tag: Tag, style: &str) -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let scroll = node(&mut doc, root, Tag::ScrollView, SCROLL);
        let child = node(&mut doc, scroll, tag, style);
        Self { doc, scroll, child }
    }

    unsafe fn text(words: &str) -> Self {
        let mut page = Self::new(Tag::Text, TEXT);
        page.doc.set_text(page.child, words);
        page
    }

    /// The ranges that the host hears of in a commit. All are for the view that the scroll view has after it.
    unsafe fn commit(&mut self) -> Vec<(f32, f32)> {
        self.doc.host.scroll_ranges.clear();
        self.doc.host.calls.clear();
        self.doc.commit(300., 100.);
        let view = MockHostConfig::view_from_raw((*self.scroll).view);
        self.doc.host.scroll_ranges.iter().map(|told| {
            assert_eq!(told.view, view, "the view of the scroll view");
            (told.x, told.y)
        }).collect()
    }
}

#[test]
fn a_new_page_tells_its_range_once() {
    unsafe {
        for (words, range) in [("one", 0.), (THREE_LINES, 20.), (FOUR_LINES, 40.)] {
            let mut page = Page::text(words);
            assert_eq!(page.commit(), [(0., range)], "{words}");
            assert_eq!(page.commit(), NONE, "{words}: nothing changed");
        }
    }
}

#[test]
fn a_change_inside_a_child_of_the_same_size_tells_the_new_range() {
    unsafe {
        let mut page = Page::text("one");
        assert_eq!(page.commit(), [(0., 0.)]);
        page.doc.set_text(page.child, FOUR_LINES);
        assert_eq!(page.commit(), [(0., 40.)], "a text that is written later");
        page.doc.set_attr(page.child, "style", Some(&TEXT.replace("line-height: 20px", "line-height: 40px")));
        assert_eq!(page.commit(), [(0., 120.)], "a style alone");
        page.doc.set_text(page.child, "one");
        assert_eq!(page.commit(), [(0., 0.)], "a shorter text");
    }
}

#[test]
fn a_wider_grandchild_tells_a_range_sideways() {
    unsafe {
        let mut page = Page::new(Tag::View, "width: 160px; height: 20px; flex-shrink: 0");
        let child = page.child;
        let inside = node(&mut page.doc, child, Tag::View, "width: 160px; height: 20px");
        assert_eq!(page.commit(), [(0., 0.)]);
        page.doc.set_attr(inside, "style", Some("width: 300px; height: 20px"));
        assert_eq!(page.commit(), [(100., 0.)]);
    }
}

/// A host that got the offset first would hold it at the end of the old range.
#[test]
fn the_new_range_comes_before_the_offset_that_it_limits() {
    unsafe {
        let mut page = Page::text(FOUR_LINES);
        page.commit();
        page.doc.set_scroll_offset(page.scroll, 0., 40.);
        page.doc.set_text(page.child, THREE_LINES);
        assert_eq!(page.commit(), [(0., 20.)]);
        let moved = page.doc.host.calls.iter().position(|call| matches!(call, HostCall::SetScrollTo { .. }));
        let moved = moved.expect("the offset goes to the new end");
        assert!(page.doc.host.scroll_ranges[0].calls_before <= moved, "the range, then the offset");
    }
}

/// A first screen from a `.baked` file. Its views are made in the first commit, so none of them waits for its range.
#[test]
fn a_first_screen_from_a_file_tells_its_range_in_the_first_commit() {
    unsafe {
        let mut built = mock_doc();
        let mut parent = built.root;
        for (tag, width, height) in [(Tag::ScrollView, 200., 40.), (Tag::View, 100., 60.)] {
            let made = built.create_node(tag);
            for (key, value) in [(StyleKey::Width, width), (StyleKey::Height, height), (StyleKey::FlexShrink, 0.)] {
                built.set_style(made, key, value, UNIT_POINT);
            }
            if tag == Tag::ScrollView {
                // 2 is `scroll`.
                built.set_style(made, StyleKey::Overflow, 2., UNIT_POINT);
            }
            built.insert_node(parent, made, null_mut());
            parent = made;
        }
        let bytes = encode_baked_from_doc(&built, "", 0, 0, 300., 100.);

        let mut doc = mock_doc();
        load_baked(&mut doc, &bytes, None).expect("a first screen");
        let scroll = (&(*doc.root).children)[0];
        let child = (&(*scroll).children)[0];
        assert!((*scroll).view.is_null() && doc.host.scroll_ranges.is_empty(), "the file alone makes no view");
        let mut page = Page { doc, scroll, child };
        assert_eq!(page.commit(), [(0., 20.)], "the first commit");
        let view = (*scroll).view;
        // JavaScript takes the nodes over, with their views.
        page.doc.set_style(child, StyleKey::Height, 90., UNIT_POINT);
        assert_eq!(page.commit(), [(0., 50.)], "a change after it");
        assert_eq!((*scroll).view, view, "the same view");
    }
}

#[test]
fn a_view_that_is_made_again_hears_the_same_range() {
    unsafe {
        let mut page = Page::new(Tag::View, "height: 60px; flex-shrink: 0");
        let root = page.doc.root;
        page.doc.remove_node(root, page.scroll);
        page.scroll = node(&mut page.doc, root, Tag::View, SCROLL);
        node(&mut page.doc, page.scroll, Tag::View, "height: 60px; flex-shrink: 0");
        assert_eq!(page.commit(), [(0., 20.)]);
        let first = (*page.scroll).view;
        page.doc.set_attr(page.scroll, "style", Some(&SCROLL.replace("scroll", "visible")));
        assert_eq!(page.commit(), NONE, "no scroll view");
        page.doc.set_attr(page.scroll, "style", Some(SCROLL));
        assert_eq!(page.commit(), [(0., 20.)], "a scroll view again");
        assert_ne!((*page.scroll).view, first, "another view, or this test shows nothing");
    }
}

#[test]
fn less_than_a_device_pixel_is_no_new_range() {
    unsafe {
        let height = |px: f32| format!("height: {px}px; flex-shrink: 0");
        let mut page = Page::new(Tag::View, &height(100.));
        page.doc.dpr = 2.;
        assert_eq!(page.commit(), [(0., 60.)]);
        page.doc.set_attr(page.child, "style", Some(&height(100.125)));
        assert_eq!(page.commit(), NONE, "a quarter of a pixel");
        page.doc.set_attr(page.child, "style", Some(&height(100.5)));
        assert_eq!(page.commit(), [(0., 60.5)], "a pixel");
    }
}

/// The page has its own call, `set_page_height`.
#[test]
fn a_page_that_scrolls_tells_no_range() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        node(&mut doc, root, Tag::View, "height: 900px; flex-shrink: 0");
        doc.commit(300., 100.);
        assert!(doc.host.scroll_ranges.is_empty());
    }
}

/// The hot path: a price in a box where it fits.
#[test]
fn a_thousand_prices_tell_no_range() {
    unsafe {
        let mut page = Page::text("$1000.00");
        assert_eq!(page.commit(), [(0., 0.)]);
        for tick in 1..=1000 {
            page.doc.set_text(page.child, &format!("${}.25", 1000 + tick));
            assert_eq!(page.commit(), NONE, "tick {tick}");
        }
    }
}
