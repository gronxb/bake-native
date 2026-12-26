//! For every scroll that an app asks for of a box that is not shown or does not scroll, nothing moves: the offset of
//! before is there when the box is shown or scrolls again. "Not shown" is `display: none` on the box or around it, and a
//! box that is not in the page. The numbers are those of Chromium 159.0.8154.6 for the same steps, with a frame after each.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const BOX: &str = "width:200px;height:100px;flex-shrink:0;overflow:auto";
const STAYS: (f32, f32) = (120., 150.);

struct Page { doc: Box<MockDoc>, wrap: *mut Node, scroll: *mut Node, other: *mut Node }

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

impl Page {
    /// A scroller of 200 x 100 with content of 500 x 400, at (120, 150).
    unsafe fn new(tag: Tag) -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let wrap = add(&mut doc, root, Tag::View, "");
        let scroll = add(&mut doc, wrap, tag, BOX);
        add(&mut doc, scroll, Tag::View, "width:500px;height:400px;flex-shrink:0");
        let other = add(&mut doc, root, Tag::View, "height:10px");
        let mut page = Page { doc, wrap, scroll, other };
        page.commit();
        page.doc.scroll_to(page.scroll, STAYS.0, STAYS.1, false);
        page.commit();
        assert_eq!(page.offset(), STAYS);
        page
    }

    unsafe fn commit(&mut self) {
        self.doc.commit(390., 844.);
    }

    unsafe fn style(&mut self, node: *mut Node, style: &str) {
        self.doc.set_attr(node, "style", Some(style));
    }

    unsafe fn offset(&self) -> (f32, f32) {
        ((*self.scroll).scroll_x, (*self.scroll).scroll_y)
    }

    /// What the host has been told of the scroller since the last look.
    unsafe fn told(&mut self) -> Vec<(f32, f32)> {
        let id = MockHostConfig::view_from_raw((*self.scroll).view);
        std::mem::take(&mut self.doc.host.calls).into_iter().filter_map(|call| match call {
            HostCall::SetScrollTo { view, x, y, .. } if view == id => Some((x, y)),
            _ => None,
        }).collect()
    }
}

/// How the box stops to be shown or to scroll, and how that ends.
type Step = unsafe fn(&mut Page);
const AWAY: [(&str, Tag, Step, Step); 4] = [
    (
        "display: none",
        Tag::ScrollView,
        |p| unsafe { p.style(p.scroll, &format!("{BOX};display:none")) },
        |p| unsafe { p.style(p.scroll, BOX) },
    ),
    (
        "display: none around it",
        Tag::ScrollView,
        |p| unsafe { p.style(p.wrap, "display:none") },
        |p| unsafe { p.style(p.wrap, "") },
    ),
    (
        "overflow: visible",
        Tag::View,
        |p| unsafe { p.style(p.scroll, &BOX.replace("auto", "visible")) },
        |p| unsafe { p.style(p.scroll, BOX) },
    ),
    (
        "overflow: clip",
        Tag::View,
        |p| unsafe { p.style(p.scroll, &BOX.replace("auto", "clip")) },
        |p| unsafe { p.style(p.scroll, BOX) },
    ),
];

#[test]
fn a_box_that_is_away_takes_no_scroll() {
    for (name, tag, away, back) in AWAY {
        for animated in [false, true] {
            // With something waiting the scroll is a wish, which the end of the commit settles.
            for waiting in [false, true] {
                unsafe {
                    let case = format!("{name}, animated {animated}, something waiting {waiting}");
                    let mut page = Page::new(tag);
                    away(&mut page);
                    page.commit();
                    page.told();
                    if waiting {
                        page.style(page.other, "height:20px");
                    }
                    page.doc.scroll_to(page.scroll, 0., 40., animated);
                    page.commit();
                    assert_eq!((page.offset(), page.told()), (STAYS, vec![]), "{case}: while it is away");
                    back(&mut page);
                    page.commit();
                    assert_eq!(page.offset(), STAYS, "{case}: when it is back");
                    // It takes the next one.
                    page.told();
                    page.doc.scroll_to(page.scroll, 0., 40., false);
                    page.commit();
                    assert_eq!((page.offset(), page.told()), ((0., 40.), vec![(0., 40.)]), "{case}: after that");
                }
            }
        }
    }
}

/// The host view of a scroller can be a new one after its box did not scroll. It has to stand where the document says.
#[test]
fn the_host_knows_the_offset_of_a_box_that_is_back() {
    for (name, tag, away, back) in AWAY {
        unsafe {
            let mut page = Page::new(tag);
            let before = (*page.scroll).view;
            away(&mut page);
            page.commit();
            page.told();
            page.doc.take_unreported_scrolls();
            back(&mut page);
            page.commit();
            let is_new = (*page.scroll).view != before;
            assert_eq!(is_new, matches!(tag, Tag::View), "{name}: only a box with another kind of view gets a new one");
            assert_eq!(page.told(), if is_new { vec![STAYS] } else { vec![] }, "{name}");
            assert!(page.doc.take_unreported_scrolls().is_empty(), "{name}: nobody scrolled");
        }
    }
}

/// The limit of this rule. A browser decides at the call, because the call brings the layout up to date. Here a call with
/// something waiting is decided at the end of the commit, so what changes after the call counts too: a box that is away
/// at the call and back at the end of the same event takes the scroll. Chromium answers (120, 150) in each of these.
#[test]
fn a_box_that_is_back_in_the_same_event_takes_the_scroll() {
    for (name, tag, away, back) in AWAY {
        unsafe {
            let mut page = Page::new(tag);
            away(&mut page);
            page.doc.scroll_to(page.scroll, 0., 40., false);
            back(&mut page);
            page.commit();
            assert_eq!(page.offset(), (0., 40.), "{name}");
        }
    }
}
