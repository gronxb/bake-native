//! Texts that change on screen, for TextNameTest.kt: what TalkBack is told must follow them.
use super::*;
use crate::batch::{PackedCommitBatch, decode_packed_batch};
use bake_core::{
    doc::Doc,
    node::Node,
    style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT},
    tags::Tag,
};
use std::ptr::null_mut;

unsafe fn put(doc: &mut Doc<Bridge>, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    unsafe {
        let node = doc.create_baked_node(tag);
        for &(key, value) in attrs {
            doc.set_attr(node, key, Some(value));
        }
        doc.insert_node(parent, node, null_mut());
        node
    }
}

/// The root's children: a text of free height, one in a fixed box, one with the app's own name, a
/// heading, a button with a `role="group"` box between it and its text, and texts in a fixed box that
/// are upper case, disabled and hidden.
#[test]
fn text_names_match_the_android_fixture() {
    let mut doc = Doc::new_with_host(
        Bridge::new(RecordingAndroidSink { direct: Some(vec![]), ..Default::default() }),
        AndroidViewId::ROOT,
    );
    // SAFETY: the document owns these nodes.
    unsafe {
        let root = doc.root;
        let free = put(&mut doc, root, Tag::Text, &[]);
        let fixed = put(&mut doc, root, Tag::Text, &[]);
        let named = put(&mut doc, root, Tag::Text, &[("aria-label", "Price")]);
        let heading = put(&mut doc, root, Tag::Text, &[("role", "heading"), ("aria-level", "2")]);
        let button = put(&mut doc, root, Tag::View, &[("role", "button")]);
        doc.set_handlers(button, HANDLER_PRESS);
        let group = put(&mut doc, button, Tag::View, &[("role", "group")]);
        let inside = put(&mut doc, group, Tag::Text, &[]);
        let upper = put(&mut doc, root, Tag::Text, &[("style", "text-transform: uppercase")]);
        let disabled = put(&mut doc, root, Tag::Text, &[("aria-disabled", "true")]);
        let hidden = put(&mut doc, root, Tag::Text, &[("aria-hidden", "true")]);
        let texts = [free, fixed, named, heading, inside, upper, disabled, hidden];
        for text in texts {
            doc.set_style(text, StyleKey::Width, 190., UNIT_POINT);
            if text != free {
                doc.set_style(text, StyleKey::Height, 20., UNIT_POINT);
            }
        }
        let batches: Vec<PackedCommitBatch> = ["old", "new", "", "back"]
            .into_iter()
            .map(|value| {
                for text in texts {
                    doc.set_text(text, value);
                }
                doc.commit(360., 720.);
                let sent = std::mem::take(&mut doc.host.sink.batches);
                assert_eq!(sent.len(), 1);
                sent[0].clone()
            })
            .collect();
        matches_fixture(&batches, "android-text-names.json");
        // The core sends a new name only for the heading and the button.
        for batch in &batches[1..] {
            let renamed: Vec<_> = decode_packed_batch(batch)
                .into_iter()
                .filter_map(|op| match op {
                    HostCall::SetA11y { view, .. } => Some(view.0),
                    _ => None,
                })
                .collect();
            let expected = [heading, button].map(|node| (*node).view as usize);
            assert_eq!(renamed, expected);
        }
    }
}

/// A text in a box of a fixed size names a field and a group. Its new words and both new names cross in the one batch of
/// their commit, each name once. Words that change no name bring none.
#[test]
fn new_words_and_the_names_from_them_cross_in_one_batch() {
    let mut doc = Doc::new_with_host(Bridge::new(RecordingAndroidSink::default()), AndroidViewId::ROOT);
    // SAFETY: the document owns these nodes.
    unsafe {
        let root = doc.root;
        let text = put(&mut doc, root, Tag::Text, &[("id", "t"), ("for", "f")]);
        doc.set_style(text, StyleKey::Width, 190., UNIT_POINT);
        doc.set_style(text, StyleKey::Height, 20., UNIT_POINT);
        doc.set_text(text, "old");
        let field = put(&mut doc, root, Tag::TextInput, &[("id", "f")]);
        let group = put(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]);
        doc.commit(360., 720.);
        doc.host.sink.batches.clear();
        let view = |node: *mut Node| (*node).view as usize;
        for (words, renamed) in [("new", vec![view(field), view(group)]), (" new ", vec![])] {
            doc.set_text(text, words);
            assert!(doc.host.sink.batches.is_empty(), "the words wait for the commit too");
            doc.commit(360., 720.);
            let sent = std::mem::take(&mut doc.host.sink.batches);
            assert_eq!(sent.len(), 1);
            let ops = decode_packed_batch(&sent[0]);
            assert!(matches!(&ops[0], HostCall::SetText { view, .. } if view.0 == (*text).view as usize), "{ops:?}");
            let mut names: Vec<_> = ops[1..]
                .iter()
                .map(|op| match op {
                    HostCall::SetA11y { view, a11y } => {
                        assert_eq!(a11y.label, "new");
                        view.0
                    }
                    _ => panic!("{op:?}"),
                })
                .collect();
            names.sort();
            assert_eq!(names, renamed);

            doc.set_text(text, words);
            doc.commit(360., 720.);
            assert!(doc.host.sink.batches.is_empty(), "the same words again cross nothing");
        }
    }
}
