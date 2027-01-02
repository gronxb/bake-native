//! A page keeps its labels and the elements with their ids in a table. After each change, and after new words in a
//! label behind it, every field has the name that it has in a new page with the same elements.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::a11y::{compute_applied_a11y, inline_accessibility};
use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT};
use bake_core::tags::{DISPLAY_FLEX, DISPLAY_NONE, Tag};
use bake_host::{HostCall, MockViewId};
use std::collections::BTreeMap;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = ".gone { display: none } .unseen { visibility: hidden } .fixed { width: 200px; height: 20px } .free { align-self: flex-start }";
const COPIED: [&str; 10] = ["id", "class", "for", "htmlFor", "type", "aria-hidden", "role", "aria-labelledby", "aria-invalid", "aria-errormessage"];

unsafe fn child(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)], words: &str) -> *mut Node {
    let node = doc.create_node(tag);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    if !words.is_empty() {
        doc.set_text(node, words);
    }
    if !parent.is_null() {
        doc.insert_node(parent, node, null_mut());
    }
    node
}

/// A label without a `for` around words and a field.
unsafe fn around(doc: &mut MockDoc, parent: *mut Node, id: &str) -> *mut Node {
    let label = child(doc, null_mut(), Tag::Text, &[], "");
    doc.set_handlers(label, HANDLER_PRESS);
    child(doc, label, Tag::Text, &[], "around");
    child(doc, label, Tag::TextInput, &[("id", id)], "");
    if !parent.is_null() {
        doc.insert_node(parent, label, null_mut());
    }
    label
}

unsafe fn all(node: *mut Node, out: &mut Vec<*mut Node>) {
    (&(*node).children).iter().for_each(|&c| {
        out.push(c);
        all(c, out);
    });
}

unsafe fn nodes(doc: &MockDoc) -> Vec<*mut Node> {
    let mut nodes = Vec::new();
    all(doc.root, &mut nodes);
    nodes
}

unsafe fn copy(from: *const Node, doc: &mut MockDoc, parent: *mut Node) {
    for &old in &(*from).children {
        let new = doc.create_node((*old).kind);
        doc.set_handlers(new, (*old).handlers);
        let classes = (*old).classes.join(" ");
        for name in COPIED {
            let value = match name {
                "id" => (*old).id.as_deref(),
                "class" => Some(classes.as_str()).filter(|class| !class.is_empty()),
                _ => (*old).get_attr(name),
            };
            if value.is_some() {
                doc.set_attr(new, name, value);
            }
        }
        if let Some(words) = (*old).text.as_deref() {
            doc.set_text(new, words);
        }
        copy(old, doc, new);
        doc.insert_node(parent, new, null_mut());
    }
}

/// Whether neither `node` nor an element around it has `display: none`.
unsafe fn has_box(mut node: *const Node) -> bool {
    while !node.is_null() && (*node).computed.display != DISPLAY_NONE {
        node = (*node).parent;
    }
    node.is_null()
}

/// The name that the host has of each field, `None` for one without a box.
unsafe fn names(doc: &MockDoc) -> Vec<Option<String>> {
    let fields = nodes(doc).into_iter().filter(|&node| (*node).kind == Tag::TextInput);
    fields
        .map(|field| {
            has_box(field).then(|| (*field).applied.a11y.as_ref().map_or(String::new(), |a11y| a11y.label.clone()))
        })
        .collect()
}

unsafe fn page() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.set_stylesheet("app.css", CSS);
    doc
}

/// Commits, and compares with a new page. Returns the names.
unsafe fn check(doc: &mut MockDoc, what: &str) -> Vec<Option<String>> {
    doc.commit(320.0, 480.0);
    let mut new = page();
    let root = new.root;
    copy(doc.root, &mut new, root);
    new.commit(320.0, 480.0);
    let found = names(doc);
    assert_eq!(found, names(&new), "{what}");
    found
}

/// New words in each label, one commit for each.
unsafe fn speak(doc: &mut MockDoc, words: &str, what: &str) -> Vec<Option<String>> {
    for (at, &node) in nodes(doc).iter().enumerate() {
        if (*node).text.is_some() && doc.is_connected(node) {
            doc.set_text(node, &format!("{words}{at}"));
            check(doc, &format!("{what}, then words in element {at}"));
        }
    }
    names(doc)
}

#[test]
fn each_change_of_a_label_or_a_field_leaves_no_old_name() {
    let changes = [
        "nothing", "the label goes", "the label goes and a new one comes", "the label moves", "the field goes",
        "the field goes and a new one comes", "the field moves", "the field gets another id", "the field loses its id",
        "the label gets another for", "the label loses its for", "the id moves to another element",
        "the id moves to another field", "a second field before it gets the id", "the box hides", "the box is unseen",
        "the box is hidden for a reader", "the box goes", "the boxes are cleared", "a label around the field comes",
        "the field moves into a label", "the field becomes type=hidden",
    ];
    for what in changes {
        for hidden in ["", "gone", "unseen", "fixed"] {
            unsafe {
                let mut doc = page();
                let root = doc.root;
                let first = child(&mut doc, root, Tag::View, &[], "");
                let other = child(&mut doc, first, Tag::TextInput, &[("id", "g")], "");
                let plain = child(&mut doc, first, Tag::View, &[], "");
                let label = child(&mut doc, first, Tag::Text, &[("for", "f"), ("class", hidden)], "Name");
                child(&mut doc, root, Tag::Text, &[("for", "g"), ("class", "fixed")], "Other");
                let last = child(&mut doc, root, Tag::View, &[("class", if hidden == "fixed" { "" } else { hidden })], "");
                let field = child(&mut doc, last, Tag::TextInput, &[("id", "f")], "");
                let wrap = around(&mut doc, root, "w");
                check(&mut doc, what);
                // The table looks up its elements here.
                speak(&mut doc, "first", what);
                match what {
                    "nothing" => {}
                    "the label goes" => doc.remove_node(first, label),
                    "the label goes and a new one comes" => {
                        doc.remove_node(first, label);
                        child(&mut doc, last, Tag::Text, &[("for", "f")], "New");
                    }
                    "the label moves" => doc.insert_node(last, label, null_mut()),
                    "the field goes" => doc.remove_node(last, field),
                    "the field goes and a new one comes" => {
                        doc.remove_node(last, field);
                        doc.commit(320.0, 480.0);
                        child(&mut doc, first, Tag::TextInput, &[("id", "f")], "");
                    }
                    "the field moves" => doc.insert_node(first, field, other),
                    "the field gets another id" => doc.set_attr(field, "id", Some("g")),
                    "the field loses its id" => doc.set_attr(field, "id", None),
                    "the label gets another for" => doc.set_attr(label, "for", Some("g")),
                    "the label loses its for" => doc.set_attr(label, "for", None),
                    "the id moves to another element" => {
                        doc.set_attr(field, "id", None);
                        doc.set_attr(plain, "id", Some("f"));
                    }
                    "the id moves to another field" => {
                        doc.set_attr(field, "id", None);
                        doc.set_attr(other, "id", Some("f"));
                    }
                    "a second field before it gets the id" => doc.set_attr(other, "id", Some("f")),
                    "the box hides" => doc.set_class_list(last, "gone"),
                    "the box is unseen" => doc.set_class_list(last, "unseen"),
                    "the box is hidden for a reader" => doc.set_attr(last, "aria-hidden", Some("true")),
                    "the box goes" => doc.remove_node(root, last),
                    "the boxes are cleared" => doc.clear_children(root),
                    "a label around the field comes" => _ = around(&mut doc, last, "f"),
                    "the field moves into a label" => doc.insert_node(wrap, field, (&(*wrap).children)[0]),
                    "the field becomes type=hidden" => doc.set_attr(field, "type", Some("hidden")),
                    _ => unreachable!("{what}"),
                }
                let what = format!("{what}, class `{hidden}`");
                check(&mut doc, &what);
                speak(&mut doc, "second", &what);
                // The box shows again.
                if doc.is_connected(last) {
                    doc.set_class_list(last, "");
                    doc.set_attr(last, "aria-hidden", None);
                    check(&mut doc, &what);
                    speak(&mut doc, "third", &what);
                }
            }
        }
    }
}

/// An element that is built and never comes into the page leaves the page as it is, but the labels are asked again in the
/// next commit. New words of a text in a box of a fixed size do not wait for that.
/// A page without a `for` reads no attribute of the elements around a text. Its first one counts from then on.
#[test]
fn the_first_for_of_a_page_comes_after_many_new_words() {
    for way in ["for", "htmlFor", "a label comes", "a box with a label comes"] {
        unsafe {
            let mut doc = page();
            let root = doc.root;
            let text = child(&mut doc, root, Tag::Text, &[("class", "fixed")], "Name");
            child(&mut doc, root, Tag::TextInput, &[("id", "f")], "");
            doc.commit(320.0, 480.0);
            for at in 0..200 {
                doc.set_text(text, &format!("word {at}"));
            }
            assert_eq!(names(&doc), [Some(String::new())], "{way}");
            let label = match way {
                "for" | "htmlFor" => {
                    doc.set_attr(text, way, Some("f"));
                    text
                }
                "a label comes" => child(&mut doc, root, Tag::Text, &[("for", "f"), ("class", "fixed")], "word 199"),
                _ => {
                    let around = child(&mut doc, null_mut(), Tag::View, &[], "");
                    let label = child(&mut doc, around, Tag::Text, &[("for", "f"), ("class", "fixed")], "word 199");
                    doc.insert_node(root, around, null_mut());
                    label
                }
            };
            assert_eq!(check(&mut doc, way), [Some("word 199".into())], "{way}");
            // These words go out without a commit.
            doc.set_text(label, "Other");
            assert_eq!(names(&doc), [Some("Other".into())], "{way}");
            assert_eq!(check(&mut doc, way), [Some("Other".into())], "{way}");
        }
    }
}

#[test]
fn an_element_outside_the_page_holds_back_no_name() {
    for outside in [("id", "x"), ("for", "f"), ("type", "hidden")] {
        unsafe {
            let mut doc = page();
            let root = doc.root;
            let text = child(&mut doc, root, Tag::Text, &[("id", "t"), ("class", "fixed")], "Name");
            let label = child(&mut doc, root, Tag::Text, &[("for", "f"), ("class", "fixed")], "Name");
            let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")], "");
            let field = child(&mut doc, root, Tag::TextInput, &[("id", "f")], "");
            doc.commit(320.0, 480.0);
            child(&mut doc, null_mut(), Tag::Text, &[outside], "");
            let name = |node: *mut Node| (*node).applied.a11y.as_ref().unwrap().label.clone();
            doc.set_text(text, "New");
            assert_eq!(name(group), "New", "{outside:?}: at once");
            doc.set_text(label, "Other");
            doc.commit(320.0, 480.0);
            assert_eq!([name(group), name(field)], ["New", "Other"], "{outside:?}");
        }
    }
}

/// What the host hears of the texts and the names, in order, and of boxes that get another frame.
unsafe fn told(doc: &MockDoc, nodes: &[*mut Node]) -> Vec<String> {
    let at = |view: &MockViewId| nodes.iter().position(|&node| MockViewId((*node).view as usize) == *view);
    let calls = doc.host.calls.iter().filter_map(|call| match call {
        HostCall::SetText { view, runs } => {
            let words: String = runs.runs.iter().map(|run| run.text.as_str()).collect();
            Some(format!("text {:?} {words}", at(view)?))
        }
        HostCall::SetA11y { view, a11y } => Some(format!("name {:?} {}", at(view)?, a11y.label)),
        _ => None,
    });
    calls.collect()
}

/// A text in a box of a fixed size goes to the host at once, and its names with it. With another change in the page both
/// wait for the commit. The host hears the same of both.
#[test]
fn new_words_give_the_same_without_a_commit_and_with_one() {
    for what in ["words", "words, then another for", "another for, then words", "words of two", "the field goes", "the field went", "it grows"] {
        for field_first in [false, true] {
            unsafe {
                let [direct, commit] = [false, true].map(|waits| {
                    let mut doc = page();
                    let root = doc.root;
                    let fields = child(&mut doc, root, Tag::View, &[], "");
                    let texts = child(&mut doc, root, Tag::View, &[], "");
                    if !field_first {
                        doc.insert_node(root, fields, null_mut());
                    }
                    let other = child(&mut doc, root, Tag::View, &[], "");
                    let class = if what == "it grows" { "free" } else { "fixed" };
                    let [one, two] = ["f", "g"].map(|id| child(&mut doc, texts, Tag::Text, &[("for", id), ("class", class)], "Name"));
                    let [f, g] = ["f", "g"].map(|id| child(&mut doc, fields, Tag::TextInput, &[("id", id)], ""));
                    doc.commit(320.0, 480.0);
                    doc.host.calls.clear();
                    let width = (*one).applied.frame.unwrap().w;
                    if waits {
                        doc.set_attr(other, "aria-selected", Some("true"));
                    }
                    match what {
                        "words" => doc.set_text(one, "New"),
                        "words, then another for" => {
                            doc.set_text(one, "New");
                            doc.set_attr(one, "for", Some("g"));
                        }
                        "another for, then words" => {
                            doc.set_attr(one, "for", Some("g"));
                            doc.set_text(one, "New");
                        }
                        "words of two" => [one, two].into_iter().for_each(|text| doc.set_text(text, "New")),
                        "the field goes" => {
                            doc.set_text(one, "New");
                            doc.remove_node(fields, f);
                        }
                        "the field went" => {
                            doc.remove_node(fields, f);
                            doc.set_text(one, "New");
                        }
                        "it grows" => doc.set_text(one, "A name that is much longer"),
                        _ => unreachable!("{what}"),
                    }
                    check(&mut doc, what);
                    assert_eq!((*one).applied.frame.unwrap().w > width, what == "it grows", "a text of a free size gets a layout");
                    let told = told(&doc, &[one, two, f, g]);
                    // A field that went keeps no name.
                    let last: BTreeMap<String, String> = told.iter().filter(|_| !what.starts_with("the field")).map(|call| {
                        let end = call[5..].find(' ').unwrap() + 5;
                        (call[..end].to_owned(), call[end..].to_owned())
                    }).collect();
                    (told, names(&doc), last)
                });
                assert_eq!(direct.1, commit.1, "{what}");
                assert_eq!(direct.2, commit.2, "{what}: the last words of each text and the last name of each field");
                let (mut a, mut b) = (direct.0.clone(), commit.0.clone());
                match what {
                    // The first words went out with the name that they gave then. The commit says the rest.
                    "words, then another for" => assert_eq!(a.iter().filter(|call| call.starts_with("text")).count(), 1),
                    "the field goes" => a.retain(|call| !call.starts_with("name")),
                    // A commit goes through the page in its order, so a field that stands first is told first.
                    _ if field_first || what == "words of two" => (a.sort(), b.sort()).0,
                    _ => {}
                }
                if what != "words, then another for" {
                    assert_eq!(a, b, "{what}, the field first: {field_first}");
                }
            }
        }
    }
}

/// A small generator of numbers, so a failure names a page that can be built again.
struct Dice(u64);
impl Dice {
    fn roll(&mut self, sides: usize) -> usize {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 33) as usize % sides
    }
    fn of<'a>(&mut self, from: &[&'a str]) -> &'a str {
        from[self.roll(from.len())]
    }
}

const IDS: [&str; 4] = ["a", "b", "c", ""];

unsafe fn grow(doc: &mut MockDoc, dice: &mut Dice) -> *mut Node {
    match dice.roll(5) {
        0 | 1 => child(doc, null_mut(), Tag::Text, &[("for", dice.of(&IDS)), ("class", dice.of(&["", "fixed"]))], "label"),
        2 | 3 => child(doc, null_mut(), Tag::TextInput, &[("id", dice.of(&IDS))], ""),
        _ => around(doc, null_mut(), dice.of(&IDS)),
    }
}

#[test]
fn after_any_changes_each_field_has_the_name_of_a_new_page() {
    let (mut told, mut renamed) = (0, 0);
    for seed in 0..400 {
        unsafe {
            let (mut dice, mut doc) = (Dice(seed), page());
            let root = doc.root;
            let boxes = [(); 3].map(|()| child(&mut doc, root, Tag::View, &[], ""));
            for _ in 0..8 {
                let part = grow(&mut doc, &mut dice);
                doc.insert_node(boxes[dice.roll(3)], part, null_mut());
            }
            let mut before = check(&mut doc, "the first page");
            let mut waiting: Vec<*mut Node> = Vec::new();
            for step in 0..25 {
                for _ in 0..1 + dice.roll(3) {
                    let now: Vec<_> = nodes(&doc).into_iter().filter(|node| !boxes.contains(node)).collect();
                    let parent = boxes[dice.roll(3)];
                    let Some(&node) = now.get(dice.roll(now.len().max(1))) else {
                        let part = grow(&mut doc, &mut dice);
                        doc.insert_node(parent, part, null_mut());
                        continue;
                    };
                    let in_box = boxes.contains(&(*node).parent);
                    match dice.roll(17) {
                        0..=5 if (*node).text.is_some() => _ = doc.set_text(node, dice.of(&["one", "two", "three words", ""])),
                        6 if (*node).kind == Tag::TextInput => doc.set_attr(node, "id", Some(dice.of(&IDS)).filter(|_| dice.roll(4) > 0)),
                        7 if (*node).kind == Tag::Text && in_box => doc.set_attr(node, "for", Some(dice.of(&IDS)).filter(|_| dice.roll(4) > 0)),
                        8 => doc.remove_node((*node).parent, node),
                        9 => {
                            let part = grow(&mut doc, &mut dice);
                            doc.insert_node(parent, part, null_mut());
                        }
                        10 => doc.insert_node(parent, node, null_mut()),
                        11 => waiting.push(grow(&mut doc, &mut dice)),
                        12 => {
                            if let Some(part) = waiting.pop() {
                                doc.insert_node(parent, part, (&(*parent).children).first().copied().unwrap_or(null_mut()));
                            }
                        }
                        13 => doc.set_class_list(if dice.roll(2) == 0 { parent } else { node }, dice.of(&["", "", "gone", "unseen", "fixed"])),
                        14 => doc.set_attr(parent, "aria-hidden", Some("true").filter(|_| dice.roll(3) == 0)),
                        15 if dice.roll(4) == 0 => doc.clear_children(parent),
                        // JS lets go of a part that never came into the page, and keeps what is in it.
                        16 => waiting.pop().into_iter().for_each(|part| Doc::release_node_async(part)),
                        _ => {}
                    }
                }
                let after = check(&mut doc, &format!("seed {seed}, step {step}"));
                told += after.iter().flatten().filter(|name| !name.is_empty()).count();
                renamed += usize::from(after != before);
                before = after;
            }
        }
    }
    println!("{told} names, {renamed} steps of 10000 changed one");
    assert!(told > 10000 && renamed > 3000, "SETUP: {told} names, {renamed} steps with another one");
}

/// What the host has of each element that takes something from another one: its name and its error, `None` for one without a box.
unsafe fn taken(doc: &MockDoc) -> Vec<Option<(String, String)>> {
    let takers = nodes(doc).into_iter().filter(|&node| (*node).kind == Tag::TextInput || (*node).a11y.labelled_by.is_some());
    takers.map(|node| has_box(node).then(|| (*node).applied.a11y.as_ref().map_or_else(Default::default, |a11y| (a11y.label.clone(), a11y.error.clone())))).collect()
}

/// Two elements can have one id, and the first one in the page counts. One of them hides and shows, and in between it goes,
/// moves, or gets or loses its id. It is hidden itself, or its box is. Nobody keeps a name of one that is not there.
#[test]
fn an_element_that_changes_while_it_is_hidden_leaves_no_old_name() {
    let changes = ["nothing", "it goes", "its box goes", "it gets another id", "it loses its id", "it gets the id", "it moves behind the other", "it moves before the other", "it moves out and back"];
    let hide = |doc: &mut MockDoc, node: *mut Node, class: &str, rest: &str, hidden: bool| unsafe {
        if class == "aria-hidden" {
            doc.set_attr(node, class, hidden.then_some("true"));
        } else {
            doc.set_class_list(node, if hidden { class } else { rest });
        }
    };
    let (mut pages, mut first, mut second) = (0, 0, 0);
    for what in changes {
        for class in ["gone", "unseen", "aria-hidden"] {
            for case in 0..16 {
                let [box_hides, one_commit, alone, fixed] = [1, 2, 4, 8].map(|bit| case & bit != 0);
                let rest = if fixed { "fixed" } else { "" };
                unsafe {
                    let mut doc = page();
                    let root = doc.root;
                    let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")], "");
                    child(&mut doc, root, Tag::TextInput, &[("aria-invalid", "true"), ("aria-errormessage", "t")], "");
                    child(&mut doc, root, Tag::Text, &[("for", "f"), ("class", rest)], "Label");
                    let boxes = [(); 2].map(|()| child(&mut doc, root, Tag::View, &[], ""));
                    // The hidden one is the second in the page when it moves before the other.
                    let at = usize::from(what == "it moves before the other");
                    let has_id = |place: usize| !(place != at && alone || place == at && what == "it gets the id");
                    let pairs = [0, 1].map(|place| {
                        let text = child(&mut doc, boxes[place], Tag::Text, &[("class", rest)], ["First", "Second"][place]);
                        let field = child(&mut doc, boxes[place], Tag::TextInput, &[], "");
                        if has_id(place) {
                            doc.set_attr(text, "id", Some("t"));
                            doc.set_attr(field, "id", Some("f"));
                        }
                        [text, field]
                    });
                    let says = format!("{what}, {class}, the box hides {box_hides}, one commit {one_commit}, alone {alone}, fixed {fixed}");
                    let same = |doc: &mut MockDoc, when: &str| {
                        doc.commit(320.0, 480.0);
                        let mut new = page();
                        let to = new.root;
                        copy(doc.root, &mut new, to);
                        new.commit(320.0, 480.0);
                        assert_eq!(taken(doc), taken(&new), "{says}: {when}");
                    };
                    let speak = |doc: &mut MockDoc, words: &str| {
                        for node in nodes(doc) {
                            if (*node).text.is_some() {
                                doc.set_text(node, &format!("{words} {}", (*node).text.as_deref().unwrap()));
                                same(doc, words);
                            }
                        }
                    };
                    // The table finds the elements of both ids here.
                    same(&mut doc, "at the start");
                    speak(&mut doc, "one");
                    let mut hidden = |doc: &mut MockDoc, hidden: bool| {
                        if box_hides {
                            hide(doc, boxes[at], class, "", hidden);
                        } else {
                            pairs[at].iter().for_each(|&node| hide(doc, node, class, rest, hidden));
                        }
                    };
                    hidden(&mut doc, true);
                    if !one_commit {
                        same(&mut doc, "it hides");
                    }
                    let [other, this] = [boxes[1 - at], boxes[at]];
                    match what {
                        "nothing" => {}
                        "it goes" => pairs[at].iter().for_each(|&node| doc.remove_node(this, node)),
                        "its box goes" => doc.remove_node(root, this),
                        "it gets another id" => pairs[at].iter().for_each(|&node| doc.set_attr(node, "id", Some("u"))),
                        "it loses its id" => pairs[at].iter().for_each(|&node| doc.set_attr(node, "id", None)),
                        "it gets the id" => pairs[at].iter().zip(["t", "f"]).for_each(|(&node, id)| doc.set_attr(node, "id", Some(id))),
                        "it moves behind the other" if box_hides => doc.insert_node(root, this, null_mut()),
                        "it moves behind the other" => pairs[at].iter().for_each(|&node| doc.insert_node(other, node, null_mut())),
                        "it moves before the other" if box_hides => doc.insert_node(root, this, other),
                        "it moves before the other" => pairs[at].iter().for_each(|&node| doc.insert_node(other, node, (&(*other).children)[0])),
                        _ => {
                            pairs[at].iter().for_each(|&node| doc.insert_node(other, node, null_mut()));
                            pairs[at].iter().for_each(|&node| doc.insert_node(this, node, null_mut()));
                        }
                    }
                    same(&mut doc, "it changes");
                    speak(&mut doc, "two");
                    if !matches!(what, "it goes" | "its box goes") {
                        hidden(&mut doc, false);
                        same(&mut doc, "it shows");
                        speak(&mut doc, "three");
                    }
                    let name = &(*group).applied.a11y.as_ref().unwrap().label;
                    pages += 1;
                    first += usize::from(name.contains("First"));
                    second += usize::from(name.contains("Second"));
                }
            }
        }
    }
    assert!(pages == 432 && first > 100 && second > 100, "SETUP: {pages} pages, {first} end with the first name, {second} with the second");
}

/// A text that hears a press is the label of the field in it. The field is all that is in it, so without the field it is no
/// label, and the field must not keep its name.
#[test]
fn a_field_that_leaves_the_label_around_it_loses_its_name() {
    for boxed in [false, true] {
        unsafe {
            let mut doc = page();
            let root = doc.root;
            let label = child(&mut doc, root, Tag::Text, &[], "Name");
            doc.set_handlers(label, HANDLER_PRESS);
            let part = if boxed { child(&mut doc, null_mut(), Tag::View, &[], "") } else { null_mut() };
            let field = child(&mut doc, part, Tag::TextInput, &[], "");
            let moved = if boxed { part } else { field };
            doc.insert_node(label, moved, null_mut());
            for round in 0..2 {
                assert_eq!(check(&mut doc, "in the label"), [Some("Name".into())], "in a box {boxed}, round {round}");
                doc.insert_node(root, moved, null_mut());
                assert_eq!(check(&mut doc, "out of the label"), [Some(String::new())], "in a box {boxed}, round {round}");
                doc.insert_node(label, moved, null_mut());
            }
        }
    }
}

/// What leaves a text that hears a press, in one commit: the children go or move, or the text itself goes. `label` has words
/// and two fields, in a box if `boxed`. `other` is such a text with words only.
const LEAVES: [&str; 8] = [
    "both fields go", "all go", "both move out", "the first moves to another label", "one goes and one moves",
    "both move out and back", "both move out and the label goes", "the label goes",
];

unsafe fn leave(doc: &mut MockDoc, what: &str, [label, other, parent]: [*mut Node; 3], fields: [*mut Node; 2]) {
    let root = doc.root;
    let to = |doc: &mut MockDoc, new: *mut Node| fields.iter().for_each(|&field| doc.insert_node(new, field, null_mut()));
    match what {
        "both fields go" => fields.iter().for_each(|&field| doc.remove_node(parent, field)),
        "all go" => doc.clear_children(label),
        "both move out" => to(doc, root),
        "the first moves to another label" => doc.insert_node(other, fields[0], null_mut()),
        "one goes and one moves" => {
            doc.remove_node(parent, fields[0]);
            doc.insert_node(other, fields[1], null_mut());
        }
        "both move out and back" => {
            to(doc, root);
            to(doc, parent);
        }
        "both move out and the label goes" => {
            to(doc, root);
            doc.remove_node(root, label);
        }
        _ => doc.remove_node(root, label),
    }
}

unsafe fn two_labels(words: bool, boxed: bool) -> (Box<MockDoc>, [*mut Node; 3], [*mut Node; 2]) {
    let mut doc = page();
    let root = doc.root;
    let [label, other] = ["Name", "Other"].map(|name| {
        let label = child(&mut doc, root, Tag::Text, &[], if words { "" } else { name });
        doc.set_handlers(label, HANDLER_PRESS);
        if words {
            child(&mut doc, label, Tag::Text, &[], name);
        }
        label
    });
    let parent = if boxed { child(&mut doc, label, Tag::View, &[], "") } else { label };
    let fields = [(); 2].map(|()| child(&mut doc, parent, Tag::TextInput, &[], ""));
    (doc, [label, other, parent], fields)
}

/// The text is asked while it still has its children. Without them it is no label, and nobody would hear of the change.
#[test]
fn what_leaves_a_label_together_leaves_no_old_name() {
    for what in LEAVES {
        for (words, boxed) in [(false, false), (false, true), (true, false), (true, true)] {
            unsafe {
                let (mut doc, labels, fields) = two_labels(words, boxed);
                check(&mut doc, what);
                leave(&mut doc, what, labels, fields);
                check(&mut doc, &format!("{what}, words in a child {words}, in a box {boxed}"));
                for node in nodes(&doc) {
                    let (has, now) = ((*node).applied.a11y.as_ref(), compute_applied_a11y(node));
                    let read_alone = (*node).view_attached && has.is_some();
                    assert!(!read_alone || has == Some(&now), "{what}, {words}, {boxed}: has {has:?}, a new look gives {now:?}");
                }
            }
        }
    }
}

/// The accessibility data of the parts of a text goes to the view of the outer text. A text that goes into another one keeps
/// its old lines, and its view is not on the page. When it is a box of its own again, the hosts read its data after the same
/// commit, and it is that of its words now.
#[test]
fn a_text_that_leaves_another_text_tells_its_new_parts() {
    for back in ["it moves out", "the text around it is a flex container"] {
        unsafe {
            let mut doc = page();
            let root = doc.root;
            let inner = child(&mut doc, root, Tag::Text, &[], "");
            let part = child(&mut doc, inner, Tag::Text, &[("data-testid", "part")], "Old");
            let outer = child(&mut doc, root, Tag::Text, &[], "");
            child(&mut doc, outer, Tag::Text, &[], "Around");
            doc.commit(320.0, 480.0);
            let parts = |node: *mut Node| inline_accessibility(node, null_mut());
            assert!(parts(inner).contains("Old") && parts(outer).is_empty(), "{back}: {}", parts(inner));
            doc.insert_node(outer, inner, null_mut());
            doc.commit(320.0, 480.0);
            doc.set_text(part, "New");
            doc.commit(320.0, 480.0);
            assert!(!(*inner).view_attached && parts(outer).contains("New"), "{back}: {}", parts(outer));
            match back {
                "it moves out" => doc.insert_node(root, inner, null_mut()),
                _ => doc.set_style(outer, StyleKey::Display, f64::from(DISPLAY_FLEX), UNIT_POINT),
            }
            doc.commit(320.0, 480.0);
            assert!((*inner).view_attached && parts(inner).contains("New") && !parts(inner).contains("Old"), "{back}: {}", parts(inner));
            assert!(parts(outer).is_empty(), "{back}: {}", parts(outer));
        }
    }
}

/// JS builds a label around a text, and lets go of it before it comes into the page. The text stays. Nobody asks the freed
/// label after that: not the next commit, and not new words that need no commit. A debug build finds it in the lists, and
/// AddressSanitizer finds the read.
unsafe fn free_a_label_outside_the_page(words_only: bool) {
    for way in ["for", "around", "a reference", "a box with a label"] {
        for inner_is_label in [false, true] {
            let mut doc = page();
            let root = doc.root;
            let text = child(&mut doc, root, Tag::Text, &[("for", "f"), ("class", "fixed"), ("id", "t")], "Name");
            child(&mut doc, root, Tag::TextInput, &[("id", "f")], "");
            let part = match way {
                "for" => child(&mut doc, null_mut(), Tag::Text, &[("for", "f"), ("id", "t")], ""),
                "around" => around(&mut doc, null_mut(), "f"),
                "a reference" => child(&mut doc, null_mut(), Tag::View, &[("aria-labelledby", "t"), ("id", "t")], ""),
                _ => child(&mut doc, null_mut(), Tag::View, &[], ""),
            };
            let attrs: &[(&str, &str)] = if inner_is_label { &[("for", "f"), ("aria-labelledby", "t")] } else { &[] };
            let inner = child(&mut doc, part, Tag::Text, attrs, "Inner");
            let what = format!("{way}, a label in it {inner_is_label}, only new words {words_only}");
            // The changes up to here ask every label. What follows asks only those in the list.
            check(&mut doc, &what);
            Doc::release_node_async(part);
            doc.drain_release_queue();
            if words_only {
                doc.set_text(text, "Other");
                let told = names(&doc) == [Some("Other".into())];
                assert!(told || (*root).dirty != 0, "{what}: an old name, and no commit is on its way");
            } else {
                doc.set_attr(root, "aria-selected", Some("true"));
            }
            check(&mut doc, &what);
            Doc::release_node_async(inner);
            check(&mut doc, &what);
        }
    }
}

#[test]
fn a_label_that_is_freed_outside_the_page_is_not_asked_by_the_next_commit() {
    unsafe { free_a_label_outside_the_page(false) }
}

#[test]
fn a_label_that_is_freed_outside_the_page_is_not_asked_by_new_words() {
    unsafe { free_a_label_outside_the_page(true) }
}

/// Takes `part` out of the page, and JS lets go of all in it.
unsafe fn let_go(doc: &mut MockDoc, part: *mut Node) {
    let mut handles = vec![part];
    all(part, &mut handles);
    doc.remove_node((*part).parent, part);
    handles.into_iter().for_each(|node| Doc::release_node_async(node));
    doc.drain_release_queue();
}

/// Many elements come and go, and none of them names another one or is named.
unsafe fn many_come_and_go(doc: &mut MockDoc) {
    for at in 0..60 {
        let root = doc.root;
        let row = child(doc, root, Tag::View, &[], "");
        child(doc, row, Tag::Text, &[("id", "t")], "Row");
        child(doc, row, Tag::TextInput, &[("id", "f")], "");
        if at % 3 == 0 {
            doc.commit(320.0, 480.0);
        }
        let_go(doc, row);
    }
}

/// While nobody names another element, one that is freed is looked for nowhere. That ends with the first name, and begins
/// again after the last one.
#[test]
fn a_name_is_followed_after_many_elements_were_freed_without_one() {
    for way in ["for", "aria-labelledby", "a label around", "a label that loses its for"] {
        for class in ["", "fixed"] {
            unsafe {
                let mut doc = page();
                let root = doc.root;
                for round in 0..3 {
                    let what = format!("{way}, class {class:?}, round {round}");
                    many_come_and_go(&mut doc);
                    let part = child(&mut doc, root, Tag::View, &[], "");
                    let words = match way {
                        "a label around" => {
                            let label = around(&mut doc, part, "f");
                            (&(*label).children)[0]
                        }
                        "aria-labelledby" => {
                            child(&mut doc, part, Tag::TextInput, &[("aria-labelledby", "t")], "");
                            child(&mut doc, part, Tag::Text, &[("id", "t"), ("class", class)], "First")
                        }
                        _ => {
                            child(&mut doc, part, Tag::TextInput, &[("id", "f")], "");
                            child(&mut doc, part, Tag::Text, &[("for", "f"), ("class", class)], "First")
                        }
                    };
                    check(&mut doc, &what);
                    doc.set_text(words, "Other");
                    assert_eq!(check(&mut doc, &what), [Some("Other".into())], "{what}");
                    // The next commit would ask for the name again. All of it goes before that.
                    doc.set_text(words, "Last");
                    if way == "a label that loses its for" {
                        doc.set_handlers(words, HANDLER_PRESS);
                        doc.set_attr((&(*part).children)[0], "id", None);
                        doc.set_attr(words, "for", None);
                    }
                    let_go(&mut doc, part);
                    assert!(check(&mut doc, &what).is_empty(), "{what}");
                }
            }
        }
    }
}
