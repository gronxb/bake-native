//! A text that gets other words while it has no box shows them when it comes back, whatever hides and shows it. The host
//! hears of them once, when it shows.
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::{HostCall, MockHostConfig, MockViewId};
use std::ptr::null_mut;

type MockDoc = Doc<MockHostConfig>;

const CSS: &str = ".fixed { width: 200px; height: 20px } .gone { display: none } .off .rule { display: none }
    .box .query { display: none }
    .box:focus-within .query { display: block } .off .seat { display: none }";

unsafe fn child(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let node = doc.create_node(tag);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn calls(doc: &MockDoc, text: *mut Node) -> usize {
    let of = MockViewId((*text).view as usize);
    doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { view, .. } if *view == of)).count()
}

/// The words that the host has of `text`, by the last call for them.
unsafe fn words(doc: &MockDoc, text: *mut Node) -> String {
    let of = MockViewId((*text).view as usize);
    let sent = doc.host.calls.iter().rev().find_map(|call| match call {
        HostCall::SetText { view, runs } if *view == of => Some(runs.runs.iter().map(|run| run.text.as_str()).collect()),
        _ => None,
    });
    sent.unwrap_or_default()
}

#[test]
fn a_text_that_changes_while_it_is_hidden_comes_back_with_its_new_words() {
    let mut wrong = Vec::new();
    // What hides it: its own class, a class of the box around it, that box itself, or the focus that goes late in the commit,
    // with its element.
    for (hides, class, around) in [("its class", "", ""), ("a rule", "rule", ""), ("the box", "", ""), ("the focus", "query", "box")] {
        for (fixed, kind) in [false, true].into_iter().flat_map(|fixed| ["a text", "a heading", "a button", "a label", "a child"].map(|kind| (fixed, kind))) {
            for when in ["never", "hidden", "twice while hidden", "as it hides", "as it shows", "all in one commit"] {
                unsafe {
                    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                    doc.set_stylesheet("app.css", CSS);
                    let root = doc.root;
                    let outer = child(&mut doc, root, Tag::View, &[("class", around)]);
                    let attrs: &[(&str, &str)] = match kind {
                        "a heading" => &[("role", "heading")],
                        "a button" => &[("role", "button")],
                        "a label" => &[("for", "f")],
                        _ => &[],
                    };
                    let text = child(&mut doc, outer, Tag::Text, attrs);
                    let holder = if kind == "a child" { child(&mut doc, text, Tag::Text, &[("data-bake-text", "1")]) } else { text };
                    _ = doc.set_text(holder, "old");
                    child(&mut doc, root, Tag::TextInput, &[("id", "f")]);
                    let seat = child(&mut doc, outer, Tag::View, &[("class", "seat")]);
                    if hides == "the focus" { doc.focus_node(seat, false); }
                    let own = format!("{class}{}", if fixed { " fixed" } else { "" });
                    doc.set_class_list(text, &own);
                    doc.commit(320.0, 480.0);
                    assert_eq!(words(&doc, text), "old", "SETUP");
                    let show = |doc: &mut MockDoc, shows: bool| match hides {
                        "its class" => doc.set_class_list(text, &if shows { own.clone() } else { format!("{own} gone") }),
                        "the box" => doc.set_class_list(outer, if shows { "" } else { "gone" }),
                        _ => {
                            doc.set_class_list(outer, &if shows { around.to_owned() } else { format!("{around} off") });
                            if shows && hides == "the focus" { doc.focus_node(seat, false); }
                        }
                    };
                    show(&mut doc, false);
                    if !matches!(when, "as it hides" | "all in one commit") {
                        doc.commit(320.0, 480.0);
                    }
                    let before = calls(&doc, text);
                    if when == "twice while hidden" {
                        _ = doc.set_text(holder, "other");
                        doc.commit(320.0, 480.0);
                        _ = doc.set_text(holder, "third");
                    }
                    if when != "never" { _ = doc.set_text(holder, "new"); }
                    if !matches!(when, "as it shows" | "all in one commit") {
                        doc.commit(320.0, 480.0);
                    }
                    let hidden = calls(&doc, text) - before;
                    show(&mut doc, true);
                    doc.commit(320.0, 480.0);
                    let shown = calls(&doc, text) - before - hidden;
                    if when.ends_with("hidden") && (hidden, shown) != (0, 1) {
                        wrong.push(format!("{kind}, fixed {fixed}, {hides} hides it, new words {when}: {hidden} calls while it is hidden, {shown} later"));
                    }
                    if words(&doc, text) != (if when == "never" { "old" } else { "new" }) {
                        wrong.push(format!("{kind}, fixed {fixed}, {hides} hides it, new words {when}: {:?}", words(&doc, text)));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 240 wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A hidden text gives its words to who names it with `aria-labelledby`, also when they change alone. To its field, a
/// hidden label gives none.
#[test]
fn a_hidden_text_gives_its_new_words_to_who_it_names() {
    for (fixed, hidden, label) in [false, true].into_iter().flat_map(|fixed| {
        ["its class", "the box"].into_iter().flat_map(move |hidden| [false, true].map(|label| (fixed, hidden, label)))
    }) {
        unsafe {
            let mut doc: Box<MockDoc> = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_stylesheet("app.css", CSS);
            let root = doc.root;
            let outer = child(&mut doc, root, Tag::View, &[]);
            let text = child(&mut doc, outer, Tag::Text, &[("id", "t")]);
            if label {
                doc.set_attr(text, "for", Some("f"));
            }
            let class = if fixed { "fixed" } else { "" };
            doc.set_class_list(text, class);
            _ = doc.set_text(text, "old");
            let group = child(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")]);
            let field = child(&mut doc, root, Tag::TextInput, &[("id", "f")]);
            let names = |node: *mut Node| (*node).applied.a11y.as_ref().unwrap().label.clone();
            doc.commit(320.0, 480.0);
            assert_eq!([group, field].map(names), ["old", if label { "old" } else { "" }]);
            match hidden {
                "the box" => doc.set_class_list(outer, "gone"),
                _ => doc.set_class_list(text, &format!("{class} gone")),
            }
            doc.commit(320.0, 480.0);
            assert_eq!([group, field].map(names), ["old", ""]);
            for words in ["new", "newer"] {
                _ = doc.set_text(text, words);
                doc.commit(320.0, 480.0);
                assert_eq!([group, field].map(names), [words, ""], "fixed {fixed}, hidden by {hidden}, a label {label}");
            }
        }
    }
}
