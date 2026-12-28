//! A mounted panel retains host views while hidden. Count writes from the setter as well as the commit.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::{
    node::{DIRTY_TEXT, Node},
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::{HostCall, MockViewId, MockViewState};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn view(doc: &MockDoc, node: *mut Node) -> &MockViewState {
    &doc.host.views[&MockViewId((*node).view as usize)]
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
