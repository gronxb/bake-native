//! An attribute that gets the value it has starts no work for a name: no walk, no search, and nobody waits for one.
use super::*;
use crate::doc::references::{SEARCHES, VISITS};
use bake_host::MockHostConfig;

type Page = Doc<MockHostConfig>;

/// What `change` starts to find who has another name now, with the part of the commit that asks them: walks, nodes asked for
/// a label, passed ancestors, visited nodes, searches of the page, and whether someone waits between the two. That the
/// rest of the commit passes the children of each box around a changed element is not in it.
unsafe fn work(doc: &mut Page, change: impl FnOnce(&mut Page)) -> [u32; 6] {
    (WALKS.set((0, 0)), STEPS.set(0), VISITS.set(0), SEARCHES.set(0));
    change(doc);
    let waits = doc.labels_dirty || doc.references.waits();
    doc.mark_named_by_others();
    let work = [WALKS.get().0, WALKS.get().1, STEPS.get(), VISITS.get(), SEARCHES.get(), waits.into()];
    doc.commit(400., 800.);
    work
}

unsafe fn add(doc: &mut Page, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let node = doc.create_node(tag);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

/// Each way a name can come: a button and a text with a press handler around a field and a slider, labels with a `for`,
/// and a group and a field that point at others.
struct Nodes {
    press: *mut Node,
    words: *mut Node,
    slider: *mut Node,
    inner: *mut Node,
    label: *mut Node,
    bare: *mut Node,
    field: *mut Node,
    group: *mut Node,
    picture: *mut Node,
}

unsafe fn page() -> (Box<Page>, Nodes) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let d = &mut *doc;
    let root = d.root;
    let button = add(d, root, Tag::View, &[("role", "button")]);
    let press = add(d, button, Tag::Text, &[]);
    d.set_handlers(press, HANDLER_PRESS);
    let words = add(d, press, Tag::Text, &[("id", "w")]);
    d.set_text(words, "words");
    let slider = add(d, press, Tag::Slider, &[("type", "range"), ("id", "s")]);
    let inner = add(d, press, Tag::TextInput, &[("id", "in")]);
    let label = add(d, root, Tag::Text, &[("for", "f")]);
    d.set_text(label, "label");
    let bare = add(d, root, Tag::Text, &[]);
    d.set_text(bare, "bare");
    let field = add(d, root, Tag::TextInput, &[("id", "f"), ("aria-invalid", "true")]);
    let group = add(d, root, Tag::View, &[("role", "group"), ("aria-labelledby", "w f")]);
    let picture = add(d, button, Tag::Image, &[("alt", "picture")]);
    for _ in 0..20 {
        add(d, root, Tag::View, &[]);
    }
    d.commit(400., 800.);
    (doc, Nodes { press, words, slider, inner, label, bare, field, group, picture })
}

#[test]
fn the_same_value_again_starts_no_work_for_a_name() {
    unsafe {
        let (mut doc, n) = page();
        // A slider has `range` from the start. The others start with their first value here.
        assert_eq!(work(&mut doc, |d| d.set_attr(n.slider, "type", Some("range"))), [0; 6], "a slider is dragged");
        let cases: [(*mut Node, &str, [Option<&str>; 2]); 18] = [
            (n.slider, "type", [Some("range"), Some("hidden")]),
            (n.slider, "TYPE", [None, Some("range")]),
            (n.inner, "type", [Some("text"), Some("hidden")]),
            (n.field, "type", [None, Some("password")]),
            (n.slider, "id", [Some("s"), Some("t")]),
            (n.field, "id", [Some("f"), None]),
            (n.label, "for", [Some("f"), Some("s")]),
            (n.label, "for", [Some("f"), None]),
            (n.bare, "htmlFor", [None, Some("f")]),
            (n.press, "role", [None, Some("button")]),
            (n.press, "accessibilityRole", [Some("link"), None]),
            (n.words, "aria-label", [None, Some("own")]),
            (n.slider, "accessibilityLabel", [Some("one"), Some("two")]),
            (n.words, "aria-hidden", [None, Some("true")]),
            (n.slider, "aria-hidden", [Some("true"), Some("false")]),
            (n.picture, "alt", [Some("picture"), Some("")]),
            (n.field, "placeholder", [Some("a"), Some("b")]),
            (n.inner, "aria-label", [Some(""), None]),
        ];
        for (node, name, [first, second]) in cases {
            doc.set_attr(node, name, first);
            doc.commit(400., 800.);
            // There, back, and there again.
            for (from, to) in [(first, second), (second, first), (first, second)] {
                assert_eq!(work(&mut doc, |d| d.set_attr(node, name, from)), [0; 6], "{name}: {from:?} again");
                assert_ne!(work(&mut doc, |d| d.set_attr(node, name, to)), [0; 6], "{name}: {from:?} to {to:?}");
            }
            assert_eq!(work(&mut doc, |d| d.set_attr(node, name, second)), [0; 6], "{name}: {second:?} again");
            doc.set_attr(node, name, first);
            doc.commit(400., 800.);
        }
        // These change what the element itself reads, and nobody else.
        for (node, name, [first, second]) in [
            (n.group, "aria-labelledby", ["w f", "s"]),
            (n.field, "aria-errormessage", ["s", "w"]),
            (n.group, "aria-describedby", ["f", "s"]),
        ] {
            doc.set_attr(node, name, Some(first));
            doc.commit(400., 800.);
            for (from, to) in [(first, second), (second, first)] {
                assert_eq!(work(&mut doc, |d| d.set_attr(node, name, Some(from))), [0; 6], "{name}: {from:?} again");
                doc.set_attr(node, name, Some(from));
                assert_eq!((*node).dirty & DIRTY_A11Y, 0, "{name}: {from:?} again");
                doc.set_attr(node, name, Some(to));
                assert_ne!((*node).dirty & DIRTY_A11Y, 0, "{name}: {from:?} to {to:?}");
                doc.commit(400., 800.);
            }
        }
        for node in [n.press, n.words, n.group] {
            for _ in 0..2 {
                let mask = (*node).handlers;
                assert_eq!(work(&mut doc, |d| d.set_handlers(node, mask)), [0; 6], "the same handlers again");
                assert_ne!(work(&mut doc, |d| d.set_handlers(node, mask ^ HANDLER_PRESS)), [0; 6], "a press handler comes or goes");
            }
        }
    }
}

/// What `input-props.js` sends for one new value of a slider, on a page of 10 and of 1,000 rows.
#[test]
fn a_drag_of_a_slider_looks_at_no_other_node() {
    unsafe {
        for rows in [10, 1000] {
            let (mut doc, n) = page();
            let root = doc.root;
            for at in 0..rows {
                add(&mut doc, root, Tag::Text, &[("for", &format!("r{at}"))]);
                add(&mut doc, root, Tag::TextInput, &[("id", &format!("r{at}"))]);
            }
            doc.commit(400., 800.);
            for value in 0..5 {
                let worked = work(&mut doc, |d| {
                    for (name, value) in [("type", "range"), ("min", "0"), ("max", "9"), ("value", &value.to_string())] {
                        d.set_attr(n.slider, name, Some(value));
                    }
                });
                assert_eq!(worked, [0; 6], "{rows} rows, value {value}");
            }
        }
    }
}
