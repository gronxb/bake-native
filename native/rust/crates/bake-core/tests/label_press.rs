//! A label with a press handler has a press of its own for a reader only while it has no control: with one, the press goes
//! to the control, and a second button would hide it. So each change of the control reaches the label.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::a11y::{BAKE_A11Y_CLICKABLE, compute_applied_a11y};
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn child(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let node = doc.create_node(tag);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    if !parent.is_null() {
        doc.insert_node(parent, node, null_mut());
    }
    node
}

/// Commits, and returns whether the host has a press for `label`. What it has is what a new look at the page gives.
unsafe fn pressable(doc: &mut MockDoc, label: *const Node, what: &str) -> bool {
    doc.commit(320.0, 480.0);
    let sent = (*label).applied.a11y.as_ref().unwrap();
    assert_eq!(*sent, compute_applied_a11y(label), "{what}");
    sent.flags & BAKE_A11Y_CLICKABLE != 0
}

/// A box in a box with the field `f`. Nodes that went never come back, so each round has new ones.
unsafe fn boxed(doc: &mut MockDoc, parent: *mut Node) -> [*mut Node; 3] {
    let around = child(doc, null_mut(), Tag::View, &[]);
    let inner = child(doc, around, Tag::View, &[]);
    let field = child(doc, inner, Tag::TextInput, &[("id", "f")]);
    doc.insert_node(parent, around, null_mut());
    [around, inner, field]
}

/// Each pair of changes takes the control away from the label and gives it back.
#[test]
fn a_label_has_a_press_of_its_own_only_without_a_control() {
    let changes = ["the field", "the box of the field", "all in the box", "type", "id", "for", "another element first"];
    for styled in [false, true] {
        for with_for in [true, false] {
            for what in changes {
                if !with_for && ["id", "for", "another element first"].contains(&what) {
                    continue;
                }
                unsafe {
                    let mut doc = mock_doc();
                    if styled {
                        doc.set_stylesheet("app.css", ".a { color: red }");
                    }
                    let root = doc.root;
                    let label = child(&mut doc, root, Tag::Text, if with_for { &[("for", "f")] } else { &[] });
                    doc.set_handlers(label, HANDLER_PRESS);
                    let words = child(&mut doc, label, Tag::Text, &[]);
                    doc.set_text(words, "Name");
                    let parent = if with_for { root } else { label };
                    let [mut around, mut inner, mut field] = boxed(&mut doc, parent);
                    let mut other = null_mut();
                    let what = format!("{what}, with a for {with_for}, with a stylesheet {styled}");
                    assert!(!pressable(&mut doc, label, &what), "{what}: at first");
                    for round in 0..2 {
                        match what.split(',').next().unwrap() {
                            "the field" => doc.remove_node(inner, field),
                            "the box of the field" => doc.remove_node(parent, around),
                            "all in the box" => doc.clear_children(inner),
                            "type" => doc.set_attr(field, "type", Some("hidden")),
                            "id" => doc.set_attr(field, "id", Some("g")),
                            "for" => doc.set_attr(label, "for", Some("g")),
                            _ => {
                                other = child(&mut doc, null_mut(), Tag::View, &[("id", "f")]);
                                doc.insert_node(root, other, label);
                            }
                        }
                        assert!(pressable(&mut doc, label, &what), "{what}: without the control, round {round}");
                        match what.split(',').next().unwrap() {
                            "the field" | "all in the box" => field = child(&mut doc, inner, Tag::TextInput, &[("id", "f")]),
                            "the box of the field" => [around, inner, field] = boxed(&mut doc, parent),
                            "type" => doc.set_attr(field, "type", None),
                            "id" => doc.set_attr(field, "id", Some("f")),
                            "for" => doc.set_attr(label, "for", Some("f")),
                            _ => doc.remove_node(root, other),
                        }
                        assert!(!pressable(&mut doc, label, &what), "{what}: with the control again, round {round}");
                    }
                }
            }
        }
    }
}

/// A box that hears a press is a control for a label too, and a text that hears one is, until it is a label itself.
#[test]
fn a_press_target_is_a_control_as_long_as_it_hears_a_press() {
    unsafe {
        for with_for in [true, false] {
            let mut doc = mock_doc();
            let root = doc.root;
            let label = child(&mut doc, root, Tag::Text, if with_for { &[("for", "f")] } else { &[] });
            doc.set_handlers(label, HANDLER_PRESS);
            let words = child(&mut doc, label, Tag::Text, &[]);
            doc.set_text(words, "Name");
            let target = child(&mut doc, if with_for { root } else { label }, Tag::Text, &[("id", "f")]);
            doc.set_text(target, "More");
            let look = |doc: &mut MockDoc, what: &str| pressable(doc, label, &format!("{what}, with a for {with_for}"));
            assert!(look(&mut doc, "no press"));
            doc.set_handlers(target, HANDLER_PRESS);
            assert!(!look(&mut doc, "a press"));
            doc.set_attr(target, "for", Some("g"));
            assert!(look(&mut doc, "a label itself"));
            doc.set_attr(target, "for", None);
            assert!(!look(&mut doc, "no label any more"));
            doc.set_handlers(target, 0);
            assert!(look(&mut doc, "no press any more"));
        }
    }
}

/// A text that hears a press is a control until it has a child: then it is a label itself. So the label of such a text has
/// a press of its own or not by what comes into the text and leaves it.
#[test]
fn the_first_and_the_last_child_of_a_press_target_reach_its_label() {
    unsafe {
        for with_for in [true, false] {
            let mut doc = mock_doc();
            let root = doc.root;
            let label = child(&mut doc, root, Tag::Text, if with_for { &[("for", "f")] } else { &[] });
            doc.set_handlers(label, HANDLER_PRESS);
            let words = child(&mut doc, label, Tag::Text, &[]);
            doc.set_text(words, "Name");
            let target = child(&mut doc, if with_for { root } else { label }, Tag::Text, &[("id", "f")]);
            doc.set_handlers(target, HANDLER_PRESS);
            let look = |doc: &mut MockDoc, what: &str| pressable(doc, label, &format!("{what}, with a for {with_for}"));
            for leaves in ["removed", "cleared", "moved"] {
                assert!(!look(&mut doc, "no child"), "before one is {leaves}");
                let inner = child(&mut doc, target, Tag::View, &[]);
                assert!(look(&mut doc, "a child"), "then {leaves}");
                match leaves {
                    "removed" => doc.remove_node(target, inner),
                    "cleared" => doc.clear_children(target),
                    _ => doc.insert_node(root, inner, null_mut()),
                }
            }
            assert!(!look(&mut doc, "no child again"));
        }
    }
}

/// The host hears of a label's press when it changes, once, and not when a child comes or goes that leaves it as it is. With
/// a box in it, a text gets another view, which starts without a press.
#[test]
fn the_press_of_a_label_goes_to_the_host_only_when_it_changes() {
    unsafe {
        let mut new_views = [0, 0];
        for (with_for, hears, kind) in [true, false].into_iter().flat_map(|with_for| {
            [(true, Tag::View), (true, Tag::Text), (false, Tag::View), (false, Tag::Text)].map(|(hears, kind)| (with_for, hears, kind))
        }) {
            let mut doc = mock_doc();
            let root = doc.root;
            let label = child(&mut doc, root, Tag::Text, if with_for { &[("for", "f")] } else { &[] });
            doc.set_handlers(label, HANDLER_PRESS);
            let words = child(&mut doc, label, Tag::Text, &[]);
            doc.set_text(words, "Name");
            let target = child(&mut doc, if with_for { root } else { label }, Tag::Text, &[("id", "f")]);
            doc.set_handlers(target, if hears { HANDLER_PRESS } else { 0 });
            let mut pressed = pressable(&mut doc, label, "at first");
            assert_eq!(pressed, !hears);
            let mut kids: Vec<*mut Node> = vec![];
            // How many children come, how many of the oldest go in the same commit, and whether the press changes.
            let steps = [(1, 0, true), (1, 0, false), (2, 1, false), (0, 2, false), (1, 1, false), (0, 1, true), (1, 1, false), (2, 0, true), (0, 2, true)];
            for (at, (come, go, changes)) in steps.into_iter().enumerate() {
                let what = format!("step {at}, with a for {with_for}, hears a press {hears}, {kind:?}");
                let had = (*label).view;
                doc.host.calls.clear();
                kids.extend((0..come).map(|_| child(&mut doc, target, kind, &[])));
                for kid in kids.drain(..go) {
                    doc.remove_node(target, kid);
                }
                let now = pressable(&mut doc, label, &what);
                assert_eq!(now != pressed, changes && hears, "{what}");
                let view = bake_host::MockViewId((*label).view as usize);
                let calls = doc.host.calls.iter();
                let told = calls.filter(|c| matches!(c, bake_host::HostCall::SetA11y { view: v, .. } if *v == view)).count();
                let made = doc.host.calls.iter().any(|c| matches!(c, bake_host::HostCall::CreateView { returned, .. } if *returned == view));
                assert_eq!(made, (*label).view != had, "{what}: a new view comes from a call in this commit");
                if made {
                    assert_eq!(told, usize::from(now), "{what}: calls for the label's new view");
                    new_views[usize::from(now)] += 1;
                } else {
                    assert_eq!(told, usize::from(now != pressed), "{what}: calls for the label");
                }
                let has = doc.host.views[&view].a11y.as_ref().is_some_and(|a| a.flags & BAKE_A11Y_CLICKABLE != 0);
                assert_eq!(has, now, "{what}: what the host has");
                pressed = now;
            }
        }
        assert!(new_views.iter().all(|&count| count > 0), "new views without and with a press: {new_views:?}");
    }
}

/// A box that hears a press takes the name of its label. With `type="hidden"` it is no control, and the name goes.
#[test]
fn a_control_that_becomes_hidden_by_its_type_loses_the_name_of_its_label() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let label = child(&mut doc, root, Tag::Text, &[("for", "f")]);
        doc.set_text(label, "Name");
        let target = child(&mut doc, root, Tag::Text, &[("id", "f")]);
        doc.set_handlers(target, HANDLER_PRESS);
        for (kind, name) in [(None, "Name"), (Some("hidden"), ""), (None, "Name")] {
            doc.set_attr(target, "type", kind);
            doc.commit(320.0, 480.0);
            let sent = (*target).applied.a11y.as_ref().unwrap();
            assert_eq!((sent.label.as_str(), sent), (name, &compute_applied_a11y(target)), "type {kind:?}");
        }
    }
}
