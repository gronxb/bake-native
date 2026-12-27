//! For every view that was scrolled and then gets `overflow: hidden`, its host goes on showing the content at the
//! offset, in the same native view, and nobody but the layout moves it: no scroll of the app, no finger. When it scrolls
//! again, it goes on from there. The offsets are those of Chromium 159.0.8154.6 for the same steps, except that
//! Chromium lets a call of the app scroll a hidden box.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, HostNodeKind, MockViewId, MockViewState};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const AT: (f32, f32) = (120., 150.);
/// `HOST_SCROLL_HELD`: the user does not scroll this view.
const HELD: u32 = 1 << 24;

struct Page { doc: Box<MockDoc>, scroll: *mut Node, content: *mut Node }

impl Page {
    /// A view of 200 x 100 with content of 500 x 400 and `overflow: auto`.
    unsafe fn new() -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let (scroll, content) = (doc.create_node(Tag::View), doc.create_node(Tag::View));
        doc.insert_node(root, scroll, null_mut());
        doc.insert_node(scroll, content, null_mut());
        let mut page = Page { doc, scroll, content };
        page.content(400);
        page.overflow("auto");
        page
    }

    unsafe fn content(&mut self, height: u32) {
        self.doc.set_attr(self.content, "style", Some(&format!("width:500px;height:{height}px;flex-shrink:0")));
    }

    unsafe fn overflow(&mut self, value: &str) {
        let style = format!("width:200px;height:100px;flex-shrink:0;overflow:{value}");
        self.doc.set_attr(self.scroll, "style", Some(&style));
        self.doc.commit(390., 844.);
    }

    unsafe fn offset(&self) -> (f32, f32) {
        ((*self.scroll).scroll_x, (*self.scroll).scroll_y)
    }

    unsafe fn view(&self) -> (MockViewId, &MockViewState) {
        let id = MockViewId((*self.scroll).view as usize);
        (id, &self.doc.host.views[&id])
    }

    unsafe fn is_held(&self) -> bool {
        self.view().1.handlers.is_some_and(|(_, mask)| mask & HELD != 0)
    }

    /// The scrolls that the host was told since the last look.
    fn told(&mut self) -> Vec<(f32, f32)> {
        std::mem::take(&mut self.doc.host.calls).into_iter().filter_map(|call| match call {
            HostCall::SetScrollTo { x, y, .. } => Some((x, y)),
            _ => None,
        }).collect()
    }
}

#[test]
fn a_scrolled_view_keeps_its_native_view_and_its_place_while_it_is_hidden() {
    unsafe {
        let mut page = Page::new();
        page.doc.set_scroll_offset(page.scroll, AT.0, AT.1);
        let before = page.view().0;
        assert!(!page.is_held(), "auto");
        page.told();
        for (overflow, held) in [("hidden", true), ("auto", false), ("hidden", true), ("scroll", false)] {
            page.overflow(overflow);
            assert_eq!((page.view().0, page.view().1.kind), (before, HostNodeKind::ScrollView), "{overflow}: the same view");
            assert_eq!((page.is_held(), page.offset()), (held, AT), "{overflow}");
            assert!(page.told().is_empty(), "{overflow}: the host has it there already");
            assert_eq!(page.doc.node_rect(page.content).y, -AT.1, "{overflow}: the rectangle agrees");
        }
    }
}

#[test]
fn only_the_layout_moves_a_held_view() {
    unsafe {
        let mut page = Page::new();
        page.doc.set_scroll_offset(page.scroll, AT.0, AT.1);
        page.overflow("hidden");
        page.told();
        for animated in [false, true] {
            page.doc.scroll_to(page.scroll, 0., 40., animated);
            assert_eq!((page.offset(), page.told()), (AT, vec![]), "a scroll of the app, animated {animated}");
        }
        page.content(180);
        page.doc.commit(390., 844.);
        assert_eq!((page.offset(), page.told()), ((120., 80.), vec![(120., 80.)]), "the content got shorter");
    }
}

/// Its content got so short that it stands at (0, 0), and then long again. The view and the mark stay until `overflow`
/// changes, so at no time a finger scrolls a hidden view.
#[test]
fn a_held_view_that_came_to_its_start_is_held_until_its_overflow_changes() {
    unsafe {
        let mut page = Page::new();
        page.doc.set_scroll_offset(page.scroll, AT.0, AT.1);
        let before = page.view().0;
        page.overflow("hidden");
        let commits: [(&str, u32, u32); 4] = [("short", 200, 50), ("still short", 199, 50), ("long", 500, 400), ("longer", 500, 500)];
        for (name, width, height) in commits {
            let style = format!("width:{width}px;height:{height}px;flex-shrink:0");
            page.doc.set_attr(page.content, "style", Some(&style));
            // A change of the box itself, so that each commit visits it.
            page.doc.set_attr(page.scroll, "aria-label", Some(name));
            page.doc.commit(390., 844.);
            assert_eq!((page.view().0, page.view().1.kind), (before, HostNodeKind::ScrollView), "{name}: the same view");
            assert_eq!((page.is_held(), page.offset()), (true, (0., 0.)), "{name}");
        }
        page.told();
        page.doc.scroll_to(page.scroll, 0., 40., false);
        assert_eq!((page.offset(), page.told()), ((0., 0.), vec![]), "the app does not scroll it either");
        page.overflow("auto");
        assert_eq!((page.view().0, page.is_held(), page.offset()), (before, false, (0., 0.)), "auto");
        page.doc.scroll_to(page.scroll, 0., 40., false);
        assert_eq!(page.offset(), (0., 40.), "it scrolls again");
        for (overflow, kind) in [("visible", HostNodeKind::View), ("hidden", HostNodeKind::ScrollView)] {
            page.overflow(overflow);
            assert_eq!((page.view().1.kind, page.is_held()), (kind, overflow == "hidden"), "{overflow}");
        }
    }
}

/// A view that comes from `visible` has a new native view, which has to be told.
#[test]
fn a_view_that_is_hidden_after_it_was_visible_stands_at_its_offset() {
    unsafe {
        let mut page = Page::new();
        page.doc.set_scroll_offset(page.scroll, AT.0, AT.1);
        page.overflow("visible");
        page.told();
        page.overflow("hidden");
        assert_eq!((page.view().1.kind, page.is_held()), (HostNodeKind::ScrollView, true));
        assert_eq!((page.told(), page.offset()), (vec![AT], AT));
    }
}

/// Nothing changes for all the hidden views that were never scrolled, and none for `clip` and `visible`.
#[test]
fn a_view_that_has_nothing_to_keep_is_a_plain_one() {
    unsafe {
        let mut page = Page::new();
        page.overflow("hidden");
        assert_eq!((page.view().1.kind, page.is_held()), (HostNodeKind::View, false), "never scrolled");
        page.overflow("auto");
        page.doc.set_scroll_offset(page.scroll, AT.0, AT.1);
        for overflow in ["clip", "visible"] {
            page.overflow(overflow);
            assert_eq!((page.view().1.kind, page.is_held()), (HostNodeKind::View, false), "{overflow}");
        }
    }
}
