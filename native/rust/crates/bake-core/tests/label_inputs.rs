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
    .star::after { content: "*" } .flex { display: flex } .empty::after { content: "" } .line::after { content: ""; display: block }
    .above::before { content: ""; display: block } .box::after { content: ""; display: inline-block }
    .row::after { display: flex }"#;

/// What changes, and then the name of the field `f`, of the field `g`, and of the group.
#[rustfmt::skip]
const CHANGES: [(&str, &str, &str, &str); 35] = [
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
    ("upper case and display: none", "Second", "", "Name"),
    ("upper case and display: none around", "Second", "", "Name"),
    ("upper case and visibility: hidden", "Second", "", "NAME"),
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
            "upper case and display: none" => doc.set_class_list(label, "up gone"),
            "upper case and display: none around" => {
                doc.set_class_list(label, "up");
                doc.set_class_list(first, "gone");
            }
            "upper case and visibility: hidden" => doc.set_class_list(label, "up unseen"),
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
                // The change comes first, after other texts, and some commits after the label got its `for`.
                for history in ["none", "texts", "for"] {
                    let mut page = Page::new(what, in_child);
                    page.commit();
                    let steps: &[(&str, &str)] = match history {
                        "texts" => &[("", "Before"), ("", "Name")],
                        "for" => &[("for", "g"), ("for", "f"), ("data-x", "1")],
                        _ => &[],
                    };
                    for (attr, value) in steps {
                        if attr.is_empty() { _ = page.doc.set_text(page.text, value) } else { page.doc.set_attr(page.label, attr, Some(value)) }
                        page.commit();
                    }
                    let before = page.names();
                    page.doc.host.calls.clear();
                    page.change(what);
                    page.commit();
                    let calls = [0, 1, 2].map(|at| usize::from(before[at] != want[at]));
                    if (page.names(), page.told()) != (want.clone(), calls) {
                        wrong.push(format!("{case}, after {history}: {:?} in {:?} calls, want {want:?} in {calls:?}", page.names(), page.told()));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A text in a box of a fixed size goes to the host without a commit, and the next one only sends the names of who it
/// names. One that is in a label needs a full commit: the label itself can have a name from it.
#[test]
fn only_a_text_in_a_label_asks_for_a_full_commit_from_a_fixed_box() {
    for (what, on_text, around, commits) in [
        ("no label", &[][..], &[][..], false),
        ("the text that a group is named by", &[("id", "l")], &[], false),
        ("a label", &[("for", "f")], &[], false),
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
            doc.commit(320.0, 480.0);
            assert_eq!(name(group), if what.contains("group") { "Other" } else { "" }, "{what}");
            assert_eq!(name(field), if what.contains("a label") { "Other" } else { "" }, "{what}");
        }
    }
}

/// Each commit asks the labels for its own changes only. So a text that changes alone, some commits after other changes
/// of the label or around it, is no less seen.
#[test]
fn a_label_that_changes_alone_after_other_commits_names_its_field() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_stylesheet("app.css", ".s::after { content: '*' } .on .s::after { content: '!' } .around:focus-within .s::after { content: '-' }
            .left .seat { display: none }");
        let root = doc.root;
        let around = child(&mut doc, root, Tag::View, &[("class", "around")], "");
        let seat = child(&mut doc, around, Tag::View, &[("class", "seat")], "");
        let first = child(&mut doc, around, Tag::Text, &[("for", "f0"), ("class", "s")], "two words");
        let second = child(&mut doc, around, Tag::Text, &[("for", "f0")], "x");
        let fields = ["f0", "f1"].map(|id| child(&mut doc, root, Tag::TextInput, &[("id", id)], ""));
        let check = |doc: &mut MockDoc, want: [&str; 2], what: &str| {
            doc.commit(320.0, 480.0);
            let names = fields.map(|field| {
                let view = &doc.host.views[&MockViewId((*field).view as usize)];
                view.a11y.as_ref().map(|a11y| a11y.label.clone()).unwrap_or_default()
            });
            assert_eq!(names, want, "{what}");
        };
        check(&mut doc, ["two words* x", ""], "SETUP");
        // The focus goes with its element, so that step changes the words late in the commit.
        for (class, focus, sign) in [("around on", false, "!"), ("around", true, "-"), ("around left", false, "*"), ("around", false, "*")] {
            doc.set_class_list(around, class);
            if focus { doc.focus_node(seat, false); }
            check(&mut doc, [&format!("two words{sign} x"), ""], class);
        }
        doc.set_text(second, "word");
        check(&mut doc, ["two words* word", ""], "the text of the second label");
        doc.set_attr(first, "for", Some("f1"));
        check(&mut doc, ["word", "two words*"], "another `for`");
        doc.set_attr(around, "data-x", Some("1"));
        doc.focus_node(seat, false);
        check(&mut doc, ["word", "two words-"], "the focus");
        doc.set_text(first, "longer label text");
        check(&mut doc, ["word", "longer label text-"], "the text after another `for`");
        doc.set_attr(second, "aria-label", Some("own"));
        check(&mut doc, ["own", "longer label text-"], "`aria-label`");
        doc.set_attr(second, "aria-hidden", Some("true"));
        check(&mut doc, ["", "longer label text-"], "`aria-hidden`");
    }
}

/// `text-transform` changes the letters of a text that has a box. One with `display: none` keeps its own in a name, and
/// its host gets a new name only when the letters change. The names are those of Chromium 159.
#[test]
fn a_hidden_text_gives_a_name_its_own_words() {
    // The classes of the box around, of the text and of its part, and the name of the group.
    let steps = [
        ("", "up", "", "NAME PART"),
        ("", "up", "gone", "NAME"),
        ("", "up gone", "", "Name part"),
        ("", "gone", "", "Name part"),
        ("gone", "up", "", "Name part"),
        ("", "up unseen", "", "NAME PART"),
        ("", "up unseen", "gone", "NAME part"),
        ("unseen", "up gone", "", "Name part"),
        // Words of a pseudo-element are in the name only while the element that gives the name shows.
        ("", "star", "star", "Name part**"),
        ("", "star gone", "star", "Name part"),
        ("", "star", "", "Name part*"),
        ("", "star unseen", "star", "Name part"),
        ("gone", "star", "star", "Name part"),
        ("unseen", "star", "star", "Name part"),
        ("", "star", "star unseen", "Name*"),
        ("", "", "", "Name part"),
    ];
    unsafe {
        let mut page = Page::new("a part hides", true);
        _ = page.doc.set_text(page.part, " part");
        page.commit();
        let mut before = page.names()[2].clone();
        for (around, label, part, want) in steps {
            page.doc.host.calls.clear();
            page.doc.set_class_list(page.boxes[0], around);
            page.doc.set_class_list(page.label, label);
            page.doc.set_class_list(page.part, part);
            page.commit();
            assert_eq!((page.names()[2].as_str(), page.told()[2]), (want, usize::from(before != want)), "{around:?} {label:?} {part:?}");
            before = want.to_owned();
        }
    }
}

/// The same for `aria-hidden`, and a pseudo-element without words: it puts a space into the name only as a block,
/// after the element that it is in. The names are those of Chromium 159.
#[test]
fn a_pseudo_element_counts_in_a_name_only_with_words_that_show() {
    let steps = [
        ("star", false, "Namepart*end"),
        ("star", true, "Namepartend"),
        ("empty", false, "Namepartend"),
        ("line", false, "Namepart end"),
        ("line", true, "Namepart end"),
        ("box", false, "Namepartend"),
        ("above", false, "Namepart end"),
        ("star row", false, "Namepart * end"),
        ("star row", true, "Namepart end"),
        ("", false, "Namepartend"),
    ];
    unsafe {
        let mut page = Page::new("the text of a part", true);
        child(&mut page.doc, page.label, Tag::Text, &[], "end");
        page.commit();
        let mut before = page.names()[2].clone();
        // Texts without a box share no line.
        for (class, want) in [("gone", "Name part end"), ("unseen", "Namepartend"), ("", "Namepartend")] {
            page.doc.set_class_list(page.label, class);
            page.commit();
            assert_eq!(page.names()[2], want, "`{class}`");
        }
        // A label inside an `aria-hidden` element still names its field, without the words of a pseudo-element.
        page.doc.set_class_list(page.part, "star");
        for (hidden, want) in [(None, "Namepart*end Second"), (Some("true"), "Namepartend Second"), (None, "Namepart*end Second")] {
            page.doc.set_attr(page.boxes[0], "aria-hidden", hidden);
            page.commit();
            assert_eq!(page.names()[0], want, "`aria-hidden` around {hidden:?}");
        }
        page.doc.set_class_list(page.part, "");
        page.commit();
        for (part, hidden, want) in steps {
            page.doc.host.calls.clear();
            page.doc.set_class_list(page.part, part);
            page.doc.set_attr(page.label, "aria-hidden", hidden.then_some("true"));
            page.commit();
            assert_eq!((page.names()[2].as_str(), page.told()[2]), (want, usize::from(before != want)), "`{part}`, `aria-hidden` {hidden}");
            before = want.to_owned();
        }
    }
}

/// The label names another field, and its own words change two commits later.
#[test]
fn words_that_change_some_commits_after_the_for_go_to_the_new_field() {
    for named in [false, true] {
        for in_child in [false, true] {
            unsafe {
                let mut page = Page::new("nothing", in_child);
                if named {
                    page.doc.set_attr(page.label, "aria-label", Some("Own"));
                }
                page.commit();
                page.doc.set_attr(page.label, "for", Some("g"));
                page.commit();
                page.doc.set_attr(page.boxes[1], "data-x", Some("1"));
                page.commit();
                let first = if named { "Own" } else { "Name" };
                assert_eq!(page.names(), ["Second", first, first], "SETUP");
                page.doc.host.calls.clear();
                if named { page.doc.set_attr(page.label, "aria-label", Some("Other")) } else { _ = page.doc.set_text(page.text, "Other") }
                page.commit();
                assert_eq!((page.names(), page.told()), (["Second", "Other", "Other"].map(String::from), [0, 1, 1]), "`aria-label` {named}, text in a child {in_child}");
            }
        }
    }
}

/// The words of two labels and of a label around its field, the `for` of the two, and the ids of two fields.
#[derive(Clone, Copy)]
struct Labels {
    words: [&'static str; 3],
    fors: [&'static str; 2],
    ids: [&'static str; 2],
}

/// The page of `labels`, and the fields: two with an id, the one in its label, and one with `aria-labelledby` for the first label.
unsafe fn labelled(labels: Labels, in_child: bool) -> (Box<MockDoc>, [*mut Node; 3], [*mut Node; 2], [*mut Node; 4]) {
    let mut doc = mock_doc();
    let root = doc.root;
    let mut texts = [root; 3];
    let [first, second] = [0, 1].map(|at| {
        let words = labels.words[at];
        let attrs = [("for", labels.fors[at]), ("id", ["first", "second"][at])];
        let label = child(&mut doc, root, Tag::Text, &attrs, if in_child { "" } else { words });
        texts[at] = if in_child { child(&mut doc, label, Tag::Text, &[("data-bake-text", "1")], words) } else { label };
        label
    });
    let around = child(&mut doc, root, Tag::Text, &[], "");
    doc.set_handlers(around, HANDLER_PRESS);
    texts[2] = child(&mut doc, around, Tag::Text, &[], labels.words[2]);
    let inside = child(&mut doc, around, Tag::TextInput, &[], "");
    let [f, g] = labels.ids.map(|id| child(&mut doc, root, Tag::TextInput, &[("id", id)], ""));
    let named = child(&mut doc, root, Tag::TextInput, &[("aria-labelledby", "first")], "");
    doc.commit(320.0, 480.0);
    (doc, texts, [first, second], [f, g, inside, named])
}

/// Each way in which a label names a field. Every step is one commit, and its names are also those of a new page. The host
/// gets one call for each name that changed, and none for the other fields.
#[test]
fn each_way_to_label_a_field_follows_the_words_of_the_label() {
    let start = Labels { words: ["One", "Two", "In"], fors: ["f", "g"], ids: ["f", "g"] };
    let steps = [
        ("the label around its field", Labels { words: ["One", "Two", "Other"], ..start }, ["One", "Two", "Other", "One"]),
        ("a label with `for` and `aria-labelledby`", Labels { words: ["New", "Two", "Other"], ..start }, ["New", "Two", "Other", "New"]),
        ("only the second label", Labels { words: ["New", "2", "Other"], ..start }, ["New", "2", "Other", "New"]),
        ("two labels for one field", Labels { words: ["New", "2", "Other"], fors: ["f", "f"], ..start }, ["New 2", "", "Other", "New"]),
        ("the second of two", Labels { words: ["New", "Last", "Other"], fors: ["f", "f"], ..start }, ["New Last", "", "Other", "New"]),
        ("both of them", Labels { words: ["A", "B", "Other"], fors: ["f", "f"], ..start }, ["A B", "", "Other", "A"]),
        ("the words and the `for`", Labels { words: ["C", "B", "Other"], fors: ["g", "f"], ..start }, ["B", "C", "Other", "C"]),
        ("the words and the ids", Labels { words: ["C", "D", "Other"], fors: ["g", "f"], ids: ["h", "f"] }, ["", "D", "Other", "C"]),
        ("the words and one id", Labels { words: ["E", "D", "Other"], fors: ["g", "f"], ids: ["g", "f"] }, ["E", "D", "Other", "E"]),
        ("all of it", Labels { words: ["X", "Y", "Z"], ..start }, ["X", "Y", "Z", "X"]),
    ];
    let names = |fields: [*mut Node; 4]| unsafe { fields.map(|field| (*field).applied.a11y.as_ref().unwrap().label.clone()) };
    for (in_child, words_first) in [(false, false), (false, true), (true, false), (true, true)] {
        unsafe {
            let (mut doc, texts, labels, fields) = labelled(start, in_child);
            let mut had = (start, names(fields));
            assert_eq!(had.1, ["One", "Two", "In", "One"], "SETUP");
            for (what, to, want) in steps {
                let case = format!("{what}, text in a child {in_child}, the words first {words_first}");
                doc.host.calls.clear();
                for words in [words_first, !words_first] {
                    if words {
                        (0..3).filter(|&at| to.words[at] != had.0.words[at]).for_each(|at| _ = doc.set_text(texts[at], to.words[at]));
                    } else {
                        (0..2).filter(|&at| to.fors[at] != had.0.fors[at]).for_each(|at| doc.set_attr(labels[at], "for", Some(to.fors[at])));
                        (0..2).filter(|&at| to.ids[at] != had.0.ids[at]).for_each(|at| doc.set_attr(fields[at], "id", Some(to.ids[at])));
                    }
                }
                doc.commit(320.0, 480.0);
                let new_page = labelled(to, in_child);
                assert_eq!((names(fields), names(new_page.3)), (want.map(String::from), want.map(String::from)), "{case}");
                let calls = fields.map(|field| {
                    let of = MockViewId((*field).view as usize);
                    doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetA11y { view, .. } if *view == of)).count()
                });
                assert_eq!(calls, [0, 1, 2, 3].map(|at| usize::from(had.1[at] != want[at])), "{case}");
                had = (to, want.map(String::from));
            }
        }
    }
}

/// New words in boxes of a fixed size: one call for each text and one for each name that changed, and nothing else.
#[test]
fn new_words_in_fixed_boxes_take_one_call_for_each_text_and_each_name() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_stylesheet("app.css", ".fixed { width: 200px; height: 20px }");
        let root = doc.root;
        let mut texts = Vec::new();
        for at in 0..12 {
            let text = child(&mut doc, root, Tag::Text, &[], "Name");
            doc.set_class_list(text, "fixed");
            // The last but one is a label without a field, and the last one is no label.
            if at < 11 {
                doc.set_attr(text, "for", Some(&format!("f{at}")));
            }
            if at < 10 {
                child(&mut doc, root, Tag::TextInput, &[("id", &format!("f{at}"))], "");
            }
            texts.push(text);
        }
        doc.commit(320.0, 480.0);
        for (what, changed, words, want) in [
            ("one label", 0..1, "One", [1, 1, 0]),
            ("ten labels", 0..10, "Two", [10, 10, 0]),
            ("no label", 11..12, "Two", [1, 0, 0]),
            ("the same words", 0..10, "Two", [0, 0, 0]),
            ("a label without a field", 10..11, "Two", [1, 0, 0]),
        ] {
            doc.host.calls.clear();
            texts[changed].iter().for_each(|&text| _ = doc.set_text(text, words));
            doc.commit(320.0, 480.0);
            let mut calls = [0; 3];
            for call in &doc.host.calls {
                match call {
                    HostCall::SetText { .. } => calls[0] += 1,
                    HostCall::SetA11y { .. } => calls[1] += 1,
                    HostCall::OnCommitEnd => calls[2] += 1,
                    HostCall::MeasureText { .. } => {}
                    other => panic!("{what}: {other:?}"),
                }
            }
            assert_eq!(calls, want, "{what}");
        }
    }
}

/// A label goes or comes in the commit in which another label gets new words.
#[test]
fn a_label_that_goes_or_comes_with_new_words_of_another_one() {
    for in_child in [false, true] {
        for words_first in [false, true] {
            unsafe {
                let mut page = Page::new("nothing", in_child);
                page.commit();
                let second = (&(*page.boxes[1]).children)[0];
                let mut new = second;
                // The names after the second label goes, after a new one comes, after that one goes, and after one more comes.
                for (words, want) in [("One", "One"), ("Two", "Two New"), ("Three", "Three"), ("Four", "Four Later")] {
                    page.doc.host.calls.clear();
                    if words_first {
                        _ = page.doc.set_text(page.text, words);
                    }
                    match words {
                        "One" => page.doc.remove_node(page.boxes[1], second),
                        "Two" => new = child(&mut page.doc, page.boxes[1], Tag::Text, &[("for", "f")], "New"),
                        "Three" => page.doc.remove_node(page.boxes[1], new),
                        _ => _ = child(&mut page.doc, page.boxes[1], Tag::Text, &[("for", "f")], "Later"),
                    }
                    if !words_first {
                        _ = page.doc.set_text(page.text, words);
                    }
                    page.commit();
                    assert_eq!((page.names(), page.told()), ([want, "", words].map(String::from), [1, 0, 1]), "{words}, text in a child {in_child}, first {words_first}");
                }
            }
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
