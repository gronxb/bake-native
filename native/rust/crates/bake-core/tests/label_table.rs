//! A page keeps its labels and the elements with their ids in a table. After each change, and after new words in a
//! label behind it, every field has the name that it has in a new page with the same elements.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS;
use bake_core::tags::{DISPLAY_NONE, Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = ".gone { display: none } .unseen { visibility: hidden } .fixed { width: 200px; height: 20px }";
const COPIED: [&str; 5] = ["id", "class", "for", "type", "aria-hidden"];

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

/// The name that the host has of each field, `None` for one without a box.
unsafe fn names(doc: &MockDoc) -> Vec<Option<String>> {
    let fields = nodes(doc).into_iter().filter(|&node| (*node).kind == Tag::TextInput);
    fields
        .map(|field| {
            let mut up = field;
            while !up.is_null() && (*up).computed.display != DISPLAY_NONE {
                up = (*up).parent;
            }
            (up.is_null()).then(|| (*field).applied.a11y.as_ref().map_or(String::new(), |a11y| a11y.label.clone()))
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
                    match dice.roll(16) {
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
