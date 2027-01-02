//! `aria-labelledby` can name a field. A field has no text inside it: it gives the name that its labels give it. The
//! names are those of Chromium 159 (`Accessibility.getPartialAXTree`) for the same page after the same change.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = ".fixed { width: 200px; height: 20px } .gone { display: none } .sign::after { content: '!' } .empty::after { content: '' }";

/// What changes, and the name of the field. The label is a pressable text around the field, or a text with a `for`. With the
/// field between its words and its sign, a space stands there.
const CHANGES: [(&str, &str); 11] = [
    ("nothing", "Name!"),
    ("the words", "Other!"),
    ("no words", "!"),
    ("the sign goes", "Name"),
    ("aria-label of the label", "Own"),
    ("aria-hidden around the label", "Name"),
    ("the label hides", ""),
    ("aria-label of the field", "Own"),
    ("the label goes", ""),
    ("another id", ""),
    ("another label", "New Name!"),
];

unsafe fn child(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)], text: &str) -> *mut Node {
    let node = doc.create_node(tag);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

struct Page {
    doc: Box<MockDoc>,
    first: *mut Node,
    around: *mut Node,
    label: *mut Node,
    words: *mut Node,
    field: *mut Node,
    /// Named by the field: a text with words of its own and an empty `::after`, and a box without words.
    named: [*mut Node; 2],
}

impl Page {
    unsafe fn new(with_for: bool) -> Page {
        let mut doc = mock_doc();
        doc.set_stylesheet("app.css", CSS);
        let root = doc.root;
        let first = child(&mut doc, root, Tag::View, &[], "");
        let around = child(&mut doc, root, Tag::View, &[], "");
        let label = child(&mut doc, around, Tag::Text, &[("class", "sign")], "");
        let words = child(&mut doc, label, Tag::Text, &[("class", "fixed")], "Name");
        let field = if with_for {
            doc.set_attr(label, "for", Some("f"));
            child(&mut doc, root, Tag::TextInput, &[("id", "f")], "")
        } else {
            doc.set_handlers(label, HANDLER_PRESS);
            child(&mut doc, label, Tag::TextInput, &[("id", "f")], "")
        };
        let by = [("role", "group"), ("aria-labelledby", "f"), ("class", "empty")];
        let named = [child(&mut doc, root, Tag::Text, &by, "Name"), child(&mut doc, root, Tag::View, &by[..2], "")];
        doc.commit(320., 480.);
        Page { doc, first, around, label, words, field, named }
    }

    unsafe fn names(&self) -> [String; 2] {
        self.named.map(|node| {
            let view = &self.doc.host.views[&MockViewId((*node).view as usize)];
            view.a11y.as_ref().map(|a11y| a11y.label.clone()).unwrap_or_default()
        })
    }

    /// How often the host was told a name of each of the two.
    unsafe fn told(&self) -> [usize; 2] {
        self.named.map(|node| {
            let of = MockViewId((*node).view as usize);
            self.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetA11y { view, .. } if *view == of)).count()
        })
    }

    unsafe fn change(&mut self, what: &str) {
        let (doc, label) = (&mut self.doc, self.label);
        match what {
            "nothing" => {}
            "the words" => _ = doc.set_text(self.words, "Other"),
            "no words" => _ = doc.set_text(self.words, ""),
            "the sign goes" => doc.set_class_list(label, ""),
            "aria-label of the label" => doc.set_attr(label, "aria-label", Some("Own")),
            "aria-hidden around the label" => doc.set_attr(self.around, "aria-hidden", Some("true")),
            "the label hides" => doc.set_class_list(label, "sign gone"),
            "aria-label of the field" => doc.set_attr(self.field, "aria-label", Some("Own")),
            "the label goes" => doc.remove_node(self.around, label),
            "another id" => doc.set_attr(self.field, "id", Some("other")),
            "another label" => _ = child(doc, self.first, Tag::Text, &[("for", "f")], "New"),
            _ => panic!("{what}"),
        }
        doc.commit(320., 480.);
    }
}

#[test]
fn an_element_named_by_a_field_has_the_name_that_the_labels_of_the_field_give() {
    let mut wrong = vec![];
    for with_for in [false, true] {
        for (what, want) in CHANGES {
            unsafe {
                let mut page = Page::new(with_for);
                let before = page.names();
                page.doc.host.calls.clear();
                page.change(what);
                let (names, told) = (page.names(), page.told());
                let want = if with_for { want.to_owned() } else { want.replace('!', " !").trim().to_owned() };
                let once = [0, 1].map(|i| usize::from(names[i] != before[i]));
                if names != [want.clone(), want.clone()] || told != once {
                    wrong.push(format!("for: {with_for}, {what}: {names:?} told {told:?}, not {want:?} told {once:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of {} wrong:\n{}", wrong.len(), CHANGES.len() * 2, wrong.join("\n"));
}
