//! The name of a field and each thing it depends on: every change of its labels, and of what is in them. A group that is
//! named by the same element with `aria-labelledby` goes with it. The names are those of Chromium 159
//! (`Accessibility.getPartialAXTree`) for the same page after the same change.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = r#".gone { display: none } .unseen { visibility: hidden } .up { text-transform: uppercase }
    .star::after { content: "*" } .flex { display: flex }"#;

/// What changes, and then the name of the field `f`, of the field `g`, and of the group.
#[rustfmt::skip]
const CHANGES: [(&str, &str, &str, &str); 32] = [
    ("nothing", "Name Second", "", "Name"),
    ("the text", "Other Second", "", "Other"),
    ("no text", "Second", "", ""),
    ("aria-label", "Own Second", "", "Own"),
    ("aria-hidden", "Second", "", "Name"),
    ("aria-hidden around", "Name Second", "", "Name"),
    ("hidden", "Second", "", "Name"),
    ("hidden around", "Second", "", "Name"),
    ("display: none", "Second", "", "Name"),
    ("display: none around", "Second", "", "Name"),
    ("visibility: hidden", "Second", "", "Name"),
    ("upper case", "NAME Second", "", "NAME"),
    ("a pseudo-element", "Name* Second", "", "Name*"),
    ("a flex container", "Name Second", "", "Name"),
    ("a part comes", "Namemore Second", "", "Namemore"),
    ("a part goes", "Name Second", "", "Name"),
    ("the text of a part", "Namepiece Second", "", "Namepiece"),
    ("aria-label of a part", "Name own Second", "", "Name own"),
    ("aria-hidden of a part", "Name Second", "", "Name"),
    ("a part hides", "Name Second", "", "Name"),
    ("alt", "Name photo Second", "", "Name photo"),
    ("for another field", "Second", "Name", "Name"),
    ("no for", "Second", "", "Name"),
    ("id of the field", "", "", "Name"),
    ("id of the label", "Name Second", "", ""),
    ("the label goes", "Second", "", ""),
    ("the box goes", "Second", "", ""),
    ("all in the box go", "Second", "", ""),
    ("the label moves", "Second Name", "", "Name"),
    ("the box moves", "Second Name", "", "Name"),
    ("a new label", "New Name Second", "", "Name"),
    ("a box with a label", "New Name Second", "", "Name"),
];

unsafe fn child(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)], text: &str) -> *mut Node {
    let node = doc.create_node(tag);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    if !parent.is_null() {
        doc.insert_node(parent, node, null_mut());
    }
    node
}

/// Two boxes with a label each, both for the field `f`. The first label has its text itself or in a child, and a part if `what` needs one.
struct Page {
    doc: Box<MockDoc>,
    boxes: [*mut Node; 2],
    label: *mut Node,
    text: *mut Node,
    part: *mut Node,
    named: [*mut Node; 3],
}

impl Page {
    unsafe fn new(what: &str, in_child: bool) -> Page {
        let mut doc = mock_doc();
        doc.set_stylesheet("app.css", CSS);
        let root = doc.root;
        let boxes = [(); 2].map(|()| child(&mut doc, root, Tag::View, &[], ""));
        let label = child(&mut doc, boxes[0], Tag::Text, &[("id", "l"), ("for", "f")], if in_child { "" } else { "Name" });
        let text = if in_child { child(&mut doc, label, Tag::Text, &[("data-bake-text", "1")], "Name") } else { label };
        let part = match what {
            "alt" => child(&mut doc, label, Tag::Image, &[("alt", "pic")], ""),
            "a part comes" => null_mut(),
            _ if what.contains("part") => child(&mut doc, label, Tag::Text, &[], "part"),
            _ => null_mut(),
        };
        child(&mut doc, boxes[1], Tag::Text, &[("for", "f")], "Second");
        let [f, g] = ["f", "g"].map(|id| child(&mut doc, root, Tag::TextInput, &[("id", id)], ""));
        let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "l")], "");
        Page { doc, boxes, label, text, part, named: [f, g, group] }
    }

    unsafe fn commit(&mut self) {
        self.doc.commit(320.0, 480.0);
    }

    /// The names that the host has of the two fields and the group.
    unsafe fn names(&self) -> [String; 3] {
        self.named.map(|node| {
            let view = &self.doc.host.views[&MockViewId((*node).view as usize)];
            view.a11y.as_ref().map(|a11y| a11y.label.clone()).unwrap_or_default()
        })
    }

    /// How often the host was told a name of each of them.
    unsafe fn told(&self) -> [usize; 3] {
        self.named.map(|node| {
            let of = MockViewId((*node).view as usize);
            self.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetA11y { view, .. } if *view == of)).count()
        })
    }

    unsafe fn change(&mut self, what: &str) {
        let Page { doc, boxes: [first, second], label, text, part, named: [field, ..] } = self;
        let (root, first, second, label, text, part, field) = (doc.root, *first, *second, *label, *text, *part, *field);
        match what {
            "nothing" => {}
            "the text" => _ = doc.set_text(text, "Other"),
            "no text" => _ = doc.set_text(text, ""),
            "aria-label" => doc.set_attr(label, "aria-label", Some("Own")),
            "aria-hidden" => doc.set_attr(label, "aria-hidden", Some("true")),
            "aria-hidden around" => doc.set_attr(first, "aria-hidden", Some("true")),
            "hidden" => doc.set_attr(label, "hidden", Some("")),
            "hidden around" => doc.set_attr(first, "hidden", Some("")),
            "display: none" => doc.set_class_list(label, "gone"),
            "display: none around" => doc.set_class_list(first, "gone"),
            "visibility: hidden" => doc.set_class_list(label, "unseen"),
            "upper case" => doc.set_class_list(label, "up"),
            "a pseudo-element" => doc.set_class_list(label, "star"),
            "a flex container" => doc.set_class_list(label, "flex"),
            "a part comes" => _ = child(doc, label, Tag::Text, &[], "more"),
            "a part goes" => doc.remove_node(label, part),
            "the text of a part" => _ = doc.set_text(part, "piece"),
            "aria-label of a part" => doc.set_attr(part, "aria-label", Some("own")),
            "aria-hidden of a part" => doc.set_attr(part, "aria-hidden", Some("true")),
            "a part hides" => doc.set_class_list(part, "gone"),
            "alt" => doc.set_attr(part, "alt", Some("photo")),
            "for another field" => doc.set_attr(label, "for", Some("g")),
            "no for" => doc.set_attr(label, "for", None),
            "id of the field" => doc.set_attr(field, "id", Some("h")),
            "id of the label" => doc.set_attr(label, "id", Some("k")),
            "the label goes" => doc.remove_node(first, label),
            "the box goes" => doc.remove_node(root, first),
            "all in the box go" => doc.clear_children(first),
            "the label moves" => doc.insert_node(second, label, null_mut()),
            "the box moves" => doc.insert_node(root, first, (&(*root).children)[2]),
            "a new label" => {
                let new = child(doc, null_mut(), Tag::Text, &[("for", "f")], "New");
                doc.insert_node(root, new, first);
            }
            "a box with a label" => {
                // It is built, and a commit passes before it comes into the page.
                let around = child(doc, null_mut(), Tag::View, &[], "");
                child(doc, around, Tag::Text, &[("for", "f")], "New");
                doc.commit(320.0, 480.0);
                doc.insert_node(root, around, first);
            }
            _ => unreachable!("{what}"),
        }
    }
}

#[test]
fn a_field_follows_each_change_of_its_labels() {
    let mut wrong = Vec::new();
    for (what, f, g, group) in CHANGES {
        for in_child in [false, true] {
            // A text with a part beside it is a child.
            if !in_child && (what.contains("part") || what == "alt") {
                continue;
            }
            unsafe {
                let want = [f, g, group].map(String::from);
                let case = format!("{what}, text in a child {in_child}");
                let mut fresh = Page::new(what, in_child);
                fresh.change(what);
                fresh.commit();
                if fresh.names() != want {
                    wrong.push(format!("{case}: a new page has {:?}, Chromium {want:?}", fresh.names()));
                }
                // The change comes first, and after another one.
                for second in [false, true] {
                    let mut page = Page::new(what, in_child);
                    page.commit();
                    if second {
                        page.doc.set_text(page.text, "Before");
                        page.commit();
                        page.doc.set_text(page.text, "Name");
                        page.commit();
                    }
                    let before = page.names();
                    page.doc.host.calls.clear();
                    page.change(what);
                    page.commit();
                    let calls = [0, 1, 2].map(|at| usize::from(before[at] != want[at]));
                    if (page.names(), page.told()) != (want.clone(), calls) {
                        wrong.push(format!("{case}, second {second}: {:?} in {:?} calls, want {want:?} in {calls:?}", page.names(), page.told()));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A text in a box of a fixed size goes to the host without a commit. One that is a label, or is in one, needs a commit
/// for its field. No other text does, also on a page with labels.
#[test]
fn only_a_text_of_a_label_in_a_fixed_box_asks_for_a_commit() {
    for (what, on_text, around, commits) in [
        ("no label", &[][..], &[][..], false),
        ("the text that a group is named by", &[("id", "l")], &[], false),
        ("a label", &[("for", "f")], &[], true),
        ("in a label", &[], &[("for", "f")], true),
    ] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("app.css", ".fixed { width: 200px; height: 20px }");
            let root = doc.root;
            child(&mut doc, root, Tag::Text, &[("for", "g")], "Elsewhere");
            let outer = child(&mut doc, root, Tag::View, around, "");
            let text = child(&mut doc, outer, Tag::Text, on_text, "Name");
            doc.set_class_list(text, "fixed");
            let [field, _] = ["f", "g"].map(|id| child(&mut doc, root, Tag::TextInput, &[("id", id)], ""));
            let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "l")], "");
            doc.commit(320.0, 480.0);
            doc.set_text(text, "Other");
            assert_eq!((*root).dirty != 0, commits, "{what}");
            let name = |node: *mut Node| (*node).applied.a11y.as_ref().unwrap().label.clone();
            if what.contains("group") {
                assert_eq!(name(group), "Other", "{what}: the name went with the text");
            }
            doc.commit(320.0, 480.0);
            assert_eq!(name(field), if commits { "Other" } else { "" }, "{what}");
        }
    }
}

/// A text with a press handler is the label of the first control in it, until it has a role. A hidden input is no control.
#[test]
fn a_label_around_its_control_follows_a_role_and_a_type() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let label = child(&mut doc, root, Tag::Text, &[], "");
        doc.set_handlers(label, HANDLER_PRESS);
        child(&mut doc, label, Tag::Text, &[], "Name");
        let fields = [(); 2].map(|()| child(&mut doc, label, Tag::TextInput, &[], ""));
        let names = |doc: &mut MockDoc| {
            doc.commit(320.0, 480.0);
            fields.map(|field| (*field).applied.a11y.as_ref().map(|a11y| a11y.label.clone()).unwrap_or_default())
        };
        assert_eq!(names(&mut doc), ["Name", ""]);
        doc.set_attr(fields[0], "type", Some("hidden"));
        assert_eq!(names(&mut doc), ["", "Name"]);
        doc.set_attr(fields[0], "type", None);
        assert_eq!(names(&mut doc), ["Name", ""]);
        doc.set_attr(label, "role", Some("group"));
        assert_eq!(names(&mut doc), ["", ""]);
        doc.set_attr(label, "role", None);
        assert_eq!(names(&mut doc), ["Name", ""]);
    }
}
