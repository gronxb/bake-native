//! What changes in a box while it is hidden shows when the box comes back (#1160). A new document with the final state is
//! the expected result.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{
    node::Node,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::{MockViewId, MockViewState};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const SHEET: &str = "
    .gone, .shut .outer { display: none } .word { color: #000000; font-size: 13px }
    .open .word { color: #00aa00; font-size: 26px }";
/// Only for its own test: with such a rule each change of a class restyles the whole page, which hides what is missed.
const HAS: &str = ".page:has(.open) .title { color: #0000ff }";

unsafe fn commit(doc: &mut MockDoc) -> (u32, u32) {
    let stats = doc.commit(400., 800.);
    (stats.nodes_visited, stats.host_calls)
}

unsafe fn view(doc: &MockDoc, node: *mut Node) -> &MockViewState {
    &doc.host.views[&MockViewId((*node).view as usize)]
}

/// The color and the font size that the host was told.
unsafe fn told(doc: &MockDoc, node: *mut Node) -> (u32, f32) {
    let run = &view(doc, node).text_runs.as_ref().unwrap().runs[0];
    (run.argb, run.font_size)
}

/// `page` > a title, then `outer` > row > `inner` > `words`, then `below`.
struct Page {
    doc: Box<MockDoc>,
    page: *mut Node,
    title: *mut Node,
    outer: *mut Node,
    inner: *mut Node,
    words: *mut Node,
    below: *mut Node,
}

impl Page {
    /// With the classes of `page`, `outer` and `inner`, before the first commit.
    unsafe fn new(kind: Tag, [of_page, of_outer, of_inner]: [&str; 3], text: &str) -> Self {
        let mut doc = mock_doc();
        doc.set_stylesheet("test", SHEET);
        let tags = [Tag::View, Tag::Text, kind, Tag::View, Tag::View, Tag::Text, Tag::Text];
        let [page, title, outer, row, inner, words, below] = tags.map(|tag| doc.create_node(tag));
        if kind == Tag::List {
            let list = [(StyleKey::Width, 200.), (StyleKey::Height, 100.), (StyleKey::ListItemCount, 1.), (StyleKey::ListItemHeight, 40.)];
            list.iter().for_each(|&(key, value)| { doc.set_style(outer, key, value, UNIT_POINT); });
        }
        for (node, class) in [(page, of_page), (title, "title"), (outer, of_outer), (inner, of_inner), (words, "word")] {
            doc.set_class_list(node, class);
        }
        for (node, text) in [(title, "title"), (words, text), (below, "below")] {
            doc.set_text(node, text);
        }
        let root = doc.root;
        for (parent, child) in [(root, page), (page, title), (page, outer), (outer, row), (row, inner), (inner, words), (page, below)] {
            doc.insert_node(parent, child, null_mut());
        }
        Self { doc, page, title, outer, inner, words, below }
    }

    unsafe fn step(&mut self, step: &str) {
        let doc = &mut self.doc;
        match step {
            "hide" => doc.set_class_list(self.outer, "outer gone"),
            "show" => doc.set_class_list(self.outer, "outer"),
            "shut" => doc.set_class_list(self.page, "page shut"),
            "unshut" => doc.set_class_list(self.page, "page"),
            "open" => doc.set_class_list(self.inner, "open"),
            "close" => doc.set_class_list(self.inner, ""),
            "other class" => doc.set_class_list(self.inner, "other"),
            "other text" => doc.set_text(self.words, "another text"),
            "|" => { commit(doc); }
            _ => unreachable!("{step}"),
        }
    }

    /// What the host was told, where the boxes are, and what a point in the lower half of the large text hits.
    unsafe fn shows(&self) -> String {
        let hit = self.doc.hit_test(5., self.doc.node_rect(self.outer).y + 24.);
        let at = [self.words, self.outer, self.below].map(|node| {
            let r = self.doc.node_rect(node);
            (r.x, r.y, r.w, r.h)
        });
        format!("{:x?} {at:?}, the text is hit: {}", [self.title, self.words].map(|node| told(&self.doc, node)), hit == self.words)
    }
}

#[test]
fn a_rule_for_what_is_in_a_changed_box_counts_when_the_box_was_hidden() {
    let mut wrong = Vec::new();
    let mut ran = 0;
    for steps in [
        "open, |",
        "hide, |, open, |, show, |",
        "hide, |, open, show, |",
        "hide, |, open, |, close, |, show, |",
        // The last class counts too when the one before was missed.
        "hide, |, open, |, close, |, show, |, open, |",
        // Something else changes in it, in the commit that hides it or later. Then the class.
        "other class, hide, |, open, show, |",
        "other class, hide, |, open, |, show, |",
        "other text, hide, |, open, show, |",
        "hide, |, other text, |, open, |, show, |",
        "open, |, other text, hide, |, close, show, |",
        "other class, hide, |, open, show, |, other text, |",
        "other class, hide, |, open, show, |, close, |",
        // A class further out hides it, and shows it again.
        "other class, shut, |, open, |, unshut, |",
        "other class, shut, |, open, |, unshut, |, close, |",
        "open, |, other text, shut, |, close, |, unshut, |, open, |",
    ] {
        for kind in [Tag::View, Tag::List] {
            unsafe {
                let mut page = Page::new(kind, ["page", "outer", ""], "text");
                commit(&mut page.doc);
                steps.split(", ").for_each(|step| page.step(step));
                let class = (*page.inner).classes.join(" ");
                let text = if steps.contains("other text") { "another text" } else { "text" };
                let mut fresh = Page::new(kind, ["page", "outer", &class], text);
                commit(&mut fresh.doc);
                let (shows, expected) = (page.shows(), fresh.shows());
                ran += 1;
                if shows != expected {
                    wrong.push(format!("{kind:?}: {steps}\n  shows    {shows}\n  expected {expected}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of {ran}:\n{}", wrong.len(), wrong.join("\n"));
}

/// The two sizes that random lists found (#1164): 9 px that are missing, so that a text does not wrap, and 9 px too many.
#[test]
fn a_padding_from_a_rule_for_a_changed_box_counts_when_the_box_was_hidden() {
    const LONG: &str = "a longer text that has to wrap on a small screen";
    const PADDED: &str = ".outer { width: 380px } .gone { display: none } .side { flex-direction: row }
        .word { font-size: 13px } .open .word { padding-left: 9px }";
    unsafe fn page(kind: Tag, class: &str, text: &str) -> Page {
        let mut page = Page::new(kind, ["page", "outer", class], text);
        page.doc.set_stylesheet("test", PADDED);
        if kind == Tag::List { page.doc.set_style(page.outer, StyleKey::Width, 380., UNIT_POINT); }
        commit(&mut page.doc);
        page
    }
    unsafe {
        let size = |page: &Page| {
            let (core, host) = (page.doc.node_rect(page.words), view(&page.doc, page.words).frame.unwrap());
            [(core.w, core.h), (host.w, host.h)]
        };
        let mut wrong = Vec::new();
        for kind in [Tag::View, Tag::List] {
            for (text, before, after) in [(LONG, "", "open"), ("last", "side open", "side")] {
                let expected = size(&page(kind, after, text));
                assert_ne!(size(&page(kind, before, text)), expected, "SETUP: {before:?} and {after:?} have two sizes");
                let mut changed = page(kind, before, text);
                changed.doc.set_class_list(changed.inner, &format!("{before} other"));
                changed.step("hide");
                commit(&mut changed.doc);
                changed.doc.set_class_list(changed.inner, after);
                changed.step("show");
                commit(&mut changed.doc);
                if size(&changed) != expected { wrong.push(format!("{kind:?}, {text:?}: {:?}, expected {expected:?}", size(&changed))) }
            }
        }
        assert_eq!(wrong, [""; 0]);
    }
}

/// The box that changes is not on the screen, and the one that a `:has()` rule styles is.
#[test]
fn a_change_in_a_hidden_box_counts_for_a_box_outside_of_it() {
    unsafe {
        let mut wrong = Vec::new();
        for steps in ["hide, |, open, |", "other text, hide, |, open, |", "hide, |, other class, |, open, |"] {
            let mut page = Page::new(Tag::View, ["page", "outer", ""], "text");
            page.doc.set_stylesheet("has", HAS);
            commit(&mut page.doc);
            steps.split(", ").for_each(|step| page.step(step));
            let color = told(&page.doc, page.title).0;
            if color != 0xff00_00ff { wrong.push(format!("{steps}: {color:x}")) }
        }
        assert_eq!(wrong, [""; 0]);
    }
}

/// The hidden box is the field itself: nothing around it hides.
#[test]
fn a_field_that_got_a_value_while_it_was_hidden_shows_it() {
    unsafe {
        let mut wrong = Vec::new();
        for steps in [&["gone", "value", "|", ""][..], &["gone", "|", "value", "|", ""], &["gone", "|", "value", ""]] {
            let mut doc = mock_doc();
            doc.set_stylesheet("test", SHEET);
            let field = doc.create_node(Tag::TextInput);
            doc.set_attr(field, "value", Some("old"));
            let root = doc.root;
            doc.insert_node(root, field, null_mut());
            commit(&mut doc);
            for &step in steps {
                match step {
                    "|" => { commit(&mut doc); }
                    "value" => { doc.set_attr(field, "value", Some("new")); }
                    class => doc.set_class_list(field, class),
                }
            }
            commit(&mut doc);
            let value = &view(&doc, field).control.as_ref().unwrap().value;
            if value != "new" { wrong.push(format!("{steps:?}: {value}")) }
        }
        assert_eq!(wrong, [""; 0]);
    }
}

/// An app that keeps changing one row of a hidden panel pays for this row, not for the panel.
#[test]
fn a_change_in_a_panel_that_stays_hidden_visits_only_its_way_up() {
    unsafe {
        let mut page = Page::new(Tag::View, ["page", "outer gone", ""], "text");
        let panel = (*page.inner).parent;
        for _ in 0..100 {
            let other = page.doc.create_node(Tag::Text);
            page.doc.set_text(other, "text");
            page.doc.insert_node(panel, other, null_mut());
        }
        commit(&mut page.doc);
        for (turn, text) in ["one", "two", "three"].into_iter().enumerate() {
            page.doc.set_text(page.words, text);
            let changed_text = commit(&mut page.doc);
            page.step("open");
            let opened = commit(&mut page.doc);
            page.step("close");
            let closed = commit(&mut page.doc);
            for (visited, calls) in [changed_text, opened, closed] {
                // The root, `page`, `outer`, the row, `inner` and `words`.
                assert!(visited <= 6 && calls == 0, "{turn}: {visited} boxes, {calls} calls");
            }
        }
    }
}
