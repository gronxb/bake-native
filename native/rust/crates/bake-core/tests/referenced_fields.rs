//! `aria-labelledby` can name a field. A field has no text inside it: it gives the name that its labels give it, else
//! its placeholder. The names are those of Chromium 159 (`Accessibility.getPartialAXTree`) for the same page after the same change.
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

/// The same for a field with a placeholder: a label comes first, and the placeholder when no label has words.
const WITH_PLACEHOLDER: [(&str, &str); 13] = [
    ("nothing", "Name!"),
    ("the words", "Other!"),
    ("no words", "!"),
    ("no words and no sign", "Search"),
    ("aria-label of the label", "Own"),
    ("aria-hidden around the label", "Name"),
    ("the label hides", "Search"),
    ("aria-label of the field", "Own"),
    ("a blank aria-label of the field", "Name!"),
    ("another id", ""),
    ("another label", "New Name!"),
    ("another placeholder", "Name!"),
    ("no placeholder", "Name!"),
];

/// For a label beside such a field. One around it would go with the field in it, or name another one.
const LABEL_GOES: [(&str, &str); 4] = [
    ("the label goes", "Search"),
    ("the label goes, then another placeholder", "Find it"),
    ("the label goes, then the field is a checkbox", ""),
    ("the field is hidden for good", ""),
];

/// A field with a placeholder and no label.
const WITHOUT_LABEL: [(&str, &str); 11] = [
    ("nothing", "Search"),
    ("another placeholder", "Find it"),
    ("no placeholder", ""),
    ("the field hides", "Search"),
    ("aria-hidden on the field", "Search"),
    ("aria-label of the field", "Own"),
    ("a blank aria-label of the field", "Search"),
    ("another label", "New"),
    ("another id", ""),
    ("the field is a password", "Search"),
    ("the field is hidden for good", ""),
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

#[derive(Clone, Copy, Debug, PartialEq)]
enum Label {
    Around,
    For,
    None,
}

impl Page {
    unsafe fn new(kind: Label, placeholder: Option<&str>) -> Page {
        let mut doc = mock_doc();
        doc.set_stylesheet("app.css", CSS);
        let root = doc.root;
        let first = child(&mut doc, root, Tag::View, &[], "");
        let around = child(&mut doc, root, Tag::View, &[], "");
        let label = child(&mut doc, around, Tag::Text, &[("class", "sign")], "");
        let words = child(&mut doc, label, Tag::Text, &[("class", "fixed")], "Name");
        match kind {
            Label::Around => doc.set_handlers(label, HANDLER_PRESS),
            Label::For => doc.set_attr(label, "for", Some("f")),
            Label::None => doc.remove_node(around, label),
        }
        let field = child(&mut doc, if kind == Label::Around { label } else { root }, Tag::TextInput, &[("id", "f")], "");
        doc.set_attr(field, "placeholder", placeholder);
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
            "no words and no sign" => {
                doc.set_text(self.words, "");
                doc.set_class_list(label, "");
            }
            "a blank aria-label of the field" => doc.set_attr(self.field, "aria-label", Some(" ")),
            "another placeholder" => doc.set_attr(self.field, "placeholder", Some(" Find  it ")),
            "no placeholder" => doc.set_attr(self.field, "placeholder", None),
            "the field hides" => doc.set_class_list(self.field, "gone"),
            "aria-hidden on the field" => doc.set_attr(self.field, "aria-hidden", Some("true")),
            "the field is a password" => doc.set_attr(self.field, "type", Some("password")),
            "the field is hidden for good" => doc.set_attr(self.field, "type", Some("hidden")),
            "the field is a checkbox" => doc.set_attr(self.field, "type", Some("checkbox")),
            "another id" => doc.set_attr(self.field, "id", Some("other")),
            "another label" => _ = child(doc, self.first, Tag::Text, &[("for", "f")], "New"),
            _ => panic!("{what}"),
        }
        doc.commit(320., 480.);
    }
}

/// The wrong names after each of `changes`. Of two changes with "then" between them, the last one is counted.
unsafe fn check(kind: Label, placeholder: Option<&str>, changes: &[(&str, &str)]) -> Vec<String> {
    let mut wrong = vec![];
    for &(what, want) in changes {
        let mut page = Page::new(kind, placeholder);
        let (first, last) = what.rsplit_once(", then ").unwrap_or(("nothing", what));
        page.change(first);
        let before = page.names();
        page.doc.host.calls.clear();
        page.change(last);
        let (names, told) = (page.names(), page.told());
        let want = if kind == Label::Around { want.replace('!', " !").trim().to_owned() } else { want.to_owned() };
        let once = [0, 1].map(|i| usize::from(names[i] != before[i]));
        if names != [want.clone(), want.clone()] || told != once {
            wrong.push(format!("{kind:?}, {placeholder:?}, {what}: {names:?} told {told:?}, not {want:?} told {once:?}"));
        }
    }
    wrong
}

#[test]
fn an_element_named_by_a_field_has_the_name_that_the_labels_of_the_field_give() {
    let wrong = [Label::Around, Label::For].map(|kind| unsafe { check(kind, None, &CHANGES) }).concat();
    assert!(wrong.is_empty(), "{} of {} wrong:\n{}", wrong.len(), CHANGES.len() * 2, wrong.join("\n"));
}

#[test]
fn a_field_without_a_name_from_a_label_gives_its_placeholder() {
    let mut wrong = [Label::Around, Label::For].map(|kind| unsafe { check(kind, Some("Search"), &WITH_PLACEHOLDER) }).concat();
    wrong.extend(unsafe { check(Label::For, Some("Search"), &LABEL_GOES) });
    wrong.extend(unsafe { check(Label::None, Some("Search"), &WITHOUT_LABEL) });
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A page with a label `c` ("w", with the part `p`, "v", when `part`) and its field `a`. The named element has `ids`.
struct List {
    label: Label,
    part: bool,
    attrs: &'static [(&'static str, &'static str)],
    /// The field names itself. Otherwise a group does.
    itself: bool,
    ids: &'static str,
    want: String,
}

const LISTS: [(&[(&str, &str)], &[(&str, &str)]); 3] = [
    (&[], &[("a", "w"), ("a a", "w"), ("c a", "w"), ("a c", "w w"), ("c a c", "w w")]),
    (&[("placeholder", "P")], &[("a", "w"), ("a a", "w P"), ("c a", "w P"), ("a c", "w w"), ("c a c", "w P w")]),
    (&[("aria-label", "L")], &[("a", "L"), ("a a", "L L"), ("c a", "w L"), ("a c", "L w"), ("c a c", "w L w")]),
];

impl List {
    /// The names before and after the label gets the words "x", and how often the host was told the second one.
    unsafe fn names(&self) -> (String, String, usize) {
        let mut doc = mock_doc();
        doc.set_stylesheet("app.css", CSS);
        let root = doc.root;
        let label = child(&mut doc, root, Tag::Text, &[("id", "c")], "");
        let words = child(&mut doc, label, Tag::Text, &[("class", "fixed")], "w");
        if self.part {
            child(&mut doc, label, Tag::Text, &[("id", "p")], "v");
        }
        let mut field = [&[("id", "a")], self.attrs].concat();
        match self.label {
            Label::Around => doc.set_handlers(label, HANDLER_PRESS),
            Label::For => doc.set_attr(label, "for", Some("a")),
            Label::None => doc.remove_node(root, label),
        }
        let by = ("aria-labelledby", self.ids);
        if self.itself {
            field.push(by);
        }
        let parent = if self.label == Label::Around { label } else { root };
        let mut named = child(&mut doc, parent, Tag::TextInput, &field, "");
        if !self.itself {
            named = child(&mut doc, root, Tag::View, &[("role", "group"), by], "");
        }
        doc.commit(320., 480.);
        let of = MockViewId((*named).view as usize);
        let name = |doc: &MockDoc| doc.host.views[&of].a11y.as_ref().map(|a11y| a11y.label.clone()).unwrap_or_default();
        let before = name(&doc);
        doc.host.calls.clear();
        doc.set_text(words, "x");
        doc.commit(320., 480.);
        let told = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetA11y { view, .. } if *view == of)).count();
        (before, name(&doc), told)
    }
}

/// A browser reads a label once in one name: a field gives nothing of its label that the name has already. An element that the
/// list itself names is read each time.
#[test]
fn a_list_of_ids_reads_the_label_of_a_field_once() {
    let mut lists = vec![];
    for (attrs, wants) in LISTS {
        for &(ids, want) in wants {
            let labelled = attrs.first().is_some_and(|attr| attr.0 == "aria-label");
            // The label around the field reads the `aria-label` in it too.
            let around = if labelled { want.replace('w', "w L") } else { want.into() };
            for (label, want) in [(Label::For, want.to_owned()), (Label::Around, around)] {
                // The `aria-label` of an element comes before its list here, so a field with one does not name itself by a list.
                for &itself in if labelled { &[false][..] } else { &[false, true] } {
                    lists.push(List { label, part: false, attrs, itself, ids, want: want.clone() });
                }
            }
        }
    }
    let placeholder: &[(&str, &str)] = &[("placeholder", "P")];
    for itself in [false, true] {
        lists.push(List { label: Label::None, part: false, attrs: &[], itself, ids: "a a", want: String::new() });
        lists.push(List { label: Label::None, part: false, attrs: placeholder, itself, ids: "a", want: "P".into() });
        lists.push(List { label: Label::None, part: false, attrs: placeholder, itself, ids: "a a", want: "P P".into() });
    }
    for label in [Label::Around, Label::For] {
        for (ids, want) in [("p a", "v w"), ("a p", "wv v"), ("a p a", "wv v")] {
            lists.push(List { label, part: true, attrs: &[], itself: false, ids, want: want.into() });
        }
    }
    let mut wrong = vec![];
    for list in &lists {
        let (before, after, told) = unsafe { list.names() };
        let later = list.want.replace('w', "x");
        if (before.as_str(), after.as_str(), told) != (list.want.as_str(), later.as_str(), usize::from(later != list.want)) {
            let List { label, part, attrs, itself, ids, want } = list;
            let page = format!("{label:?}, part {part}, {attrs:?}, itself {itself}, \"{ids}\"");
            wrong.push(format!("{page}: {before:?} then {after:?} told {told}, not {want:?}"));
        }
    }
    assert!(wrong.is_empty(), "{} of {} wrong:\n{}", wrong.len(), lists.len(), wrong.join("\n"));
}

/// A label around two fields names the first one only, so the second one gives nothing. This was right before the rule above
/// too: it holds which field the label belongs to.
#[test]
fn a_label_around_two_fields_gives_its_words_for_the_first_one() {
    for (ids, want) in [("a", "w"), ("b", ""), ("a b", "w"), ("b a", "w")] {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let label = child(&mut doc, root, Tag::Text, &[], "");
            doc.set_handlers(label, HANDLER_PRESS);
            child(&mut doc, label, Tag::Text, &[], "w");
            child(&mut doc, label, Tag::TextInput, &[("id", "a")], "");
            child(&mut doc, label, Tag::TextInput, &[("id", "b")], "");
            let named = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", ids)], "");
            doc.commit(320., 480.);
            assert_eq!(bake_core::a11y::compute_applied_a11y(named).label, want, "\"{ids}\"");
        }
    }
}

/// The element that gets the name counts as read: a label around it, or the label itself, gives nothing of it.
#[test]
fn a_label_gives_a_name_without_the_element_that_gets_it() {
    for (inside, ids, want) in [(true, "a", "w"), (true, "b a", "B w"), (false, "b a", "B"), (false, "a b", "B")] {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let label = child(&mut doc, root, Tag::Text, &[("for", "a")], "");
            child(&mut doc, label, Tag::Text, &[], "w");
            child(&mut doc, root, Tag::TextInput, &[("id", "a")], "");
            child(&mut doc, root, Tag::Text, &[("id", "b")], "B");
            let named = if inside { child(&mut doc, label, Tag::Text, &[], "v") } else { label };
            doc.set_attr(named, "role", Some("group"));
            doc.set_attr(named, "aria-labelledby", Some(ids));
            doc.commit(320., 480.);
            let name = bake_core::a11y::compute_applied_a11y(named).label;
            assert_eq!(name, want, "inside {inside}, \"{ids}\"");
        }
    }
}
