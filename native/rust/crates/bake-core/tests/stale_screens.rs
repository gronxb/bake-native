//! Ordinary changes after which the host still shows the old screen (#1164). Each test names the class of
//! the random screens it belongs to. A document that is built at once is the expected result.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::{MockViewId, MockViewState};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn node(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn text(doc: &mut MockDoc, parent: *mut Node, style: &str, text: &str) -> *mut Node {
    let node = node(doc, parent, Tag::Text, style);
    doc.set_text(node, text);
    node
}

unsafe fn view(doc: &MockDoc, node: *mut Node) -> &MockViewState {
    &doc.host.views[&MockViewId((*node).view as usize)]
}

/// The size in the words of the first paint item.
unsafe fn painted(doc: &MockDoc, node: *mut Node) -> (f32, f32) {
    let words = &doc.host.paint[&MockViewId((*node).view as usize)];
    (f32::from_bits(words[6]), f32::from_bits(words[7]))
}

unsafe fn commit(doc: &mut MockDoc) {
    doc.commit(400., 800.);
}

/// `<Text><Text style>a</Text>{icon && <View/>}</Text>`: with the icon the text has a view of its own.
unsafe fn with_icon(style: &str) -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    let root = doc.root;
    let outer = node(&mut doc, root, Tag::Text, "");
    let inner = text(&mut doc, outer, style, "a");
    let icon = node(&mut doc, outer, Tag::View, "width: 10px; height: 10px");
    commit(&mut doc);
    (doc, [outer, inner, icon])
}

#[test]
fn class_4_a_text_shows_its_new_words_after_the_icon_beside_it_is_gone() {
    unsafe {
        let (mut doc, [outer, inner, icon]) = with_icon("width: 50px; height: 20px");
        doc.remove_node(outer, icon);
        commit(&mut doc);
        doc.set_text(inner, "new");
        commit(&mut doc);
        let runs = &view(&doc, outer).text_runs.as_ref().unwrap().runs;
        assert_eq!(runs.iter().map(|r| r.text.as_str()).collect::<String>(), "new");
    }
}

#[test]
fn class_5_a_text_gets_its_transform_when_an_icon_appears_beside_it() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let outer = node(&mut doc, root, Tag::Text, "");
        let inner = text(&mut doc, outer, "transform: translateX(5px)", "a");
        commit(&mut doc);
        node(&mut doc, outer, Tag::View, "width: 10px; height: 10px");
        commit(&mut doc);
        assert_eq!(view(&doc, inner).transform.map(|t| t.0.tx), Some(5.));
    }
}

#[test]
fn class_7_a_text_is_painted_in_its_new_size_after_the_icon_came_back() {
    unsafe {
        let (mut doc, [outer, inner, icon]) = with_icon("background-color: red");
        let old = painted(&doc, inner);
        doc.remove_node(outer, icon);
        commit(&mut doc);
        doc.set_text(inner, "a longer text");
        commit(&mut doc);
        node(&mut doc, outer, Tag::View, "width: 10px; height: 30px");
        doc.set_attr(outer, "style", Some("width: 77px"));
        commit(&mut doc);
        let frame = view(&doc, inner).frame.unwrap();
        assert_ne!((frame.w, frame.h), old, "the size is another one");
        assert_eq!(painted(&doc, inner), (frame.w, frame.h));
    }
}

/// `z-index` lifts the box to the root's view, `overflow` and `opacity` keep it in the view of its parent.
#[test]
fn class_6_a_box_keeps_its_place_when_two_boxes_around_it_change_at_once() {
    unsafe {
        for (outer_after, inner_after) in [
            ("overflow: scroll; height: 100px", "overflow: hidden"), ("overflow: scroll; height: 100px", "opacity: 0.5"),
            ("z-index: 1; position: relative", "opacity: 0.5"), ("", "opacity: 0.5"), ("", "overflow: scroll"),
            ("overflow: scroll; height: 100px", ""), ("opacity: 0.5", "transform: translateX(1px)"),
        ] {
            for outer_before in ["", "opacity: 0.5"] {
                let build = |outer_style: &str, inner_style: &str| {
                    let mut doc = mock_doc();
                    let root = doc.root;
                    let outer = node(&mut doc, root, Tag::View, outer_style);
                    let inner = node(&mut doc, outer, Tag::View, inner_style);
                    let lifted = node(&mut doc, inner, Tag::View, "position: relative; z-index: 2; top: 3px; height: 5px");
                    commit(&mut doc);
                    (doc, [outer, inner, lifted])
                };
                let (mut doc, [outer, inner, lifted]) = build(outer_before, "");
                doc.set_attr(outer, "style", Some(outer_after));
                doc.set_attr(inner, "style", Some(inner_after));
                commit(&mut doc);
                let (fresh, [.., other]) = build(outer_after, inner_after);
                assert_eq!(view(&doc, lifted).frame, view(&fresh, other).frame, "{outer_before:?} → {outer_after:?}, {inner_after:?}");
            }
        }
    }
}

/// `<Pressable><View>{…}</View></Pressable>`: two levels below the one that is named by its content.
#[test]
fn class_2_a_pressable_is_renamed_by_every_change_of_its_content() {
    unsafe {
        type Edit = unsafe fn(&mut MockDoc, *mut Node, *mut Node);
        let edits: [(&str, Edit, &str); 6] = [
            ("aria-label", |doc, _, text| doc.set_attr(text, "aria-label", Some("Close")), "Close"),
            ("aria-hidden", |doc, _, text| doc.set_attr(text, "aria-hidden", Some("true")), ""),
            ("a new text", |doc, inner, _| drop(self::text(doc, inner, "", "more")), "a more"),
            ("a removed text", |doc, inner, text| doc.remove_node(inner, text), ""),
            ("display: none", |doc, _, text| doc.set_attr(text, "style", Some("display: none")), ""),
            ("visibility", |doc, inner, _| doc.set_attr(inner, "style", Some("visibility: hidden")), ""),
        ];
        let mut wrong = Vec::new();
        for (what, edit, expected) in edits {
            let mut doc = mock_doc();
            let root = doc.root;
            let outer = node(&mut doc, root, Tag::View, "");
            doc.set_handlers(outer, HANDLER_PRESS);
            let inner = node(&mut doc, outer, Tag::View, "");
            let label = text(&mut doc, inner, "", "a");
            commit(&mut doc);
            edit(&mut doc, inner, label);
            commit(&mut doc);
            let name = view(&doc, outer).a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default();
            if name != expected {
                wrong.push((what, name));
            }
        }
        assert_eq!(wrong, []);
    }
}
