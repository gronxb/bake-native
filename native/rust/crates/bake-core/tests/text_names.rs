//! A name follows the text on the screen, whatever the size of its box (#879). A plain `<Text>` gets no
//! name from the core: the host answers with the text it shows. A button, a heading and a text with a
//! press get theirs from the core, which sends it again when the text changes.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::{
    node::Node,
    style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc};

const OLD: &str = "held 0: none";
const NEW: &str = "held 1: 354 ms";

unsafe fn put(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let node = doc.create_node(tag);
    for &(key, value) in attrs {
        doc.set_attr(node, key, Some(value));
    }
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn line(doc: &mut MockDoc, parent: *mut Node, fixed: bool, attrs: &[(&str, &str)]) -> *mut Node {
    let node = put(doc, parent, Tag::Text, attrs);
    doc.set_style(node, StyleKey::Width, 190.0, UNIT_POINT);
    if fixed {
        doc.set_style(node, StyleKey::Height, 20.0, UNIT_POINT);
    }
    doc.set_text(node, OLD);
    node
}

unsafe fn button(doc: &mut MockDoc, parent: *mut Node) -> *mut Node {
    let node = put(doc, parent, Tag::View, &[("role", "button")]);
    doc.set_handlers(node, HANDLER_PRESS);
    node
}

/// Every name the host got for `node`, oldest first.
unsafe fn names(calls: &[HostCall], node: *mut Node) -> Vec<String> {
    let id = MockViewId((*node).view as usize);
    calls
        .iter()
        .filter_map(|call| match call {
            HostCall::SetA11y { view, a11y } if *view == id => Some(a11y.label.clone()),
            _ => None,
        })
        .collect()
}

unsafe fn change(doc: &mut MockDoc, node: *mut Node, text: &str) -> Vec<HostCall> {
    let before = doc.host.calls.len();
    doc.set_text(node, text);
    doc.commit(393.0, 852.0);
    doc.host.calls[before..].to_vec()
}

#[test]
fn the_host_answers_for_a_plain_text() {
    for fixed in [false, true] {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let text = line(&mut doc, root, fixed, &[]);
            doc.commit(393.0, 852.0);
            assert_eq!(names(&doc.host.calls, text), [""], "mount, fixed {fixed}");
            let calls = change(&mut doc, text, NEW);
            assert!(names(&calls, text).is_empty(), "fixed {fixed}: {calls:?}");
            // The desktop hosts and the parity checks read the snapshot.
            let tree = doc.a11y_snapshot().unwrap();
            assert_eq!(tree.children[0].label, NEW, "fixed {fixed}");
        }
    }
}

#[test]
fn a_fixed_box_still_costs_one_text_write() {
    for attrs in [&[][..], &[("aria-label", "Price")]] {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let outer = put(&mut doc, root, Tag::View, &[]);
            let text = line(&mut doc, outer, true, attrs);
            doc.commit(393.0, 852.0);
            for value in [NEW, "", OLD] {
                let layouts = doc.layout_runs;
                let calls = change(&mut doc, text, value);
                let work: Vec<_> = calls.iter().filter(|call| !matches!(call, HostCall::OnCommitEnd)).collect();
                assert!(matches!(work[..], [HostCall::SetText { .. }]), "{attrs:?} {value:?}: {work:?}");
                assert_eq!(doc.layout_runs, layouts);
            }
        }
    }
}

#[test]
fn a_text_keeps_the_name_of_the_app() {
    for fixed in [false, true] {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let text = line(&mut doc, root, fixed, &[("aria-label", "Price")]);
            doc.commit(393.0, 852.0);
            assert_eq!(names(&doc.host.calls, text), ["Price"]);
            let calls = change(&mut doc, text, NEW);
            assert!(names(&calls, text).is_empty(), "fixed {fixed}: {calls:?}");
            // Without the app's name the host answers again.
            doc.set_attr(text, "aria-label", None);
            doc.commit(393.0, 852.0);
            assert_eq!(names(&doc.host.calls, text), ["Price", ""], "fixed {fixed}");
        }
    }
}

/// The host answers with the text it was sent, so that has to be the app's text. Preserved white space
/// differs only where nothing is spoken: a tab arrives as spaces, a last line break not at all.
#[test]
fn the_shown_text_is_the_text_of_the_app() {
    let cases = [
        ("normal", "a\tb", "a\tb"),
        ("normal", "10\u{a0}km", "10\u{a0}km"),
        ("normal", "\u{a0}edge\u{a0}", "\u{a0}edge\u{a0}"),
        ("normal", "hyphen\u{ad}ation", "hyphen\u{ad}ation"),
        ("pre-wrap", "10\u{a0}km", "10\u{a0}km"),
        ("pre-wrap", "hyphen\u{ad}ation", "hyphen\u{ad}ation"),
        ("pre-wrap", "a\tb", "a       b"),
        ("pre-wrap", "a\nb\n", "a\nb"),
    ];
    for (white_space, text, shown) in cases {
        for fixed in [false, true] {
            unsafe {
                let mut doc = mock_doc();
                let root = doc.root;
                let style = format!("white-space: {white_space}");
                let node = line(&mut doc, root, fixed, &[("style", &style)]);
                doc.commit(393.0, 852.0);
                let calls = change(&mut doc, node, text);
                assert!(names(&calls, node).is_empty());
                let sent: String = calls
                    .iter()
                    .filter_map(|call| match call {
                        HostCall::SetText { runs, .. } => Some(runs.runs[0].text.clone()),
                        _ => None,
                    })
                    .collect();
                assert_eq!(sent, shown, "{white_space}, fixed {fixed}");
            }
        }
    }
}

#[test]
fn a_heading_that_becomes_plain_gives_its_name_back() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let text = line(&mut doc, root, true, &[("role", "heading"), ("aria-level", "2")]);
        doc.commit(393.0, 852.0);
        doc.set_attr(text, "role", None);
        doc.set_attr(text, "aria-level", None);
        doc.commit(393.0, 852.0);
        assert_eq!(names(&doc.host.calls, text), [OLD, ""]);
        let calls = change(&mut doc, text, NEW);
        assert!(names(&calls, text).is_empty(), "{calls:?}");
    }
}

/// iOS and Android answer with the sent text, the desktop with the snapshot.
#[test]
fn a_transformed_text_has_one_name_on_every_host() {
    for fixed in [false, true] {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let text = line(&mut doc, root, fixed, &[("style", "text-transform: uppercase")]);
            doc.commit(393.0, 852.0);
            let calls = change(&mut doc, text, NEW);
            assert!(names(&calls, text).is_empty());
            let sent = calls.iter().find_map(|call| match call {
                HostCall::SetText { runs, .. } => Some(runs.runs[0].text.as_str()),
                _ => None,
            });
            assert_eq!(sent, Some("HELD 1: 354 MS"), "fixed {fixed}");
            assert_eq!(doc.a11y_snapshot().unwrap().children[0].label, "HELD 1: 354 MS");
        }
    }
}

#[test]
fn hidden_and_disabled_texts_keep_their_flags() {
    use bake_core::a11y::{BAKE_A11Y_DISABLED, BAKE_A11Y_HIDDEN};
    for (attr, flag) in [("aria-hidden", BAKE_A11Y_HIDDEN), ("aria-disabled", BAKE_A11Y_DISABLED)] {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let text = line(&mut doc, root, true, &[(attr, "true")]);
            doc.commit(393.0, 852.0);
            assert_eq!((*text).applied.a11y.as_ref().unwrap().flags, flag, "{attr}");
            let calls = change(&mut doc, text, NEW);
            assert!(names(&calls, text).is_empty(), "{attr}");
        }
    }
}

type Build = unsafe fn(&mut MockDoc, bool) -> (*mut Node, *mut Node);

#[test]
fn a_name_made_from_text_follows_it() {
    // Each builds its tree and returns the text and the node that has its name from it.
    let cases: [(&str, Build); 8] = [
        ("heading", |doc, fixed| unsafe {
            let root = doc.root;
            let text = line(doc, root, fixed, &[("role", "heading"), ("aria-level", "2")]);
            (text, text)
        }),
        ("text with a press", |doc, fixed| unsafe {
            let root = doc.root;
            let text = line(doc, root, fixed, &[]);
            doc.set_handlers(text, HANDLER_PRESS);
            (text, text)
        }),
        ("text with break-all", |doc, fixed| unsafe {
            let root = doc.root;
            let text = line(doc, root, fixed, &[("style", "word-break: break-all")]);
            (text, text)
        }),
        ("text with balanced lines", |doc, fixed| unsafe {
            let root = doc.root;
            let text = line(doc, root, fixed, &[("style", "text-wrap: balance")]);
            (text, text)
        }),
        ("box with a press", |doc, fixed| unsafe {
            let root = doc.root;
            let outer = put(doc, root, Tag::View, &[]);
            doc.set_handlers(outer, HANDLER_PRESS);
            (line(doc, outer, fixed, &[]), outer)
        }),
        ("button", |doc, fixed| unsafe {
            let root = doc.root;
            let outer = button(doc, root);
            (line(doc, outer, fixed, &[]), outer)
        }),
        ("button around a group", |doc, fixed| unsafe {
            let root = doc.root;
            let outer = button(doc, root);
            let group = put(doc, outer, Tag::View, &[("role", "group")]);
            (line(doc, group, fixed, &[]), outer)
        }),
        ("button around two groups", |doc, fixed| unsafe {
            let root = doc.root;
            let outer = button(doc, root);
            let group = put(doc, outer, Tag::View, &[("role", "group")]);
            let inner = put(doc, group, Tag::View, &[("role", "group")]);
            (line(doc, inner, fixed, &[]), outer)
        }),
    ];
    for (name, build) in cases {
        for fixed in [false, true] {
            unsafe {
                let mut doc = mock_doc();
                let (text, named) = build(&mut doc, fixed);
                doc.commit(393.0, 852.0);
                assert_eq!(names(&doc.host.calls, named), [OLD], "{name}, fixed {fixed}, mount");
                for value in [NEW, "", OLD] {
                    let calls = change(&mut doc, text, value);
                    assert_eq!(names(&calls, named), [value], "{name}, fixed {fixed}");
                }
            }
        }
    }
}
