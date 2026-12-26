//! A text with a fixed width and height can be larger than its box. The box keeps its size, but what runs out of it
//! can be scrolled to (CSS Overflow 3 §2.2). So after a change of the words or of the font the scroll range, the page
//! height and the limit of a sticky box are those of a new document with the same content (#1164).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use bake_host::{MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const LONG: &str = "a long text that has to wrap to many more lines than there is room for in its own small box";
const TEXT: &str = "width: 100px; height: 20px; flex-shrink: 0";

unsafe fn node(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.insert_node(parent, n, null_mut());
    doc.set_attr(n, "style", Some(style));
    n
}

/// Where the text stands: in a scroll view, or in the page itself.
struct Page { doc: Box<Doc>, scroll: *mut Node, sticky: *mut Node, text: *mut Node }

impl Page {
    unsafe fn new(in_scroll: bool, words: &str, size: f64) -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let scroll = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 200px; height: 40px; flex-shrink: 0");
        let sticky = node(&mut doc, scroll, Tag::View, "position: sticky; top: 0; height: 10px; flex-shrink: 0");
        let text = node(&mut doc, if in_scroll { scroll } else { root }, Tag::Text, TEXT);
        doc.set_text(text, words);
        doc.set_style(text, StyleKey::FontSize, size, UNIT_POINT);
        doc.commit(300., 100.);
        Self { doc, scroll, sticky, text }
    }

    unsafe fn range(&self) -> (f32, f32) {
        self.doc.node_scroll_metrics(self.scroll).1
    }

    unsafe fn limit(&self) -> f32 {
        let id = MockHostConfig::view_from_raw((*self.sticky).view);
        self.doc.host.views[&id].sticky.expect("a sticky box").limit_h
    }

    fn height(&self) -> f32 {
        *self.doc.host.page_heights.last().expect("a page height")
    }
}

#[derive(Clone, Copy, Debug)]
enum Change { Words, Font }

/// `seen` in a page that changed to a text that is too large, and in a new page with that text.
unsafe fn after<T: PartialEq + std::fmt::Debug>(in_scroll: bool, change: Change, seen: unsafe fn(&Page) -> T) -> (T, T) {
    let ((words, size), (new_words, new_size)) = match change {
        Change::Words => (("a", 16.), (LONG, 16.)),
        Change::Font => (("some words", 8.), ("some words", 60.)),
    };
    let mut page = Page::new(in_scroll, words, size);
    let before = seen(&page);
    match change {
        Change::Words => page.doc.set_text(page.text, new_words),
        Change::Font => page.doc.set_style(page.text, StyleKey::FontSize, new_size, UNIT_POINT),
    }
    page.doc.commit(300., 100.);
    let want = seen(&Page::new(in_scroll, new_words, new_size));
    assert_ne!(before, want, "{change:?}: the larger text has to change the answer, or this test shows nothing");
    (seen(&page), want)
}

unsafe fn range(page: &Page) -> (f32, f32) { page.range() }
unsafe fn limit(page: &Page) -> f32 { page.limit() }
unsafe fn height(page: &Page) -> f32 { page.height() }

macro_rules! same_as_new {
    ($($name:ident: $in_scroll:expr, $change:expr, $seen:expr;)*) => {$(
        #[test]
        fn $name() {
            let (shows, want) = unsafe { after($in_scroll, $change, $seen) };
            assert_eq!(shows, want);
        }
    )*};
}

same_as_new! {
    other_words_change_the_scroll_range: true, Change::Words, range;
    another_font_size_changes_the_scroll_range: true, Change::Font, range;
    other_words_change_the_sticky_limit: true, Change::Words, limit;
    another_font_size_changes_the_sticky_limit: true, Change::Font, limit;
    other_words_change_the_page_height: false, Change::Words, height;
    another_font_size_changes_the_page_height: false, Change::Font, height;
}

/// What the fast path is for, and what stays: the text fits before and after, so no layout runs.
#[test]
fn a_text_that_fits_runs_no_layout() {
    unsafe {
        let mut page = Page::new(true, "12", 14.);
        page.doc.set_text(page.text, "34");
        assert_eq!(page.doc.commit(300., 100.).layout_ms, 0.);
        assert_eq!(page.range(), Page::new(true, "34", 14.).range());
    }
}
