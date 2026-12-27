//! `refreshing` and `onRefresh` on their way to the host. A host takes a write of `refreshing` as the answer to its
//! `refresh` event, so it needs every write and nothing else (docs/design/pull-to-refresh/cases.json, rows 11 to 13).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const REFRESHING: &str = "data-bake-refreshing";
const ON_REFRESH: &str = "data-bake-on-refresh";

unsafe fn scroller(doc: &mut MockDoc, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let node = doc.create_node(tag);
    for (name, value) in attrs {
        doc.set_attr(node, name, Some(value));
    }
    doc.insert_node(doc.root, node, null_mut());
    node
}

/// Commits, and returns what the host heard.
unsafe fn heard(doc: &mut MockDoc) -> Vec<(&'static str, bool)> {
    doc.commit(320., 640.);
    std::mem::take(&mut doc.host.refresh_calls).into_iter().map(|(_, name, value)| (name, value)).collect()
}

#[test]
fn the_same_value_again_reaches_the_host() {
    for tag in [Tag::ScrollView, Tag::List] {
        let mut doc = mock_doc();
        unsafe {
            let node = scroller(&mut doc, tag, &[(ON_REFRESH, "true")]);
            assert_eq!(heard(&mut doc), [("onRefresh", true)]);
            for value in ["false", "false", "true", "true"] {
                doc.set_attr(node, REFRESHING, Some(value));
                assert_eq!(heard(&mut doc), [("refreshing", value == "true")], "{tag:?}");
            }
            doc.set_attr(node, REFRESHING, None);
            assert_eq!(heard(&mut doc), [("refreshing", false)]);
        }
    }
}

/// An event waits through commits that have nothing to do with it.
#[test]
fn another_commit_tells_nothing() {
    let mut doc = mock_doc();
    unsafe {
        let node = scroller(&mut doc, Tag::ScrollView, &[(ON_REFRESH, "true"), (REFRESHING, "true")]);
        assert_eq!(heard(&mut doc), [("onRefresh", true), ("refreshing", true)]);
        doc.set_attr(node, "aria-label", Some("Messages"));
        doc.set_attr(node, "style", Some("height: 100px"));
        doc.set_attr(node, ON_REFRESH, Some("true"));
        assert_eq!(heard(&mut doc), []);
        doc.set_attr(node, ON_REFRESH, None);
        assert_eq!(heard(&mut doc), [("onRefresh", false)]);
    }
}

/// The last value of a commit counts, and one commit tells it once.
#[test]
fn two_writes_in_one_commit_are_one() {
    let mut doc = mock_doc();
    unsafe {
        let node = scroller(&mut doc, Tag::ScrollView, &[]);
        assert_eq!(heard(&mut doc), []);
        doc.set_attr(node, REFRESHING, Some("true"));
        doc.set_attr(node, REFRESHING, Some("false"));
        assert_eq!(heard(&mut doc), [("refreshing", false)]);
    }
}

#[test]
fn a_new_view_hears_what_the_scroller_has() {
    let mut doc = mock_doc();
    unsafe {
        let node = scroller(&mut doc, Tag::ScrollView, &[("style", "display: none"), (REFRESHING, "true")]);
        assert_eq!(heard(&mut doc), [], "it has no view yet");
        doc.set_attr(node, "style", None);
        assert_eq!(heard(&mut doc), [("refreshing", true)]);
        doc.remove_node(doc.root, node);
        doc.set_attr(node, REFRESHING, Some("false"));
        assert_eq!(heard(&mut doc), [], "a scroller that is gone gets no answer");

        let other = scroller(&mut doc, Tag::ScrollView, &[(REFRESHING, "true")]);
        assert_eq!(heard(&mut doc), [("refreshing", true)], "one call for a write and a new view");
        doc.set_attr(other, REFRESHING, Some("false"));
        doc.remove_node(doc.root, other);
        assert_eq!(heard(&mut doc), []);
    }
}

/// Other elements keep the names as plain attributes.
#[test]
fn only_scrollers_tell_the_host() {
    let mut doc = mock_doc();
    unsafe {
        scroller(&mut doc, Tag::View, &[(ON_REFRESH, "true"), (REFRESHING, "true")]);
        assert_eq!(heard(&mut doc), []);
    }
}

/// Commits, and returns the colors that the host heard and whether it heard anything else.
unsafe fn colors(doc: &mut MockDoc) -> (Vec<u32>, u32) {
    let stats = doc.commit(320., 640.);
    (std::mem::take(&mut doc.host.refresh_colors).into_iter().map(|(_, argb)| argb).collect(), stats.host_calls)
}

const RED: u32 = 0xffff_0000;
const BLUE: u32 = 0xff00_00ff;
const NONE: [u32; 0] = [];

#[test]
fn a_scroller_with_one_of_the_props_tells_its_color_once() {
    for tag in [Tag::ScrollView, Tag::List] {
        for prop in [REFRESHING, ON_REFRESH] {
            let mut doc = mock_doc();
            unsafe {
                let node = scroller(&mut doc, tag, &[("style", "height: 100px; color: #ff0000"), (prop, "true")]);
                assert_eq!(colors(&mut doc).0, [RED], "{tag:?} {prop}: with the view");
                doc.set_attr(node, prop, Some("true"));
                assert_eq!(colors(&mut doc).0, NONE, "{tag:?} {prop}: the same color");
                doc.set_attr(node, "style", Some("height: 100px; color: #0000ff"));
                assert_eq!(colors(&mut doc).0, [BLUE], "{tag:?} {prop}: another color");
                assert_eq!(colors(&mut doc).0, NONE, "{tag:?} {prop}: nothing new");
                doc.set_attr(node, "style", Some("height: 100px; color: #0000ff; visibility: hidden"));
                assert_eq!(colors(&mut doc).0, [0], "{tag:?} {prop}: hidden");
            }
        }
    }
}

/// The color is inherited, and a prop can come after the scroller has its view.
#[test]
fn the_color_of_a_parent_and_a_late_prop() {
    let mut doc = mock_doc();
    unsafe {
        let parent = scroller(&mut doc, Tag::View, &[("style", "color: #ff0000")]);
        let node = doc.create_node(Tag::ScrollView);
        doc.insert_node(parent, node, null_mut());
        assert_eq!(colors(&mut doc).0, NONE);
        doc.set_attr(node, ON_REFRESH, Some("true"));
        assert_eq!(colors(&mut doc).0, [RED], "with the prop");
        doc.set_attr(parent, "style", Some("color: #0000ff"));
        assert_eq!(colors(&mut doc).0, [BLUE], "the parent has another one");
        doc.set_attr(node, ON_REFRESH, None);
        doc.set_attr(parent, "style", Some("color: #ff0000"));
        assert_eq!(colors(&mut doc).0, NONE, "no prop any more");
        doc.set_attr(node, REFRESHING, Some("true"));
        assert_eq!(colors(&mut doc).0, [RED], "a prop again");
    }
}

#[test]
fn a_scroller_without_the_props_costs_no_call() {
    for tag in [Tag::ScrollView, Tag::List] {
        let mut doc = mock_doc();
        unsafe {
            // The color of a border is `currentcolor`, and goes to the host with the box. So this box names its own.
            let node = scroller(&mut doc, tag, &[("style", "height: 100px; border-color: #123456; color: #ff0000")]);
            assert_eq!(colors(&mut doc).0, NONE, "{tag:?}");
            doc.host.calls.clear();
            doc.set_attr(node, "style", Some("height: 100px; border-color: #123456; color: #0000ff"));
            let heard = colors(&mut doc);
            assert_eq!(heard, (vec![], 0), "{tag:?}: another color is no call to the host: {:?}", doc.host.calls);
        }
    }
}
