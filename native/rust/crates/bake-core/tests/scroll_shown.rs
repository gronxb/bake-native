//! For every box that has been scrolled and does not scroll now, its content is where the host draws it, at offset 0:
//! in the rectangles, for a tap, in the accessibility tree and in the layout dump. When the box scrolls again, the
//! offset is back. `overflow: hidden` keeps its content moved. Offsets as in Chromium 159.0.8154.6 for the same steps.
//!
//! Limit: the hosts on phones draw a view with `overflow: hidden` at 0 all the same (#1160).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{a11y::AxNodeSnapshot, node::Node, style::Frame, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const AT: (f32, f32) = (120., 150.);

struct Page { doc: Box<MockDoc>, scroll: *mut Node, first: *mut Node, second: *mut Node, lifted: *mut Node }

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, name: &str, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.set_attr(node, "role", Some("button"));
    doc.set_attr(node, "aria-label", Some(name));
    doc.insert_node(parent, node, null_mut());
    node
}

fn labelled<'a>(tree: &'a AxNodeSnapshot, label: &str) -> Option<&'a AxNodeSnapshot> {
    if tree.label == label { Some(tree) } else { tree.children.iter().find_map(|child| labelled(child, label)) }
}

impl Page {
    /// A scroller of 200 x 100 at (10, 20) with content of 500 x 400. `first` is where it starts, `second` where it
    /// stands after a scroll to `AT`. `lifted` is placed by the page, so the scroller never moves it.
    unsafe fn new() -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let scroll = doc.create_node(Tag::View);
        doc.insert_node(root, scroll, null_mut());
        let content = doc.create_node(Tag::View);
        doc.set_attr(content, "style", Some("width:500px;height:400px;flex-shrink:0"));
        doc.insert_node(scroll, content, null_mut());
        let first = add(&mut doc, content, "first", "width:500px;height:150px;flex-shrink:0");
        let second = add(&mut doc, content, "second", "width:500px;height:150px;flex-shrink:0");
        let lifted = add(&mut doc, content, "lifted", "position:absolute;left:300px;top:400px;width:40px;height:30px");
        let mut page = Page { doc, scroll, first, second, lifted };
        page.overflow("auto");
        page.doc.set_scroll_offset(page.scroll, AT.0, AT.1);
        page
    }

    unsafe fn overflow(&mut self, value: &str) {
        let style = format!("margin:20px 0 0 10px;width:200px;height:100px;flex-shrink:0;overflow:{value}");
        self.doc.set_attr(self.scroll, "style", Some(&style));
        self.doc.commit(390., 844.);
    }

    /// The content stands `x` and `y` further to the left and up than without a scroll.
    unsafe fn stands_at(&self, (x, y): (f32, f32), case: &str) {
        let place = Frame { x: 10. - x, y: 20. - y, w: 500., h: 150. };
        assert_eq!(self.doc.node_rect(self.first), place, "{case}: rectangle");
        let tree = self.doc.a11y_snapshot().expect("a tree");
        assert_eq!(labelled(&tree, "first").expect("the first one").frame, place, "{case}: accessibility");
        // In the top left corner of the box.
        let expected = if y == 0. { self.first } else { self.second };
        assert_eq!(self.doc.hit_test(15., 25.), expected, "{case}: tap");
        assert_eq!(self.doc.node_rect(self.lifted), Frame { x: 300., y: 400., w: 40., h: 30. }, "{case}: placed by the page");
        assert_eq!(self.doc.hit_test(310., 410.), self.lifted, "{case}: tap on the one placed by the page");
    }
}

#[test]
fn the_content_of_a_box_that_stopped_scrolling_is_where_it_is_drawn() {
    for (away, shown) in [("visible", (0., 0.)), ("clip", (0., 0.)), ("hidden", AT)] {
        unsafe {
            let mut page = Page::new();
            page.stands_at(AT, "scrolled");
            page.overflow(away);
            page.stands_at(shown, away);
            let dump = page.doc.layout_dump_json();
            page.overflow("auto");
            page.stands_at(AT, &format!("{away}, and it scrolls again"));
            assert_eq!(((*page.scroll).scroll_x, (*page.scroll).scroll_y), AT, "{away}");
            // A box that was never scrolled and has the same style has the same dump.
            if shown == (0., 0.) {
                let mut new = Page::new();
                new.doc.set_scroll_offset(new.scroll, 0., 0.);
                new.overflow(away);
                assert_eq!(boxes(&dump), boxes(&new.doc.layout_dump_json()), "{away}: layout dump");
            }
        }
    }
}

/// The dump without the addresses of views and nodes.
fn boxes(dump: &str) -> String {
    let mut all = dump.to_owned();
    for key in ["\"host_id\":", "\"node_ptr\":", "\"text_node_ptr\":"] {
        all = all.split(key).enumerate().map(|(i, part)| if i == 0 { part } else { part.trim_start_matches(|c: char| c != ',') }).collect();
    }
    all
}

/// The report of a last scroll can come after the box stopped to scroll. It moves nothing then, and counts afterwards.
#[test]
fn a_late_report_moves_nothing_until_the_box_scrolls_again() {
    unsafe {
        let mut page = Page::new();
        page.overflow("visible");
        page.doc.set_scroll_offset(page.scroll, 100., 160.);
        page.stands_at((0., 0.), "after a late report");
        page.overflow("auto");
        page.stands_at((100., 160.), "and it scrolls again");
    }
}
