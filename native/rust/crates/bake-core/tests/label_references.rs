//! A name from `aria-labelledby` and an error from `aria-errormessage` follow the element they come from.
//! The expected names are those of Chromium 159 (`Accessibility.getPartialAXTree`) for the same page.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::a11y::{AxNodeSnapshot, compute_applied_a11y};
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::node::Node;
use bake_core::tags::{DISPLAY_NONE, Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = r#".gone { display: none } .unseen { visibility: hidden } .seen { visibility: visible }
    .up { text-transform: uppercase } .star::before { content: "*" } .fixed { width: 200px; height: 20px }"#;

unsafe fn child(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let node = doc.create_node(tag);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    if !parent.is_null() {
        doc.insert_node(parent, node, null_mut());
    }
    node
}

unsafe fn kid(node: *const Node, at: usize) -> *mut Node {
    (&(*node).children)[at]
}

/// The name and the error that the host has of `node`.
unsafe fn sent(doc: &MockDoc, node: *const Node) -> (String, String) {
    let label = doc.host.views[&MockViewId((*node).view as usize)].a11y.as_ref().map(|a11y| a11y.label.clone());
    (label.unwrap_or_default(), (*node).applied.a11y.as_ref().unwrap().error.clone())
}

fn names_sent(doc: &MockDoc) -> usize {
    doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetA11y { .. })).count()
}

unsafe fn commit(doc: &mut MockDoc) -> usize {
    doc.host.calls.clear();
    doc.commit(320.0, 480.0);
    names_sent(doc)
}

/// The group is named by the element `t`, and the field has its error from it. `t` has the text itself or in a child.
unsafe fn page(doc: &mut MockDoc, in_child: bool, class: &str, id: &str, with_target: bool) {
    let root = doc.root;
    child(doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]);
    child(doc, root, Tag::TextInput, &[("aria-label", "box"), ("aria-invalid", "true"), ("aria-errormessage", "t")]);
    let around = child(doc, root, Tag::View, &[]);
    if with_target {
        let target = target(doc, in_child, class, id);
        doc.insert_node(around, target, null_mut());
    }
}

unsafe fn target(doc: &mut MockDoc, in_child: bool, class: &str, id: &str) -> *mut Node {
    let target = child(doc, null_mut(), Tag::Text, &[("class", class), ("id", id)]);
    let text = if in_child { child(doc, target, Tag::Text, &[("data-bake-text", "1")]) } else { target };
    doc.set_text(text, "old");
    target
}

/// What changes, the name, the error, and whether the page starts without the target or with another id.
const CHANGES: [(&str, &str, &str, &str); 12] = [
    ("a new text", "new", "new", ""),
    ("another case", "OLD", "OLD", ""),
    ("a ::before comes", "*old", "*old", ""),
    ("a name of its own", "own", "own", ""),
    ("it hides", "old", "", ""),
    ("it is hidden for a reader", "old", "", ""),
    ("it goes", "", "", ""),
    ("all go", "", "", ""),
    ("what is around it goes", "", "", ""),
    ("its id goes", "", "", ""),
    ("its id comes", "old", "old", "other id"),
    ("it comes", "old", "old", "no target"),
];

unsafe fn change(doc: &mut MockDoc, what: &str, target: *mut Node, around: *mut Node) {
    match what {
        "a new text" => _ = doc.set_text((&(*target).children).first().copied().unwrap_or(target), "new"),
        "another case" => doc.set_class_list(target, "up"),
        "a ::before comes" => doc.set_class_list(target, "star"),
        "a name of its own" => doc.set_attr(target, "aria-label", Some("own")),
        "it hides" => doc.set_class_list(target, "gone"),
        "it is hidden for a reader" => doc.set_attr(target, "aria-hidden", Some("true")),
        "it goes" => doc.remove_node(around, target),
        "all go" => doc.clear_children(around),
        "what is around it goes" => doc.remove_node((*around).parent, around),
        "its id goes" => doc.set_attr(target, "id", Some("other")),
        "its id comes" => doc.set_attr(target, "id", Some("t")),
        _ => unreachable!("{what}"),
    }
}

#[test]
fn a_name_from_another_element_follows_each_change_of_it() {
    for (what, name, error, start) in CHANGES {
        for (in_child, class, restored) in [(false, "", false), (true, "", false), (false, "fixed", false), (true, "fixed", true), (false, "", true)] {
            unsafe {
                let case = format!("{what}, text in a child {in_child}, class `{class}`, restored {restored}");
                let id = if start == "other id" { "other" } else { "t" };
                let mut doc = mock_doc();
                if restored {
                    let mut source = mock_doc();
                    page(&mut source, in_child, class, id, start != "no target");
                    load_baked(&mut doc, &encode_baked_from_doc(&source, CSS, 0, 0, 320.0, 480.0), None).unwrap();
                } else {
                    doc.set_stylesheet("app.css", CSS);
                    page(&mut doc, in_child, class, id, start != "no target");
                }
                commit(&mut doc);
                let [group, field, around] = [0, 1, 2].map(|at| kid(doc.root, at));
                let first = if start.is_empty() { "old" } else { "" };
                assert_eq!(sent(&doc, group).0, first, "SETUP: {case}");
                assert_eq!(sent(&doc, field), ("box".into(), first.into()), "SETUP: {case}");
                if start == "no target" {
                    // It is built and has gone through a commit before it comes into the page.
                    let (outer, inner) = (child(&mut doc, null_mut(), Tag::View, &[]), target(&mut doc, in_child, class, id));
                    doc.insert_node(outer, inner, null_mut());
                    commit(&mut doc);
                    doc.insert_node(around, outer, null_mut());
                } else {
                    change(&mut doc, what, kid(around, 0), around);
                }
                commit(&mut doc);
                assert_eq!(sent(&doc, group).0, name, "{case}");
                assert_eq!(sent(&doc, field), ("box".into(), error.into()), "{case}");
                assert_eq!(commit(&mut doc), 0, "{case}: nothing more to send");
            }
        }
    }
}

#[test]
fn a_reference_that_goes_or_points_elsewhere_is_asked_for_its_new_element_only() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let [a, b] = ["a", "b"].map(|id| child(&mut doc, root, Tag::Text, &[("id", id)]));
        let [one, two] = ["a", "a b"].map(|by| child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", by)]));
        let names = |doc: &mut MockDoc, text: *mut Node, to: &str| {
            doc.set_text(text, to);
            let calls = commit(doc);
            (sent(doc, one).0, sent(doc, two).0, calls)
        };
        let own = |one: &str, two: &str, calls| (one.to_owned(), two.to_owned(), calls);
        names(&mut doc, a, "x");
        names(&mut doc, b, "y");
        // A plain text answers with what it shows, so its own name is not sent.
        assert_eq!(names(&mut doc, a, "xx"), own("xx", "xx y", 2));
        assert_eq!(names(&mut doc, b, "yy"), own("xx", "xx yy", 1));
        doc.set_attr(one, "aria-labelledby", Some("b"));
        assert_eq!(names(&mut doc, a, "xxx"), own("yy", "xxx yy", 2));
        assert_eq!(names(&mut doc, a, "x"), own("yy", "x yy", 1));
        doc.set_attr(one, "aria-labelledby", None);
        assert_eq!(names(&mut doc, b, "y"), own("", "x y", 2));
        doc.remove_node(root, two);
        doc.set_text(b, "z");
        assert_eq!(commit(&mut doc), 0);
    }
}

/// A text in a box of a fixed size goes to the host without a commit. The next one sends each name that it changes, and
/// does nothing else.
#[test]
fn a_text_in_a_fixed_box_goes_out_at_once_and_the_commit_sends_only_the_new_names() {
    for class in ["fixed", "fixed up"] {
        for restored in [false, true] {
            unsafe {
                let mut doc = mock_doc();
                let build = |doc: &mut MockDoc| {
                    page(doc, false, class, "t", true);
                    let root = doc.root;
                    child(doc, root, Tag::View, &[("role", "group"), ("aria-label", "own"), ("aria-labelledby", "t")]);
                    child(doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "gone t")]);
                    // The second element with the id: nobody gets its text.
                    target(doc, false, class, "t")
                };
                if restored {
                    let mut source = mock_doc();
                    let second = build(&mut source);
                    source.insert_node(source.root, second, null_mut());
                    load_baked(&mut doc, &encode_baked_from_doc(&source, CSS, 0, 0, 320.0, 480.0), None).unwrap();
                } else {
                    doc.set_stylesheet("app.css", CSS);
                    let second = build(&mut doc);
                    doc.insert_node(doc.root, second, null_mut());
                }
                commit(&mut doc);
                let [group, field, around, own, two, second] = [0, 1, 2, 3, 4, 5].map(|at| kid(doc.root, at));
                let calls = |doc: &mut MockDoc, text: *mut Node, to: &str| {
                    doc.host.calls.clear();
                    doc.set_text(text, to);
                    // The first text after a layout asks the host for a width. That tells it nothing.
                    let told = |doc: &MockDoc| doc.host.calls.iter().filter(|call| !matches!(call, HostCall::MeasureText { .. })).count();
                    let direct = told(doc);
                    doc.commit(320.0, 480.0);
                    let texts = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count();
                    (texts, names_sent(doc), direct, told(doc))
                };
                for (text, name) in [("new", "new"), ("newer", "newer"), ("  newer ", "newer")] {
                    let name = if class == "fixed" { name.to_owned() } else { name.to_uppercase() };
                    let names = if text.starts_with(' ') { 0 } else { 3 };
                    // The two that take their name from it, and the field with its error.
                    assert_eq!(calls(&mut doc, kid(around, 0), text), (1, names, 1, 1 + names), "`{class}` `{text}`");
                    for node in [group, two] {
                        assert_eq!(sent(&doc, node).0, name);
                    }
                    assert_eq!(sent(&doc, field), ("box".into(), name));
                    assert_eq!(sent(&doc, own).0, "own");
                }
                assert_eq!(calls(&mut doc, second, "second"), (1, 0, 1, 1), "nobody is named by it");
                // With another change in the page, its commit finds the names.
                doc.set_attr(own, "aria-label", None);
                doc.set_text(kid(around, 0), "both");
                commit(&mut doc);
                let both = if class == "fixed" { "both" } else { "BOTH" };
                assert_eq!([group, own, two].map(|node| sent(&doc, node).0), [both; 3]);
                assert_eq!(calls(&mut doc, kid(around, 0), "last"), (1, 4, 1, 5));
            }
        }
    }
}

fn find(node: &AxNodeSnapshot, key: u64) -> Option<&AxNodeSnapshot> {
    if node.node_key == key { Some(node) } else { node.children.iter().find_map(|c| find(c, key)) }
}

/// A target that shows gives the text that shows. A hidden one, or one in a hidden element, gives all of it.
#[test]
fn a_hidden_element_gives_its_text_only_to_who_names_it() {
    // The class or `aria-hidden` around the target, on it, on the second of its two texts, and what Chromium reads.
    const SHOWN: [&str; 2] = ["", "seen"];
    for around in ["", "gone", "unseen", "aria-hidden"] {
        for on_target in ["", "gone", "unseen", "aria-hidden", "seen"] {
            for on_child in ["", "gone", "unseen", "aria-hidden", "seen"] {
                unsafe {
                    let mut doc = mock_doc();
                    doc.set_stylesheet("app.css", CSS);
                    let root = doc.root;
                    let hide = |how: &'static str| if how == "aria-hidden" { (how, "true") } else { ("class", how) };
                    let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t"), ("aria-describedby", "t")]);
                    let outer = child(&mut doc, root, Tag::View, &[]);
                    let target = child(&mut doc, outer, Tag::Text, &[("id", "t")]);
                    let texts = ["other ", "child"].map(|text| {
                        let node = child(&mut doc, target, Tag::Text, &[]);
                        doc.set_text(node, text);
                        node
                    });
                    commit(&mut doc);
                    for (node, how) in [(outer, around), (target, on_target), (texts[1], on_child)] {
                        let (name, value) = hide(how);
                        doc.set_attr(node, name, Some(value));
                        commit(&mut doc);
                    }
                    let reachable = match around {
                        "" => SHOWN.contains(&on_target),
                        "unseen" => on_target == "seen",
                        _ => false,
                    };
                    let want = if !reachable || SHOWN.contains(&on_child) { "other child" } else { "other" };
                    let case = format!("around `{around}`, target `{on_target}`, child `{on_child}`");
                    assert_eq!(sent(&doc, group).0, want, "{case}");
                    let tree = doc.a11y_snapshot().unwrap();
                    let desktop = find(&tree, group as usize as u64 & 0x0000_FFFF_FFFF_FFFF).unwrap();
                    assert_eq!((desktop.label.as_str(), desktop.hint.as_str()), (want, want), "{case}");
                }
            }
        }
    }
}

/// macOS and Windows get the error of a field only in its description, so it follows the text of `aria-describedby`. An
/// element that the description names, or one inside it, is not said again. Chromium never adds the error: it is a relation.
#[test]
fn a_description_says_an_error_once() {
    // `aria-describedby`, `aria-errormessage`, `aria-invalid`, what Chromium says, and what is added to it here.
    let cases = [
        ("a", "a", "true", "err", ""),
        ("b a", "a", "true", "help err", ""),
        ("b", "a", "true", "help", "err"),
        ("", "a", "true", "", "err"),
        ("gone", "a", "true", "", "err"),
        ("a", "a b", "true", "err", "help"),
        ("box", "in", "true", "out err", ""),
        ("in", "box", "true", "err", "out err"),
        ("h a", "a", "true", "err err", ""),
        ("c", "a", "true", "err", "err"),
        ("a", "a", "false", "err", ""),
        ("", "a", "false", "", ""),
    ];
    for (described, error, invalid, chromium, added) in cases {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let field = child(&mut doc, root, Tag::TextInput, &[("aria-label", "box"), ("aria-invalid", invalid), ("aria-errormessage", error)]);
            if !described.is_empty() {
                doc.set_attr(field, "aria-describedby", Some(described));
            }
            for (id, words) in [("a", "err"), ("b", "help"), ("c", "err"), ("h", "err")] {
                let text = child(&mut doc, root, Tag::Text, &[("id", id)]);
                doc.set_text(text, words);
            }
            doc.set_attr(kid(root, 4), "aria-hidden", Some("true"));
            let around = child(&mut doc, root, Tag::Text, &[("id", "box")]);
            for (id, words) in [("", "out "), ("in", "err")] {
                let text = child(&mut doc, around, Tag::Text, &[("id", id)]);
                doc.set_text(text, words);
            }
            doc.commit(320.0, 480.0);
            let tree = doc.a11y_snapshot().unwrap();
            let hint = &find(&tree, field as usize as u64 & 0x0000_FFFF_FFFF_FFFF).unwrap().hint;
            let want = [chromium, added].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" ");
            assert_eq!(*hint, want, "describedby `{described}`, errormessage `{error}`, invalid {invalid}");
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

const FIELDS: [&str; 2] = ["f", "g"];
const IDS: [&str; 5] = ["a", "b", "c", "a b", "c a"];

unsafe fn grow(doc: &mut MockDoc, dice: &mut Dice, depth: usize) -> *mut Node {
    let node = doc.create_node(if depth > 0 && dice.roll(2) == 0 { Tag::View } else { Tag::Text });
    if (*node).kind == Tag::Text && dice.roll(2) == 0 {
        doc.set_text(node, dice.of(&["one", "two", ""]));
    } else if depth > 0 {
        for _ in 0..dice.roll(3) {
            let inner = grow(doc, dice, depth - 1);
            doc.insert_node(node, inner, null_mut());
        }
    }
    if dice.roll(3) == 0 {
        doc.set_class_list(node, "fixed");
    }
    if dice.roll(3) == 0 {
        doc.set_attr(node, "id", Some(dice.of(&IDS[..3])));
    }
    if (*node).kind == Tag::Text && dice.roll(3) == 0 {
        doc.set_attr(node, "for", Some(dice.of(&FIELDS)));
    }
    if (*node).kind == Tag::View && dice.roll(4) == 0 {
        doc.set_attr(node, "role", Some("group"));
        doc.set_attr(node, "aria-labelledby", Some(dice.of(&IDS)));
    }
    node
}

unsafe fn all(node: *mut Node, out: &mut Vec<*mut Node>) {
    (&(*node).children).iter().for_each(|&c| {
        out.push(c);
        all(c, out);
    });
}

/// The host is told of an element when it shows. One in a line of text has no view of its own.
unsafe fn is_sent(node: *const Node) -> bool {
    let (mut around, mut sent) = (node, !(*node).view.is_null());
    while !around.is_null() {
        sent &= (*around).computed.display != DISPLAY_NONE && (around == node || (*around).kind != Tag::Text);
        around = (*around).parent;
    }
    sent
}

#[test]
fn after_any_change_the_host_has_the_name_that_a_new_page_has() {
    let (mut changed, mut names, mut direct) = (0, 0, 0);
    for seed in 0..2500 {
        unsafe {
            let (mut dice, mut doc) = (Dice(seed), mock_doc());
            doc.set_stylesheet("app.css", CSS);
            let root = doc.root;
            child(&mut doc, root, Tag::TextInput, &[("aria-label", "box"), ("aria-invalid", "true"), ("aria-errormessage", "a")]);
            let fields = FIELDS.map(|id| child(&mut doc, root, Tag::TextInput, &[("id", id)]));
            for _ in 0..4 {
                let part = grow(&mut doc, &mut dice, 3);
                doc.insert_node(root, part, null_mut());
            }
            commit(&mut doc);
            let mut waiting: Vec<*mut Node> = Vec::new();
            doc.host.calls.clear();
            for step in 0..12 {
                let mut nodes = Vec::new();
                all(root, &mut nodes);
                let before: Vec<_> = nodes.iter().map(|&n| (n, (*n).applied.a11y.as_ref().map(|a| (a.label.clone(), a.error.clone())))).collect();
                for _ in 0..1 + dice.roll(2) {
                    let mut nodes = Vec::new();
                    all(root, &mut nodes);
                    if nodes.is_empty() {
                        let part = grow(&mut doc, &mut dice, 3);
                        doc.insert_node(root, part, null_mut());
                        continue;
                    }
                    let node = nodes[dice.roll(nodes.len())];
                    // A label changes in every second step.
                    let labels: Vec<_> = nodes.iter().copied().filter(|&n| (*n).get_attr("for").is_some()).collect();
                    let node = if !labels.is_empty() && dice.roll(2) == 0 { labels[dice.roll(labels.len())] } else { node };
                    match dice.roll(15) {
                        0..=2 if (*node).text.is_some() => _ = doc.set_text(node, dice.of(&["own words", "one", ""])),
                        0..=2 => match nodes.iter().copied().find(|&n| (*n).text.is_some() && dice.roll(3) == 0) {
                            Some(text) => _ = doc.set_text(text, dice.of(&["new", "one", "three words here", ""])),
                            None => {}
                        },
                        3 => doc.set_attr(node, "id", Some(dice.of(&IDS[..3])).filter(|_| dice.roll(3) > 0)),
                        4 | 5 => doc.set_class_list(node, dice.of(&["", "gone", "unseen", "seen", "up", "fixed", "fixed"])),
                        6 => doc.set_attr(node, "aria-hidden", Some("true").filter(|_| dice.roll(2) == 0)),
                        7 => doc.set_attr(node, "aria-label", Some("own").filter(|_| dice.roll(2) == 0)),
                        8 if (*node).kind == Tag::View => doc.set_attr(node, "aria-labelledby", Some(dice.of(&IDS)).filter(|_| dice.roll(3) > 0)),
                        9 => doc.remove_node((*node).parent, node),
                        10 if (*node).kind == Tag::View => doc.clear_children(node),
                        // Built now, in the page later: a commit can stand between the two.
                        12 => doc.set_attr(node, "for", Some(dice.of(&FIELDS)).filter(|_| dice.roll(3) > 0)),
                        13 if (*node).kind == Tag::Text => doc.set_class_list(node, dice.of(&["star", "up star", ""])),
                        11 => waiting.push(grow(&mut doc, &mut dice, 2)),
                        _ => {
                            let inner = waiting.pop().unwrap_or(nodes[dice.roll(nodes.len())]);
                            let mut up = node;
                            while !up.is_null() && up != inner {
                                up = (*up).parent;
                            }
                            if up.is_null() && (*node).kind == Tag::View {
                                doc.insert_node(node, inner, null_mut());
                            }
                        }
                    }
                }
                let nothing_else = (*root).dirty == 0;
                let sent = commit(&mut doc);
                direct += if nothing_else { sent } else { 0 };
                doc.host.calls.clear();
                let mut nodes = Vec::new();
                all(root, &mut nodes);
                for &node in nodes.iter().filter(|&&n| fields.contains(&n) || (*n).a11y.labelled_by.is_some() || (*n).a11y.error_message.is_some()) {
                    if !is_sent(node) {
                        continue;
                    }
                    let had = (*node).applied.a11y.as_ref().unwrap();
                    let now = compute_applied_a11y(node);
                    names += 1;
                    changed += usize::from(before.iter().any(|(n, old)| *n == node && old.as_ref().is_some_and(|old| *old != (now.label.clone(), now.error.clone()))));
                    assert_eq!((&had.label, &had.error), (&now.label, &now.error), "seed {seed}, step {step}");
                }
            }
        }
    }
    println!("{names} names, {changed} of them changed, {direct} sent by a commit with nothing else to do");
    assert!(direct > 100, "SETUP: some commits only send names, {direct}");
    assert!(changed > 1000, "SETUP: the pages change names, {changed} of {names}");
}

/// An element in the table of names carries a mark, and only a marked one is looked for there when it is freed. It leaves
/// a list and enters it again, is in two lists and leaves one, or gets another id. After each step all are freed: a debug
/// build finds one that is still in a list, and one whose mark is wrong.
#[test]
fn an_element_that_changes_its_lists_is_followed_and_then_forgotten() {
    type Step = (&'static str, usize, &'static str, Option<&'static str>);
    const LABEL: usize = 0;
    const TARGET: usize = 1;
    const FIELD: usize = 2;
    const STEPS: [Step; 16] = [
        ("nothing", LABEL, "title", None),
        ("leaves one of two lists", LABEL, "aria-labelledby", None),
        ("enters it again", LABEL, "aria-labelledby", Some("t")),
        ("leaves the other list", LABEL, "for", None),
        ("enters it again", LABEL, "for", Some("f")),
        ("is in the list of another id", LABEL, "for", Some("g")),
        ("the field follows", FIELD, "id", Some("g")),
        ("the field goes to an id that nobody names", FIELD, "id", Some("h")),
        ("the field comes back", FIELD, "id", Some("g")),
        ("the target gets another id", TARGET, "id", Some("u")),
        ("the label follows", LABEL, "aria-labelledby", Some("u")),
        ("the target loses its id", TARGET, "id", None),
        ("the target gets its id back", TARGET, "id", Some("u")),
        ("leaves both lists, the first", LABEL, "for", None),
        ("leaves both lists, the second", LABEL, "aria-labelledby", None),
        ("is in both again", LABEL, "for", Some("g")),
    ];
    for last in 0..STEPS.len() {
        for order in [[LABEL, TARGET, FIELD], [FIELD, TARGET, LABEL], [TARGET, LABEL, FIELD]] {
            for waits in [false, true] {
                unsafe {
                    let mut doc = mock_doc();
                    doc.set_stylesheet("app.css", CSS);
                    let root = doc.root;
                    let plain = child(&mut doc, root, Tag::View, &[]);
                    let label = child(&mut doc, root, Tag::Text, &[("for", "f"), ("aria-labelledby", "t"), ("class", "fixed")]);
                    let target = child(&mut doc, root, Tag::Text, &[("id", "t"), ("class", "fixed")]);
                    let field = child(&mut doc, root, Tag::TextInput, &[("id", "f")]);
                    let nodes = [label, target, field];
                    for (at, (what, who, name, value)) in STEPS.into_iter().enumerate().take(last + 1) {
                        doc.set_attr(nodes[who], name, value);
                        doc.set_text(label, &format!("label {at}"));
                        doc.set_text(target, &format!("target {at}"));
                        commit(&mut doc);
                        for node in nodes {
                            let now = compute_applied_a11y(node);
                            assert_eq!(*(*node).applied.a11y.as_ref().unwrap(), now, "{what}");
                        }
                    }
                    if waits {
                        doc.set_text(label, "last");
                        doc.set_text(target, "last");
                    }
                    for node in order.map(|at| nodes[at]).into_iter().chain([plain]) {
                        doc.remove_node(root, node);
                        bake_core::doc::Doc::release_node_async(node);
                        doc.drain_release_queue();
                    }
                    commit(&mut doc);
                }
            }
        }
    }
}

/// An id with one label, one element and one who names it, then with two of each, then with one again, then with none. The
/// one that came first goes first, or the one that came last. Each that goes is freed at once.
#[test]
fn an_id_goes_from_one_to_two_and_back_to_none() {
    for what in ["label", "field", "target", "group"] {
        for last_first in [false, true] {
            for fixed in ["fixed", ""] {
                unsafe {
                    let mut doc = mock_doc();
                    doc.set_stylesheet("app.css", CSS);
                    let root = doc.root;
                    let add = |doc: &mut MockDoc, kind: &str, words: &str| {
                        let node = match kind {
                            "label" => child(doc, root, Tag::Text, &[("for", "f"), ("class", fixed)]),
                            "field" => child(doc, root, Tag::TextInput, &[("id", "f")]),
                            "target" => child(doc, root, Tag::Text, &[("id", "t"), ("class", fixed)]),
                            _ => child(doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]),
                        };
                        if matches!(kind, "label" | "target") {
                            doc.set_text(node, words);
                        }
                        node
                    };
                    // The partner of what changes stays all the time.
                    let partner = match what { "label" => "field", "field" => "label", "target" => "group", _ => "target" };
                    let partner = add(&mut doc, partner, "P");
                    let first = add(&mut doc, what, "1");
                    commit(&mut doc);
                    let second = add(&mut doc, what, "2");
                    commit(&mut doc);
                    let name = |node: *mut Node| (*node).applied.a11y.as_ref().unwrap().label.clone();
                    let want = |left: &[*mut Node]| match what {
                        "label" => left.iter().map(|&node| (*node).text.as_deref().unwrap().to_owned()).collect::<Vec<_>>().join(" "),
                        "target" => left.first().map(|&node| (*node).text.as_deref().unwrap().to_owned()).unwrap_or_default(),
                        _ => (*partner).text.as_deref().unwrap().to_owned(),
                    };
                    let mut left = vec![first, second];
                    let check = |doc: &MockDoc, left: &[*mut Node], step: &str| {
                        let named: Vec<*mut Node> = if matches!(what, "label" | "target") { vec![partner] } else { left.to_vec() };
                        for node in named {
                            let case = format!("{what}, last first {last_first}, `{fixed}`, {step}");
                            let words = want(left);
                            assert_eq!(name(node), words, "{case}");
                            assert_eq!(sent(doc, node).0, words, "{case}");
                        }
                    };
                    check(&doc, &left, "two");
                    while let Some(node) = if last_first { left.pop() } else { (!left.is_empty()).then(|| left.remove(0)) } {
                        doc.remove_node(root, node);
                        bake_core::doc::Doc::release_node_async(node);
                        doc.drain_release_queue();
                        commit(&mut doc);
                        check(&doc, &left, "one went");
                        // Words that change after it look at all that is left in the lists.
                        for (at, &node) in left.iter().chain([&partner]).enumerate() {
                            if (*node).kind == Tag::Text {
                                doc.set_text(node, &format!("new {at} {}", left.len()));
                            }
                        }
                        commit(&mut doc);
                        check(&doc, &left, "new words");
                    }
                }
            }
        }
    }
}

/// Many texts change in one update, and they are in one name, or in an error. The host hears each name once, and nothing
/// when the name stays the same.
#[test]
fn many_new_texts_send_a_name_once() {
    for class in ["fixed", ""] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("app.css", CSS);
            let root = doc.root;
            let ids: Vec<String> = (0..10).map(|at| format!("t{at}")).collect();
            let texts: Vec<_> = ids.iter().map(|id| child(&mut doc, root, Tag::Text, &[("id", id), ("class", class), ("for", "f")])).collect();
            let all = ids.join(" ");
            let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", &all)]);
            let field = child(&mut doc, root, Tag::TextInput, &[("id", "f"), ("aria-invalid", "true"), ("aria-errormessage", &all)]);
            let own = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-label", "own"), ("aria-labelledby", &all)]);
            commit(&mut doc);
            for (words, same, names) in [("a", false, 2), ("b", false, 2), (" b ", false, 0), ("b", true, 0)] {
                // Each text changes twice in the update. `same`: at its end it has the words that it had.
                for first in ["other", words] {
                    texts.iter().for_each(|&text| doc.set_text(text, first));
                }
                let sent_names = commit(&mut doc);
                assert_eq!(sent_names, names, "`{class}` `{words}` {same}");
                let want = [words.trim(); 10].join(" ");
                assert_eq!([sent(&doc, group).0, sent(&doc, field).0, sent(&doc, field).1, sent(&doc, own).0], [&want[..], &want, &want, "own"]);
                assert_eq!(commit(&mut doc), 0);
                // The same words again: the host hears nothing at all.
                texts.iter().for_each(|&text| doc.set_text(text, words));
                assert_eq!(commit(&mut doc), 0);
                assert!(doc.host.calls.iter().all(|call| matches!(call, HostCall::OnCommitEnd)), "{:?}", doc.host.calls);
            }
        }
    }
}

/// A name waits for the commit, and before it its element moves, hides, goes or is freed. The commit tells the host nothing
/// of an element that is not on the page, and a moved one has the new name.
#[test]
fn a_name_that_waits_for_the_commit_waits_for_no_freed_element() {
    for what in ["moves", "hides", "goes", "goes and is freed", "is emptied out and freed"] {
        for other_change in [false, true] {
            unsafe {
                let mut doc = mock_doc();
                doc.set_stylesheet("app.css", CSS);
                let root = doc.root;
                let text = child(&mut doc, root, Tag::Text, &[("id", "t"), ("class", "fixed"), ("for", "f")]);
                let around = child(&mut doc, root, Tag::View, &[]);
                let group = child(&mut doc, around, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]);
                let field = child(&mut doc, around, Tag::TextInput, &[("id", "f")]);
                let stays = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]);
                doc.set_text(text, "old");
                commit(&mut doc);
                let views = [group, field].map(|node| (*node).view as usize);

                doc.host.calls.clear();
                doc.set_text(text, "new");
                assert_eq!((names_sent(&doc), (*root).dirty), (0, 0), "SETUP: the names wait");
                for node in [group, field] {
                    match what {
                        "moves" => doc.insert_node(root, node, null_mut()),
                        "hides" => doc.set_class_list(node, "gone"),
                        "is emptied out and freed" => doc.clear_children(around),
                        _ => doc.remove_node(around, node),
                    }
                }
                if what.ends_with("freed") {
                    [group, field].into_iter().for_each(|node| bake_core::doc::Doc::release_node_async(node));
                    doc.drain_release_queue();
                }
                if other_change {
                    doc.set_class_list(around, "up");
                }
                doc.commit(320.0, 480.0);

                let told: Vec<_> = doc.host.calls.iter().filter_map(|call| match call {
                    HostCall::SetA11y { view, .. } => Some(view.0),
                    _ => None,
                }).collect();
                let moved = what == "moves";
                assert_eq!(views.map(|view| told.iter().filter(|&&told| told == view).count()), [usize::from(moved); 2], "{what}");
                assert_eq!(sent(&doc, stays).0, "new", "{what}");
                if moved {
                    assert_eq!([sent(&doc, group).0, sent(&doc, field).0], ["new", "new"]);
                }
                assert_eq!(commit(&mut doc), 0, "{what}");
            }
        }
    }
}

/// A known limit. A text in an `aria-hidden` box names a field without the words of its pseudo-elements. In Chromium 159
/// that changes when the focus comes into the box: the name is "Name*" from then on, also after the focus leaves. Here it
/// stays "Name". The text names the field by `aria-labelledby` or by `for`.
#[test]
fn a_focus_in_a_hidden_box_does_not_bring_the_words_of_pseudo_elements_into_the_name() {
    const SIGN: &str = r#".sign::after { content: "*" }"#;
    for (text, field) in [(("id", "t"), ("aria-labelledby", "t")), (("for", "f"), ("id", "f"))] {
        for (hidden, want) in [("true", "Name"), ("false", "Name*")] {
            unsafe {
                let mut doc = mock_doc();
                doc.set_stylesheet("app.css", SIGN);
                let root = doc.root;
                let around = child(&mut doc, root, Tag::View, &[("aria-hidden", hidden)]);
                let words = child(&mut doc, around, Tag::Text, &[("class", "sign"), text]);
                doc.set_text(words, "Name");
                let focused = child(&mut doc, around, Tag::TextInput, &[]);
                let field = child(&mut doc, root, Tag::TextInput, &[field]);
                commit(&mut doc);
                assert_eq!(sent(&doc, field).0, want, "{text:?}, hidden {hidden}");
                doc.focus_node(focused, false);
                commit(&mut doc);
                assert!(!doc.input.focused.is_null(), "SETUP");
                assert_eq!(sent(&doc, field).0, want, "{text:?}, hidden {hidden}, with the focus");
            }
        }
    }
}

/// A known limit. An element that names another one holds a field with a label of its own. Chromium 159 reads that
/// label as a part of the name, "x two". Here the field gives nothing.
#[test]
fn a_field_in_an_element_that_names_another_one_does_not_give_its_label() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "a")]);
        let named = child(&mut doc, root, Tag::View, &[("id", "a")]);
        let words = child(&mut doc, named, Tag::Text, &[]);
        doc.set_text(words, "x ");
        let field = child(&mut doc, named, Tag::TextInput, &[("id", "f")]);
        let label = child(&mut doc, root, Tag::Text, &[("for", "f")]);
        doc.set_text(label, "two");
        commit(&mut doc);
        assert_eq!(sent(&doc, field).0, "two");
        assert_eq!(sent(&doc, group).0, "x");
    }
}
