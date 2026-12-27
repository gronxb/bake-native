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
