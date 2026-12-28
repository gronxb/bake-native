//! A mounted panel retains host views while hidden. Count writes from the setter as well as the commit.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::{
    node::{DIRTY_TEXT, Node},
    style::Transform2D,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::{HostCall, MockViewId, MockViewState};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn view(doc: &MockDoc, node: *mut Node) -> &MockViewState {
    &doc.host.views[&MockViewId((*node).view as usize)]
}

#[test]
fn a_fixed_inline_span_reshapes_its_paragraph_on_reveal() {
    unsafe {
        let (mut doc, [wrapper, paragraph, span]) = mounted(Tag::Text);
        let root = doc.root;
        let panel = doc.create_node(Tag::View);
        doc.insert_node(root, panel, null_mut());
        doc.insert_node(panel, wrapper, null_mut());
        class(&mut doc, span, "fixed");
        assert_eq!(text(&doc, paragraph), "prefixold");
        class(&mut doc, panel, "gone");
        doc.set_text(span, "updated");
        doc.commit(400., 800.);
        class(&mut doc, panel, "");
        assert_eq!(text(&doc, paragraph), "prefixupdated");
    }
}

#[test]
fn hidden_translation_refuses_without_mutation_and_accepts_the_style_fallback() {
    unsafe {
        let (mut doc, [panel, row, _]) = mounted(Tag::View);
        let keys = [StyleKey::TranslateX, StyleKey::TranslateY];
        for key in keys {
            doc.set_style(row, key, 0., UNIT_POINT);
        }
        doc.commit(400., 800.);
        assert!(doc.try_style_translate(row, 1., 2.));
        class(&mut doc, panel, "gone");
        doc.host.calls.clear();
        let accepted = doc.try_style_translate(row, 3., 4.);
        let values = keys.map(|key| (*row).style.get(key).unwrap().value);
        assert_eq!((accepted, values, doc.host.calls.len()), (false, [1., 2.], 0));
        for (key, value) in keys.into_iter().zip([3., 4.]) {
            doc.set_style(row, key, value, UNIT_POINT);
        }
        doc.commit(400., 800.);
        assert!(doc.host.calls.iter().all(|call| matches!(call, HostCall::OnCommitEnd)));
        class(&mut doc, panel, "");
        let t = view(&doc, row).transform.unwrap().0;
        assert_eq!((t.tx, t.ty), (3., 4.));
    }
}

#[test]
fn a_keyframe_tick_and_a_direct_transform_wait_for_reveal() {
    unsafe {
        let (mut doc, [panel, row, _]) = mounted(Tag::View);
        doc.load_stylesheet("@keyframes tint { from { background-color: red } to { background-color: blue } }
            .anim { animation: tint 1000ms linear }");
        class(&mut doc, row, "anim");
        doc.tick_motion_and_flush(0.);
        class(&mut doc, panel, "gone");
        doc.host.calls.clear();
        assert!(doc.tick_motion_and_flush(500.));
        let mid = (*row).computed.background_color;
        assert_ne!(mid, 0xffff0000);
        assert_ne!(mid, 0xff0000ff);
        assert!(doc.host.calls.is_empty(), "{:?}", doc.host.calls);
        doc.set_transform_direct(row, Transform2D { tx: 12., ..Transform2D::IDENTITY });
        assert!(doc.host.calls.is_empty(), "{:?}", doc.host.calls);
        class(&mut doc, panel, "");
        let shown = view(&doc, row);
        assert_eq!(shown.transform.unwrap().0.tx, 12.);
        assert_eq!(shown.visual.as_ref().unwrap().bg_argb, mid);
    }
}

/// A direct update must reach a visible host immediately, then wait while its
/// panel is hidden, even after a class change has been processed there.
unsafe fn direct_updates(
    tag: Tag,
    write: impl Fn(&mut MockDoc, *mut Node, f32),
    direct: impl Fn(&HostCall) -> bool,
) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    doc.set_stylesheet("test", ".gone { display: none } .item { width: 90px; height: 20px }
        .changed { background-color: #112233 }");
    let [panel, item] = [Tag::View, tag].map(|kind| doc.create_node(kind));
    let root = doc.root;
    doc.insert_node(root, panel, null_mut());
    doc.insert_node(panel, item, null_mut());
    doc.set_class_list(item, "item");
    if tag == Tag::Custom {
        doc.set_custom_type(item, 500);
        doc.set_custom_payload(item, "chart");
    }
    doc.commit(400., 800.);
    doc.host.calls.clear();
    write(&mut doc, item, 0.75);
    assert_eq!(doc.host.calls.len(), 1);
    assert!(direct(&doc.host.calls[0]));
    assert_eq!(doc.commit(400., 800.).nodes_visited, 0);
    class(&mut doc, panel, "gone");
    class(&mut doc, item, "item changed");
    doc.host.calls.clear();
    for value in [0.5, 0.25, 0.25] {
        write(&mut doc, item, value);
        doc.commit(400., 800.);
        assert!(doc.host.calls.is_empty(), "{:?}", doc.host.calls);
    }
    class(&mut doc, panel, "");
    assert_eq!((*item).unheard, 0);
    (doc, item)
}

#[test]
fn direct_opacity_waits_for_reveal() {
    unsafe {
        let (doc, item) = direct_updates(
            Tag::View,
            |doc, item, value| doc.set_opacity_direct(item, value),
            |call| matches!(call, HostCall::SetOpacityDirect { .. }),
        );
        assert_eq!(view(&doc, item).visual.as_ref().unwrap().opacity, 0.25);
    }
}

#[test]
fn direct_transform_waits_for_reveal() {
    unsafe {
        let (doc, item) = direct_updates(
            Tag::View,
            |doc, item, tx| {
                doc.set_transform_direct(item, Transform2D { tx, ..Transform2D::IDENTITY });
            },
            |call| matches!(call, HostCall::SetTransformDirect { .. }),
        );
        assert_eq!(view(&doc, item).transform.unwrap().0.tx, 0.25);
    }
}

#[test]
fn custom_floats_wait_for_reveal() {
    unsafe {
        let (doc, item) = direct_updates(
            Tag::Custom,
            |doc, item, value| {
                doc.set_custom_floats(item, &[value, 9.]);
            },
            |call| matches!(call, HostCall::SetCustom { .. }),
        );
        let custom = view(&doc, item).custom.as_ref().unwrap();
        assert_eq!(custom.floats, [0.25, 9.]);
        assert_eq!(custom.utf8, "chart");
    }
}

unsafe fn text(doc: &MockDoc, node: *mut Node) -> String {
    view(doc, node).text_runs.as_ref().unwrap().runs.iter().map(|run| run.text.as_str()).collect()
}

unsafe fn class(doc: &mut MockDoc, node: *mut Node, value: &str) {
    doc.set_class_list(node, value);
    doc.commit(400., 800.);
}

/// Panel > row > fixed text, or panel > paragraph > inline span.
unsafe fn mounted(parent: Tag) -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    doc.set_stylesheet("test", ".gone { display: none } .fixed { width: 90px; height: 20px }
        .row { background-color: #112233 } .open .fixed { color: #00aa00 }");
    let [panel, row, words] = [Tag::View, parent, Tag::Text].map(|tag| doc.create_node(tag));
    let root = doc.root;
    for (outer, inner) in [(root, panel), (panel, row), (row, words)] {
        doc.insert_node(outer, inner, null_mut());
    }
    if parent == Tag::Text {
        doc.set_text(row, "prefix");
    } else {
        doc.set_class_list(row, "row");
        doc.set_class_list(words, "fixed");
    }
    doc.set_text(words, "old");
    doc.commit(400., 800.);
    (doc, [panel, row, words])
}

#[test]
fn fixed_text_waits_for_reveal_even_when_its_view_exists() {
    unsafe {
        let (mut doc, [panel, _, words]) = mounted(Tag::View);
        assert_eq!(text(&doc, words), "old");
        class(&mut doc, panel, "gone");
        doc.host.calls.clear();
        for value in ["first", "latest"] {
            doc.set_text(words, value);
            doc.commit(400., 800.);
            assert!(doc.host.calls.is_empty(), "{:?}", doc.host.calls);
        }
        class(&mut doc, panel, "");
        assert_eq!(text(&doc, words), "latest");
        assert_eq!((*words).unheard, 0);
    }
}

#[test]
fn a_class_change_does_not_publish_the_next_background_while_hidden() {
    unsafe {
        let (mut doc, [panel, row, words]) = mounted(Tag::View);
        let background = |doc: &MockDoc| view(doc, row).visual.as_ref().unwrap().bg_argb;
        assert_eq!(background(&doc), 0xff112233);
        class(&mut doc, panel, "gone");
        doc.host.calls.clear();
        class(&mut doc, row, "row open");
        assert!(doc.host.calls.iter().all(|call| matches!(call, HostCall::OnCommitEnd)));
        doc.host.calls.clear();
        doc.set_style(row, StyleKey::BackgroundColor, f64::from(0xff123456u32), UNIT_POINT);
        doc.commit(400., 800.);
        assert!(doc.host.calls.is_empty(), "{:?}", doc.host.calls);
        class(&mut doc, panel, "");
        assert_eq!(background(&doc), 0xff123456);
        assert_eq!(view(&doc, words).text_runs.as_ref().unwrap().runs[0].argb, 0xff00aa00);
    }
}

#[test]
fn a_paragraph_consumes_only_the_updates_of_spans_it_shows() {
    unsafe {
        for hide_span in [false, true] {
            let (mut doc, [panel, paragraph, span]) = mounted(Tag::Text);
            assert_eq!(text(&doc, paragraph), "prefixold");
            class(&mut doc, panel, "gone");
            if hide_span {
                class(&mut doc, span, "gone");
            }
            doc.set_text(span, "updated");
            doc.commit(400., 800.);
            assert_ne!((*span).unheard & DIRTY_TEXT, 0);
            class(&mut doc, panel, "");
            if hide_span {
                assert_eq!(text(&doc, paragraph), "prefix");
                assert_ne!((*span).unheard & DIRTY_TEXT, 0);
                class(&mut doc, span, "");
            }
            assert_eq!(text(&doc, paragraph), "prefixupdated");
            assert_eq!(((*span).dirty, (*span).unheard), (0, 0));
        }
    }
}

#[test]
fn revealing_a_flex_text_parent_does_not_resend_an_unchanged_field_value() {
    unsafe {
        let mut doc = support::mock_doc();
        doc.set_stylesheet("test", ".gone { display: none }");
        let [panel, parent, field] = [Tag::View, Tag::Text, Tag::TextInput].map(|tag| doc.create_node(tag));
        let root = doc.root;
        for (outer, inner) in [(root, panel), (panel, parent), (parent, field)] {
            doc.insert_node(outer, inner, null_mut());
        }
        doc.set_attr(parent, "style", Some("display: flex"));
        doc.set_attr(field, "value", Some("old"));
        doc.commit(400., 800.);
        assert!(doc.host.calls.iter().any(|call| matches!(call, HostCall::SetControl { .. })));
        doc.set_class_list(panel, "gone");
        doc.commit(400., 800.);
        doc.host.calls.clear();
        doc.set_class_list(panel, "");
        doc.commit(400., 800.);
        let writes = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetControl { .. })).count();
        assert_eq!(writes, 0);
    }
}
