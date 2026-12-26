//! A text with a fixed width and height can be larger than its box. The box keeps its size, but what runs out of it
//! can be scrolled to (CSS Overflow 3 §2.2). So after a change of the words or of the font the scroll range and the
//! limit of a sticky box are those of a new document with the same content (#1164).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const LONG: &str = "a long text that has to wrap to many more lines than there is room for in its own small box";
const TEXT: &str = "width: 100px; height: 20px; flex-shrink: 0";
/// Words and a height for them: lines of 20 px, of up to ten letters each.
const LINES: &str = "font-size: 16px; line-height: 20px; width: 100px; height: 20px; flex-shrink: 0";

unsafe fn node(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.insert_node(parent, n, null_mut());
    doc.set_attr(n, "style", Some(style));
    n
}

/// A scroll view with a sticky box and the text.
struct Page { doc: Box<Doc>, scroll: *mut Node, sticky: *mut Node, text: *mut Node }

/// Where the text is.
#[derive(Clone, Copy, Debug)]
enum Place {
    /// In the flow of the scroll view.
    Flow(&'static str),
    /// Placed from the bottom of a turned box two levels up, with a width in percent.
    Pinned,
}

impl Page {
    unsafe fn new(words: &str, size: f64) -> Self {
        Self::of(Place::Flow(TEXT), words, size)
    }

    unsafe fn of(place: Place, words: &str, size: f64) -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let scroll = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 200px; height: 40px; flex-shrink: 0");
        let sticky = node(&mut doc, scroll, Tag::View, "position: sticky; top: 0; height: 10px; flex-shrink: 0");
        let text = match place {
            Place::Flow(style) => node(&mut doc, scroll, Tag::Text, style),
            Place::Pinned => {
                let turned = node(&mut doc, scroll, Tag::View, "transform: translateX(5px) rotate(10deg); height: 60px; flex-shrink: 0");
                let inside = node(&mut doc, turned, Tag::View, "");
                node(&mut doc, inside, Tag::Text, "position: absolute; right: 4px; bottom: 5px; width: 25%; height: 20px")
            }
        };
        doc.set_text(text, words);
        doc.set_style(scroll, StyleKey::FontSize, size, UNIT_POINT);
        doc.commit(300., 100.);
        Self { doc, scroll, sticky, text }
    }

    unsafe fn write(&mut self, words: &str) {
        self.doc.set_text(self.text, words);
        self.doc.commit(300., 100.);
    }

    fn measured(&self) -> usize {
        self.doc.host.calls.iter().filter(|call| matches!(call, HostCall::MeasureText { .. })).count()
    }

    unsafe fn range(&self) -> (f32, f32) {
        self.doc.node_scroll_metrics(self.scroll).1
    }

    unsafe fn limit(&self) -> f32 {
        let id = MockHostConfig::view_from_raw((*self.sticky).view);
        self.doc.host.views[&id].sticky.expect("a sticky box").limit_h
    }
}

#[derive(Clone, Copy, Debug)]
enum Change { Words, OwnFont, InheritedFont }

/// `seen` in a page that changed to a text that is too large, and in a new page with that text.
unsafe fn after<T: PartialEq + std::fmt::Debug>(place: Place, change: Change, seen: unsafe fn(&Page) -> T) -> (T, T) {
    let ((words, size), (new_words, new_size)) = match change {
        Change::Words => (("a", 16.), (LONG, 16.)),
        Change::OwnFont | Change::InheritedFont => (("some words", 8.), ("some words", 60.)),
    };
    let mut page = Page::of(place, words, size);
    let before = seen(&page);
    match change {
        Change::Words => page.doc.set_text(page.text, new_words),
        Change::OwnFont => page.doc.set_style(page.text, StyleKey::FontSize, new_size, UNIT_POINT),
        Change::InheritedFont => page.doc.set_style(page.scroll, StyleKey::FontSize, new_size, UNIT_POINT),
    }
    page.doc.commit(300., 100.);
    let want = seen(&Page::of(place, new_words, new_size));
    assert_ne!(before, want, "{change:?}: the larger text has to change the answer, or this test shows nothing");
    (seen(&page), want)
}

unsafe fn range(page: &Page) -> (f32, f32) { page.range() }
unsafe fn limit(page: &Page) -> f32 { page.limit() }

macro_rules! same_as_new {
    ($($name:ident: $place:expr, $change:expr, $seen:expr;)*) => {$(
        #[test]
        fn $name() {
            let (shows, want) = unsafe { after($place, $change, $seen) };
            assert_eq!(shows, want);
        }
    )*};
}

same_as_new! {
    other_words_change_the_scroll_range: Place::Flow(TEXT), Change::Words, range;
    other_words_change_the_sticky_limit: Place::Flow(TEXT), Change::Words, limit;
    an_own_font_size_changes_the_scroll_range: Place::Flow(TEXT), Change::OwnFont, range;
    an_own_font_size_changes_the_sticky_limit: Place::Flow(TEXT), Change::OwnFont, limit;
    an_inherited_font_size_changes_the_scroll_range: Place::Flow(TEXT), Change::InheritedFont, range;
    an_inherited_font_size_changes_the_sticky_limit: Place::Flow(TEXT), Change::InheritedFont, limit;
    other_words_in_a_placed_box_change_the_scroll_range: Place::Pinned, Change::Words, range;
    other_words_in_a_placed_box_change_the_sticky_limit: Place::Pinned, Change::Words, limit;
    an_inherited_font_size_in_a_placed_box_changes_the_scroll_range: Place::Pinned, Change::InheritedFont, range;
}

/// What the fast path is for, and what stays: the text fits before and after, so no layout runs.
#[test]
fn a_text_that_fits_runs_no_layout() {
    unsafe {
        let mut page = Page::new("12", 14.);
        page.doc.set_text(page.text, "34");
        assert_eq!(page.doc.commit(300., 100.).layout_ms, 0.);
        assert_eq!(page.range(), Page::new("34", 14.).range());
    }
}

/// More lines and fewer lines than before, all too many, and none too many again.
#[test]
fn a_text_that_stays_too_large_gives_its_own_range() {
    unsafe {
        let words = ["one", "one two three", "one two three four five six seven", "one two three four", "one", ""];
        let mut page = Page::of(Place::Flow(LINES), words[0], 16.);
        let mut ranges = vec![];
        for words in words {
            page.write(words);
            let new = Page::of(Place::Flow(LINES), words, 16.);
            assert_eq!((page.range(), page.limit()), (new.range(), new.limit()), "{words:?}");
            ranges.push(page.range().1);
        }
        ranges.dedup();
        assert!(ranges.len() >= 5, "each change of the lines has to change the range: {ranges:?}");
    }
}

/// One line that is higher than its box runs out by the same 10 px whatever it says.
#[test]
fn a_text_that_runs_out_as_before_runs_no_layout() {
    unsafe {
        let style = "font-size: 16px; line-height: 30px; width: 100px; height: 20px; flex-shrink: 0";
        let mut page = Page::of(Place::Flow(style), "12", 16.);
        for words in ["34", "5", "678"] {
            let runs = page.doc.layout_runs;
            page.write(words);
            assert_eq!(page.doc.layout_runs, runs, "{words}");
            assert_eq!(page.range(), Page::of(Place::Flow(style), words, 16.).range(), "{words}");
        }
    }
}

/// The answer is kept for the layout, so a text costs one question to the host and not two.
#[test]
fn a_new_text_is_measured_once_with_or_without_a_layout() {
    unsafe {
        let mut page = Page::of(Place::Flow(LINES), "one", 16.);
        page.write("two");
        for (words, layouts) in [("six", 0), ("one two three four", 1), ("four five six seven", 0), ("ten", 1), ("one", 0)] {
            let (runs, measured) = (page.doc.layout_runs, page.measured());
            page.write(words);
            // Words seen before are still in the cache.
            let asked = usize::from(words != "one");
            assert_eq!((page.doc.layout_runs - runs, page.measured() - measured), (layouts, asked), "{words}");
        }
    }
}

/// Nobody sees it, and showing it runs a layout.
#[test]
fn a_text_that_is_not_shown_is_not_measured() {
    unsafe {
        let mut page = Page::of(Place::Flow(LINES), "one", 16.);
        page.doc.set_attr(page.text, "style", Some("display: none; width: 100px; height: 20px"));
        page.doc.commit(300., 100.);
        let (runs, measured) = (page.doc.layout_runs, page.measured());
        page.write("one two three four five six seven");
        assert_eq!((page.doc.layout_runs, page.measured()), (runs, measured));
        page.doc.set_attr(page.text, "style", Some(LINES));
        page.doc.commit(300., 100.);
        let new = Page::of(Place::Flow(LINES), "one two three four five six seven", 16.);
        assert_eq!((page.range(), page.limit()), (new.range(), new.limit()));
    }
}

/// Nobody can scroll to its end, so nothing is measured. When a box below it goes, its end is the end of the content.
#[test]
fn a_text_that_ended_inside_counts_in_the_next_layout() {
    unsafe {
        let below = |doc: &mut Doc, scroll| node(doc, scroll, Tag::View, "height: 600px; flex-shrink: 0");
        let mut page = Page::of(Place::Flow(LINES), "one", 16.);
        let last = below(&mut page.doc, page.scroll);
        page.doc.commit(300., 100.);
        let words = "one two three four five";
        let (runs, measured, range) = (page.doc.layout_runs, page.measured(), page.range());
        page.write(words);
        assert_eq!((page.doc.layout_runs, page.measured(), page.range()), (runs, measured, range));
        page.doc.remove_node(page.scroll, last);
        page.doc.commit(300., 100.);
        let new = Page::of(Place::Flow(LINES), words, 16.);
        assert!(new.range().1 > 0., "SETUP: the text runs out");
        assert_eq!((page.range(), page.limit()), (new.range(), new.limit()));
    }
}

/// A page with a bar and a text below it, and the limit of the bar when it is sticky.
unsafe fn bar_page(bar: &str, words: &str, window: f32) -> (Box<Doc>, *mut Node, *mut Node) {
    let mut doc = mock_doc();
    let root = doc.root;
    let above = node(&mut doc, root, Tag::View, bar);
    let text = node(&mut doc, root, Tag::Text, LINES);
    doc.set_text(text, words);
    doc.commit(300., window);
    (doc, above, text)
}

unsafe fn bar_limit(doc: &Doc, bar: *mut Node) -> Option<f32> {
    doc.host.views[&MockHostConfig::view_from_raw((*bar).view)].sticky.map(|sticky| sticky.limit_h)
}

const BAR: &str = "height: 10px; flex-shrink: 0";
const STICKY_BAR: &str = "height: 10px; flex-shrink: 0; position: sticky; top: 0";

/// The page ends where the text does when that is below the window, so more lines run one layout there. In a window that
/// holds them all none runs. A sticky box in the page moves as far as the box of `#root` in both.
#[test]
fn other_words_in_the_page_run_a_layout_only_when_they_move_its_end() {
    unsafe {
        for (bar, window, layouts) in [(BAR, 100., 1), (STICKY_BAR, 100., 1), (BAR, 2000., 0), (STICKY_BAR, 2000., 0)] {
            let (mut doc, above, text) = bar_page(bar, "one", window);
            let (before, runs) = (doc.content_height(), doc.layout_runs);
            doc.set_text(text, LONG);
            doc.commit(300., window);
            assert_eq!(doc.layout_runs - runs, layouts, "{bar} in {window}");
            let (new, new_above, _) = bar_page(bar, LONG, window);
            let want = bar_limit(&new, new_above);
            assert_eq!(want, (bar == STICKY_BAR).then_some(window), "SETUP: the height of #root");
            assert_eq!(bar_limit(&doc, above), want, "{bar} in {window}");
            assert_eq!(before != new.content_height(), layouts == 1, "SETUP: {before} {}", new.content_height());
            assert_eq!(doc.content_height(), new.content_height(), "{bar} in {window}");
        }
    }
}

/// A sticky box inside a box with `display: contents`. The one layout is for the end of the page.
#[test]
fn a_sticky_box_inside_contents_in_the_page_has_the_limit_of_a_new_document() {
    unsafe {
        let page = |words: &str| {
            let mut doc = mock_doc();
            let root = doc.root;
            let around = node(&mut doc, root, Tag::View, "display: contents");
            let bar = node(&mut doc, around, Tag::View, STICKY_BAR);
            let text = node(&mut doc, root, Tag::Text, LINES);
            doc.set_text(text, words);
            doc.commit(300., 100.);
            (doc, bar, text)
        };
        let (mut doc, bar, text) = page("one");
        assert!(bar_limit(&doc, bar).is_some(), "SETUP: a sticky box");
        let runs = doc.layout_runs;
        doc.set_text(text, LONG);
        doc.commit(300., 100.);
        let (new, new_bar, _) = page(LONG);
        assert_eq!(bar_limit(&doc, bar), bar_limit(&new, new_bar));
        assert_eq!(doc.layout_runs - runs, 1);
    }
}

/// The box becomes sticky in the commit of the new words, before them or after them, or in the commit after it.
#[test]
fn a_box_in_the_page_that_becomes_sticky_gets_the_limit_of_the_new_words() {
    unsafe {
        let (new, new_above, _) = bar_page(STICKY_BAR, LONG, 100.);
        let want = bar_limit(&new, new_above);
        assert_eq!(want, Some(100.), "SETUP: the height of #root");
        assert!(new.content_height() > 100., "SETUP: the new words run out of the page");
        for order in ["before", "after", "next commit"] {
            let (mut doc, above, text) = bar_page(BAR, "one", 100.);
            if order == "before" {
                doc.set_attr(above, "style", Some(STICKY_BAR));
            }
            doc.set_text(text, LONG);
            if order == "next commit" {
                doc.commit(300., 100.);
            }
            if order != "before" {
                doc.set_attr(above, "style", Some(STICKY_BAR));
            }
            doc.commit(300., 100.);
            assert_eq!(bar_limit(&doc, above), want, "{order}");
            assert_eq!(doc.content_height(), new.content_height(), "{order}");
        }
    }
}

/// No box in the page has a height, so the page ends where the text does, also far above the end of the window.
#[test]
fn other_words_change_the_height_of_a_page_without_boxes() {
    unsafe {
        let page = |words| {
            let mut doc = mock_doc();
            // Without a stylesheet the page is as high as the window.
            doc.load_stylesheet("body { margin: 0 }");
            let root = doc.root;
            let flat = node(&mut doc, root, Tag::View, "height: 0; flex-shrink: 0");
            let text = node(&mut doc, flat, Tag::Text, LINES);
            doc.set_text(text, words);
            doc.commit(300., 400.);
            (doc, text)
        };
        let (mut doc, text) = page("one");
        let words = "one two three four five";
        let before = doc.content_height();
        doc.set_text(text, words);
        doc.commit(300., 400.);
        let new = page(words).0.content_height();
        assert!(before < new && new < 400., "SETUP: {before} {new}");
        assert_eq!(doc.content_height(), new);
    }
}

/// A text that ended inside counts too when its box moves down, to where its end is the end of the content.
#[test]
fn a_text_that_ended_inside_counts_when_its_box_moves_down() {
    unsafe {
        let page = |words, above| {
            let mut page = Page::of(Place::Flow(LINES), words, 16.);
            // It holds the tall box, so its content ends there.
            page.doc.set_attr(page.scroll, "style", Some("position: relative; overflow: scroll; width: 200px; height: 40px; flex-shrink: 0"));
            node(&mut page.doc, page.scroll, Tag::View, "position: absolute; top: 0; width: 10px; height: 600px");
            let spacer = page.doc.create_node(Tag::View);
            page.doc.insert_node(page.scroll, spacer, page.text);
            page.doc.set_attr(spacer, "style", Some(above));
            page.doc.commit(300., 100.);
            (page, spacer)
        };
        let (near, far) = ("height: 10px; flex-shrink: 0", "height: 700px; flex-shrink: 0");
        let words = "one two three four five";
        let (mut moved, spacer) = page("one", near);
        let (runs, measured) = (moved.doc.layout_runs, moved.measured());
        moved.write(words);
        assert_eq!((moved.doc.layout_runs, moved.measured()), (runs, measured), "SETUP: the text ends inside");
        moved.doc.set_attr(spacer, "style", Some(far));
        moved.doc.commit(300., 100.);
        let new = page(words, far).0;
        assert_ne!(new.range(), page("one", far).0.range(), "SETUP: the new text runs out");
        assert_eq!((moved.range(), moved.limit()), (new.range(), new.limit()));
    }
}

/// The text of a flex container is an item in it, and the item gets its place from the size of the words. A plain text
/// beside it, which gets no place, still costs no layout.
#[test]
fn other_words_in_a_flex_box_have_the_place_of_a_new_document() {
    unsafe {
        for align in ["justify-content: center; align-items: center", "flex-direction: row; justify-content: flex-end"] {
            let badge = format!("display: flex; {align}; font-size: 16px; line-height: 20px; width: 100px; height: 40px; flex-shrink: 0");
            let page = |words: &str| {
                let mut doc = mock_doc();
                let root = doc.root;
                let scroll = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 200px; height: 800px; flex-shrink: 0");
                let badge = node(&mut doc, scroll, Tag::Text, &badge);
                let plain = node(&mut doc, scroll, Tag::Text, LINES);
                doc.set_text(badge, words);
                doc.set_text(plain, "one");
                doc.commit(300., 900.);
                (doc, badge, plain)
            };
            let (mut doc, badge, plain) = page("1");
            let (before, runs) = ((*badge).text_item_insets, doc.layout_runs);
            doc.set_text(plain, "two");
            doc.commit(300., 900.);
            assert_eq!(doc.layout_runs, runs, "a plain text");
            doc.set_text(badge, "123");
            doc.commit(300., 900.);
            let (_new, new_badge, _) = page("123");
            let want = (*new_badge).text_item_insets;
            assert_ne!(before, want, "SETUP: {align}");
            assert_eq!((*badge).text_item_insets, want, "{align}");
            // Without words there is no item, and then there is one again.
            for words in ["", "1", "", "123"] {
                doc.set_text(badge, words);
                doc.commit(300., 900.);
            }
            assert_eq!((*badge).text_item_insets, want, "{align}, after no words");
        }
    }
}

/// A box with text of its own that scrolls itself: more lines are its own scroll range. One that only hides them has
/// no range that a person can reach, so no layout runs.
#[test]
fn other_words_change_the_range_of_a_box_that_scrolls_itself() {
    unsafe {
        for (tag, overflow, layouts) in [
            (Tag::ScrollView, "scroll", 1),
            (Tag::View, "auto", 1),
            (Tag::Text, "scroll", 1),
            (Tag::Text, "hidden", 0),
        ] {
            let page = |words: &str| {
                let mut doc = mock_doc();
                let root = doc.root;
                let outer = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 200px; height: 800px; flex-shrink: 0");
                let text = node(&mut doc, outer, tag, &format!("overflow: {overflow}; {LINES}"));
                doc.set_text(text, words);
                doc.commit(300., 900.);
                (doc, text)
            };
            let (mut doc, text) = page("one");
            let (before, runs) = (doc.node_scroll_metrics(text).1, doc.layout_runs);
            let words = "one two three four five";
            doc.set_text(text, words);
            doc.commit(300., 900.);
            assert_eq!(doc.layout_runs - runs, layouts, "{tag:?} {overflow}");
            if layouts > 0 {
                let (new, new_text) = page(words);
                let want = new.node_scroll_metrics(new_text).1;
                assert_ne!(before, want, "SETUP: {tag:?} {overflow}");
                assert_eq!(doc.node_scroll_metrics(text).1, want, "{tag:?} {overflow}");
            }
        }
    }
}

/// A text above a box of `below` px that asked once how much room it has, and got enough.
unsafe fn asked(style: &'static str, size: f64, below: &str) -> (Page, *mut Node) {
    let mut page = Page::of(Place::Flow(style), "one", size);
    let last = node(&mut page.doc, page.scroll, Tag::View, below);
    page.doc.commit(300., 100.);
    let runs = page.doc.layout_runs;
    page.write("two");
    assert_eq!(page.doc.layout_runs, runs, "SETUP: there is room");
    (page, last)
}

const WORDS: &str = "one two three four five";

/// The room of a text is asked once and kept. Each of these gives it another one, and then more lines count.
#[test]
fn a_new_layout_takes_the_kept_room_away() {
    unsafe {
        let (mut page, last) = asked(LINES, 16., "height: 600px; flex-shrink: 0");
        page.doc.remove_node(page.scroll, last);
        page.doc.commit(300., 100.);
        let before = page.range();
        page.write(WORDS);
        let new = Page::of(Place::Flow(LINES), WORDS, 16.);
        assert_ne!(before, new.range(), "SETUP");
        assert_eq!((page.range(), page.limit()), (new.range(), new.limit()));
    }
}

/// Each word fits in the box in both fonts: a word that does not is measured in any case, whatever was kept.
#[test]
fn a_new_font_takes_the_kept_line_away() {
    unsafe {
        let words = "a b c d e f g h i j";
        let below = "height: 400px; flex-shrink: 0";
        let (mut page, _) = asked(TEXT, 8., below);
        page.doc.set_style(page.scroll, StyleKey::FontSize, 60., UNIT_POINT);
        page.doc.commit(300., 100.);
        let before = page.range();
        page.write(words);
        let mut new = Page::of(Place::Flow(TEXT), words, 60.);
        node(&mut new.doc, new.scroll, Tag::View, below);
        new.doc.commit(300., 100.);
        println!("a new font: {before:?} before, {:?} after, {:?} in a new page", page.range(), new.range());
        assert_ne!(before, new.range(), "SETUP");
        assert_eq!((page.range(), page.limit()), (new.range(), new.limit()));
    }
}

#[test]
fn a_move_to_another_box_takes_the_kept_room_away() {
    unsafe {
        let (mut page, _) = asked(LINES, 16., "height: 600px; flex-shrink: 0");
        let (doc, text) = (&mut page.doc, page.text);
        let root = doc.root;
        let low = node(doc, root, Tag::ScrollView, "overflow: scroll; width: 200px; height: 40px; flex-shrink: 0");
        doc.insert_node(low, text, null_mut());
        doc.commit(300., 100.);
        let before = doc.node_scroll_metrics(low).1;
        doc.set_text(text, WORDS);
        doc.commit(300., 100.);
        let mut new = mock_doc();
        let new_root = new.root;
        let new_low = node(&mut new, new_root, Tag::ScrollView, "overflow: scroll; width: 200px; height: 40px; flex-shrink: 0");
        let new_text = node(&mut new, new_low, Tag::Text, LINES);
        new.set_text(new_text, WORDS);
        new.commit(300., 100.);
        let want = new.node_scroll_metrics(new_low).1;
        assert_ne!(before, want, "SETUP");
        assert_eq!(doc.node_scroll_metrics(low).1, want);
    }
}

/// A flex container that is too small shrinks its items, but not below their longest word, or their lines in a column
/// (CSS Flexbox §4.5). So other words can give a shrunk text another size, whatever its style says. With a minimum of
/// its own the words do not matter.
#[test]
fn other_words_change_the_size_of_a_text_that_its_flex_box_shrinks() {
    unsafe {
        let font = "font-size: 10px; line-height: 10px; min-height: 0";
        let lines = "font-size: 10px; line-height: 10px; min-width: 0";
        for (around, style, words, layouts) in [
            ("width: 40px; height: 120px; flex-direction: row", format!("width: 100px; height: 100px; {font}"), "aaaaaaaa", 1),
            ("width: 40px; height: 120px; flex-direction: row", format!("width: 100%; margin-left: 20px; height: 100px; {font}"), "aaaaa", 1),
            ("width: 100px; height: 20px", format!("width: 60px; height: 80px; {lines}"), "one two three four five", 1),
            ("width: 40px; height: 120px; flex-direction: row", format!("width: 100px; height: 100px; min-width: 0; {font}"), "aaaaaaaa", 0),
            ("width: 100px; height: 20px", format!("width: 60px; height: 80px; min-height: 0; {lines}"), "one two three four five", 0),
            // Its maximum makes it smaller, not the row.
            ("width: 40px; height: 120px; flex-direction: row", format!("width: 100px; max-width: 30px; height: 100px; {font}"), "aaaa", 0),
        ] {
            let page = |words: &str| {
                let mut doc = mock_doc();
                let root = doc.root;
                let scroll = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 300px; height: 800px; flex-shrink: 0");
                let around = node(&mut doc, scroll, Tag::View, &format!("flex-shrink: 0; {around}"));
                let text = node(&mut doc, around, Tag::Text, &style);
                doc.set_text(text, words);
                doc.commit(300., 900.);
                (doc, text)
            };
            let size = |doc: &Doc, text| {
                let frame = doc.node_rect(text);
                (frame.w, frame.h)
            };
            let (mut doc, text) = page("a");
            let before = size(&doc, text);
            doc.set_text(text, "b");
            doc.commit(300., 900.);
            // Longer words, and short ones again.
            for words in [words, "a"] {
                let runs = doc.layout_runs;
                doc.set_text(text, words);
                doc.commit(300., 900.);
                let (new, new_text) = page(words);
                let want = size(&new, new_text);
                assert_eq!(words != "a" && layouts > 0, before != want, "SETUP: {style}: {before:?} {want:?}");
                assert_eq!(size(&doc, text), want, "{style}: {words}");
                assert_eq!(doc.layout_runs - runs, layouts, "{style}: {words}");
            }
        }
    }
}

/// In a column the shrunk size takes only the height of the lines from the text. So a price as high as the one before it
/// moves nothing, and one with another number of lines moves all three.
#[test]
fn a_shrunk_text_in_a_column_runs_a_layout_only_for_another_height() {
    unsafe {
        for scale in [1., 1.5, 2.625, 3.] {
            for line in ["", "line-height: 17.3px; "] {
                let page = |words: &str| {
                    let mut doc = mock_doc();
                    doc.dpr = scale;
                    let root = doc.root;
                    let scroll = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 300px; height: 800px; flex-shrink: 0");
                    let row = node(&mut doc, scroll, Tag::View, "flex-shrink: 0; width: 100px; height: 64px");
                    let text = node(&mut doc, row, Tag::Text, &format!("width: 60px; height: 90px; font-size: 15px; {line}"));
                    let chart = node(&mut doc, row, Tag::View, "width: 96px; height: 32px");
                    let last = node(&mut doc, row, Tag::Text, &format!("width: 60px; height: 22px; font-size: 15px; {line}"));
                    doc.set_text(text, words);
                    doc.set_text(last, "$1.00");
                    doc.commit(300., 900.);
                    (doc, [text, chart, last])
                };
                let places = |doc: &Doc, nodes: [*mut Node; 3]| {
                    nodes.map(|n| {
                        let frame = doc.node_rect(n);
                        [frame.y, frame.w, frame.h]
                    })
                };
                let (mut doc, nodes) = page("$100");
                let mut lines = 1;
                for (words, now) in [("$101", 1), ("$1", 1), ("one two three four five", 5), ("one two three four sixx", 5), ("$102", 1), ("$103", 1)] {
                    let runs = doc.layout_runs;
                    doc.set_text(nodes[0], words);
                    doc.commit(300., 900.);
                    let (new, new_nodes) = page(words);
                    let case = format!("scale {scale}, {line:?}, {words:?}");
                    assert!(places(&new, new_nodes)[0][2] < 90., "SETUP: shrunk, {case}");
                    assert_eq!(places(&doc, nodes), places(&new, new_nodes), "{case}");
                    assert_eq!(doc.layout_runs - runs, u64::from(now != lines), "{case}");
                    lines = now;
                }
            }
        }
    }
}

/// The same in a page as high as the window, where the text ends inside before and after: its box and the boxes below
/// it still take their places from the number of lines.
#[test]
fn a_shrunk_text_that_ends_inside_the_page_runs_a_layout_for_another_height() {
    unsafe {
        let page = |words: &str| {
            let mut doc = mock_doc();
            doc.load_stylesheet("html, body, #root { height: 100% }");
            let root = doc.root;
            let column = node(&mut doc, root, Tag::View, "flex-shrink: 0; width: 100px; height: 64px");
            let text = node(&mut doc, column, Tag::Text, "width: 60px; height: 90px; font-size: 15px; line-height: 16px");
            let below = node(&mut doc, column, Tag::View, "width: 60px; height: 32px; flex-shrink: 0");
            doc.set_text(text, words);
            doc.commit(300., 900.);
            (doc, [text, below])
        };
        let boxes = |doc: &Doc, nodes: [*mut Node; 2]| nodes.map(|n| {
            let frame = doc.node_rect(n);
            [frame.y, frame.h]
        });
        let (mut doc, nodes) = page("$100");
        for (words, layouts) in [("$101", 0), ("one two three four five", 1), ("one two three four sixx", 0), ("$102", 1)] {
            let runs = doc.layout_runs;
            doc.set_text(nodes[0], words);
            doc.commit(300., 900.);
            let (new, new_nodes) = page(words);
            assert!(boxes(&new, new_nodes)[0][1] < 90., "SETUP: shrunk, {words:?}");
            assert_eq!(boxes(&doc, nodes), boxes(&new, new_nodes), "{words:?}");
            assert_eq!(doc.host.page_heights.last(), new.host.page_heights.last(), "{words:?}");
            assert_eq!(doc.layout_runs - runs, layouts, "{words:?}");
        }
    }
}

/// Lines for a text of `LINES`: each word fills one.
fn lines(count: usize) -> String {
    vec!["ten letter"; count].concat()
}

/// A box of 100 px with a text at its top: the page of a window, or a scroll view in it. The page has a height of its
/// own, or grows with its content.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Around { FullPage, GrowingPage, Scroll }

struct Low { doc: Box<Doc>, around: Around, scroll: *mut Node, text: *mut Node, below: *mut Node }

impl Low {
    /// `style`: of the text. `between`: of a box around it. `below`: of the box after that one.
    unsafe fn new(around: Around, [style, between, below]: [&str; 3], words: &str) -> Self {
        let mut doc = mock_doc();
        let height = if around == Around::GrowingPage { "auto" } else { "100%" };
        doc.load_stylesheet(&format!("html, body, #root {{ height: {height}; margin: 0 }}"));
        let root = doc.root;
        let scroll = match around {
            Around::Scroll => node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 200px; height: 100px; flex-shrink: 0"),
            _ => root,
        };
        let between = node(&mut doc, scroll, Tag::View, between);
        let text = node(&mut doc, between, Tag::Text, style);
        let below = node(&mut doc, scroll, Tag::View, below);
        doc.set_text(text, words);
        doc.commit(300., 100.);
        Self { doc, around, scroll, text, below }
    }

    /// Writes the words and returns how many layouts that took.
    unsafe fn write(&mut self, words: &str) -> u64 {
        let before = self.doc.layout_runs;
        self.doc.set_text(self.text, words);
        self.doc.commit(300., 100.);
        self.doc.layout_runs - before
    }

    /// The height that the host scrolls the page by, and the range of the scroll view.
    unsafe fn end(&self) -> (Option<f32>, (f32, f32)) {
        let range = if self.around == Around::Scroll { self.doc.node_scroll_metrics(self.scroll).1 } else { (0., 0.) };
        (self.doc.host.page_heights.last().copied(), range)
    }
}

const PLAIN: [&str; 3] = [LINES, "flex-shrink: 0", "height: 0; flex-shrink: 0"];

/// Each text is compared with that of the last layout, not with the last text.
#[test]
fn a_text_that_ends_inside_runs_no_layout_until_one_ends_below() {
    unsafe {
        for around in [Around::FullPage, Around::Scroll] {
            let mut page = Low::new(around, PLAIN, &lines(1));
            let start = page.end();
            // Lines of 20 px in 100 px, and the layouts that they cost.
            for (count, layouts) in [(2, 0), (4, 0), (5, 0), (7, 1), (3, 1), (7, 1), (7, 0), (9, 1), (1, 1), (4, 0)] {
                // Seven lines again, with other words.
                let words = if layouts == 0 && count == 7 { lines(7).replace('t', "T") } else { lines(count) };
                assert_eq!(page.write(&words), layouts, "{around:?}: {count} lines");
                assert_eq!(page.end(), Low::new(around, PLAIN, &words).end(), "{around:?}: {count} lines");
                assert_eq!(page.end() == start, count <= 5, "{around:?}: {count} lines, the end of the start");
            }
        }
    }
}

/// The first text runs out of its box, and nobody can scroll to its end.
#[test]
fn a_text_that_ran_out_of_its_box_and_ended_inside_costs_no_layout() {
    unsafe {
        for around in [Around::FullPage, Around::Scroll] {
            let mut page = Low::new(around, PLAIN, &lines(4));
            for count in [2, 5, 1] {
                assert_eq!(page.write(&lines(count)), 0, "{around:?}: {count} lines");
                assert_eq!(page.end(), Low::new(around, PLAIN, &lines(count)).end(), "{around:?}: {count} lines");
            }
        }
    }
}

/// A page without a height of its own ends with the text, far above the end of the window too.
#[test]
fn a_page_that_grows_follows_a_text_that_ends_inside_the_window() {
    unsafe {
        let mut page = Low::new(Around::GrowingPage, PLAIN, &lines(1));
        for count in [2, 4, 3, 1] {
            let before = page.end();
            assert_eq!(page.write(&lines(count)), 1, "{count} lines");
            assert_ne!(page.end(), before, "SETUP: {count} lines");
            assert_eq!(page.end(), Low::new(Around::GrowingPage, PLAIN, &lines(count)).end(), "{count} lines");
        }
    }
}

/// It ends inside, but far to the right.
#[test]
fn a_text_that_gets_wider_than_its_box_changes_the_range() {
    unsafe {
        let one_line = format!("{LINES}; white-space: nowrap");
        let style = [one_line.as_str(), PLAIN[1], PLAIN[2]];
        let mut page = Low::new(Around::Scroll, style, "one");
        for (count, layouts) in [(3, 1), (4, 1), (1, 1)] {
            let before = page.end();
            assert_eq!(page.write(&lines(count)), layouts, "{count} words");
            assert_ne!(page.end(), before, "SETUP: {count} words");
            assert_eq!(page.end(), Low::new(Around::Scroll, style, &lines(count)).end(), "{count} words");
        }
    }
}

/// Boxes on the way up that move the text, by layout or only when they are drawn.
#[test]
fn a_moved_text_has_the_end_of_a_new_document() {
    unsafe {
        for around in [Around::FullPage, Around::GrowingPage, Around::Scroll] {
            for between in [
                "margin-top: -30px; flex-shrink: 0", "margin-top: 50px; flex-shrink: 0", "position: relative; top: 50px; flex-shrink: 0",
                "position: absolute; top: 50px", "transform: translateY(50px); flex-shrink: 0", "padding-top: 50px; flex-shrink: 0",
            ] {
                let style = [LINES, between, PLAIN[2]];
                let mut page = Low::new(around, style, &lines(1));
                for count in [2, 3, 6, 4, 1, 5, 9, 2] {
                    page.write(&lines(count));
                    assert_eq!(page.end(), Low::new(around, style, &lines(count)).end(), "{around:?}, {between}: {count} lines");
                }
            }
        }
    }
}

/// The text ended inside, and in the commit of the next words the room for it gets smaller: a box below it that held
/// more goes, or the window gets lower.
#[test]
fn a_room_that_gets_smaller_in_the_same_commit_counts_the_text() {
    unsafe {
        let high = [LINES, "flex-shrink: 0", "height: 300px; flex-shrink: 0"];
        for around in [Around::FullPage, Around::GrowingPage, Around::Scroll] {
            for (text_first, lower_window) in [(true, false), (false, false), (true, true), (false, true)] {
                let mut page = Low::new(around, high, &lines(1));
                assert_eq!(page.write(&lines(4)), 0, "SETUP: {around:?}: there is room");
                let window = if lower_window { 60. } else { 100. };
                if text_first { page.doc.set_text(page.text, &lines(8)) }
                page.doc.set_attr(page.below, "style", Some(PLAIN[2]));
                if !text_first { page.doc.set_text(page.text, &lines(8)) }
                page.doc.commit(300., window);
                let mut new = Low::new(around, PLAIN, &lines(8));
                new.doc.commit(300., window);
                assert_eq!(page.end(), new.end(), "{around:?}, text first: {text_first}, lower window: {lower_window}");
            }
        }
    }
}

/// A host whose lines are 30 px high as soon as a letter is not ASCII, and 20 px else. Ten letters fill 100 px.
unsafe fn two_fonts(doc: &mut Doc) {
    doc.styled_measure = Some(|_, _, text, _, _, _, _, room, _, _| {
        let (width, line) = (10. * text.chars().count() as f32, if text.is_ascii() { 20. } else { 30. });
        Some((width.min(room), line * (width / room).ceil().max(1.)))
    });
}

/// Without a `line-height` the letters decide how high a line is, and an empty text has no letters.
#[test]
fn letters_of_another_font_have_the_end_of_a_new_document() {
    unsafe {
        const STYLE: &str = "font-family: Two; font-size: 16px; width: 100px; height: 40px; flex-shrink: 0";
        // Room below the text, and a text at the very end of the content.
        for space in ["height: 60px; flex-shrink: 0", "height: 0; flex-shrink: 0"] {
            let page = |words: &str| {
                let mut doc = mock_doc();
                two_fonts(&mut doc);
                let root = doc.root;
                let scroll = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 200px; height: 40px; flex-shrink: 0");
                let text = node(&mut doc, scroll, Tag::Text, STYLE);
                node(&mut doc, scroll, Tag::View, space);
                doc.set_text(text, words);
                doc.commit(300., 100.);
                (doc, scroll, text)
            };
            let long = "품절".repeat(30);
            for history in [["100", "품절", "100"], ["", "품절", ""], ["품절", "", "품절"], ["100", &long, "100"], ["", &long, "품절"]] {
                let (mut doc, scroll, text) = page(history[0]);
                for words in &history[1..] {
                    let before = doc.layout_runs;
                    doc.set_text(text, words);
                    doc.commit(300., 100.);
                    let (new, new_scroll, _) = page(words);
                    let want = new.node_scroll_metrics(new_scroll).1;
                    assert_eq!(doc.node_scroll_metrics(scroll).1, want, "{space}, {history:?}: {words}");
                    let layouts = u64::from(history.contains(&long.as_str()));
                    assert_eq!(doc.layout_runs - before, layouts, "{space}, {history:?}: {words}");
                }
            }
        }
    }
}

/// The last line ends exactly where the scroll view does, or one line below, at scales where neither is a whole pixel.
#[test]
fn a_text_that_ends_exactly_at_the_end_has_the_range_of_a_new_document() {
    unsafe {
        for scale in [1., 1.5, 2.625, 3.] {
            let page = |words: &str| {
                let mut doc = mock_doc();
                doc.dpr = scale;
                let root = doc.root;
                let scroll = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 200px; height: 86.5px; flex-shrink: 0");
                let style = "font-size: 16px; line-height: 17.3px; width: 100px; height: 20px; flex-shrink: 0";
                let text = node(&mut doc, scroll, Tag::Text, style);
                doc.set_text(text, words);
                doc.commit(300., 100.);
                (doc, scroll, text)
            };
            let (mut doc, scroll, text) = page(&lines(1));
            for count in [4, 5, 6, 5, 4] {
                doc.set_text(text, &lines(count));
                doc.commit(300., 100.);
                let (new, new_scroll, _) = page(&lines(count));
                let want = new.node_scroll_metrics(new_scroll).1;
                assert_eq!(want.1 > 1., count == 6, "SETUP: {count} lines at {scale}: {want:?}");
                assert_eq!(doc.node_scroll_metrics(scroll).1, want, "{count} lines at {scale}");
            }
        }
    }
}
