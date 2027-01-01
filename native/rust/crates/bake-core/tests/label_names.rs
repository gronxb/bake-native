//! A `<label>` names its labelled control as Chromium does (HTML: the labelled control is the
//! element its `for` attribute names, else its first labelable descendant; labelable elements are
//! button, input other than type=hidden, meter, output, progress, select and textarea). Expected
//! names come from Chromium 141's accessibility tree (CDP `Accessibility.getFullAXTree` through
//! Playwright) of the same markup: the name source is `relatedElement` (labelfor / labelwrapped),
//! it wins over the element's own contents, and a `<div role=checkbox>` is not labelable. Both the
//! tree hosts apply (`applied.a11y`, what UIKit and Android read) and the semantic snapshot
//! (`a11y_snapshot`, what the desktop hosts and the parity checks read) must carry the name.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::a11y::AxNodeSnapshot;
mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;

fn new_doc() -> Box<Doc> {
    let mut doc = mock_doc();
    unsafe { doc.load_stylesheet("input, button, div { width: 40px; height: 20px; }") };
    doc
}

unsafe fn el(
    doc: &mut Doc,
    parent: *mut Node,
    tag: Tag,
    attrs: &[(&str, &str)],
    text: Option<&str>,
) -> *mut Node {
    let n = doc.create_node(tag);
    if tag == Tag::Text { doc.set_handlers(n, bake_core::style_keys::HANDLER_PRESS); }
    for (k, v) in attrs {
        doc.set_attr(n, k, Some(v));
    }
    if let Some(t) = text {
        let txt = doc.create_node(Tag::Text);
        doc.set_text(txt, t);
        doc.insert_node(n, txt, std::ptr::null_mut());
    }
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

unsafe fn text(doc: &mut Doc, parent: *mut Node, t: &str) -> *mut Node {
    let n = doc.create_node(Tag::Text);
    doc.set_text(n, t);
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

fn find<'a>(n: &'a AxNodeSnapshot, key: u64) -> Option<&'a AxNodeSnapshot> {
    if n.node_key == key {
        return Some(n);
    }
    n.children.iter().find_map(|c| find(c, key))
}

/// (applied name, snapshot name) of `node`.
unsafe fn names(doc: &Doc, node: *mut Node) -> (String, String) {
    let applied = (*node)
        .applied
        .a11y
        .as_ref()
        .map(|a| a.label.clone())
        .unwrap_or_default();
    let snap = doc.a11y_snapshot().expect("snapshot");
    let key = (node as usize as u64) & 0x0000_FFFF_FFFF_FFFF;
    let snapped = find(&snap, key)
        .map(|s| s.label.clone())
        .unwrap_or_else(|| "<not in tree>".into());
    (applied, snapped)
}

#[test]
fn a_label_names_its_labelled_control_as_chromium_does() {
    let mut doc = new_doc();
    unsafe {
        let root = doc.root;
        // <label><button role=checkbox aria-checked=false></button>Accept terms</label>
        let l = el(&mut doc, root, Tag::Text, &[], None);
        let checkbox = el(
            &mut doc,
            l,
            Tag::Switch,
            &[("role", "checkbox"), ("aria-checked", "false")],
            None,
        );
        text(&mut doc, l, "Accept terms");
        // <label><button>Inner</button> Outer text</label>: the label wins over the contents.
        let l = el(&mut doc, root, Tag::Text, &[], None);
        let button = el(&mut doc, l, Tag::Switch, &[], Some("Inner"));
        text(&mut doc, l, "Outer text");
        // <label for=u>Username</label><input id=u>
        el(
            &mut doc,
            root,
            Tag::Text,
            &[("for", "u")],
            Some("Username"),
        );
        let username = el(&mut doc, root, Tag::TextInput, &[("id", "u")], None);
        // React's spelling of the attribute.
        el(&mut doc, root, Tag::Text, &[("htmlFor", "t")], Some("Bio"));
        let bio = el(
            &mut doc,
            root,
            Tag::TextInput,
            &[("id", "t"), ("placeholder", "Tell us")],
            None,
        );
        // <label for=b2>Named by for</label><button id=b2 role=checkbox aria-checked=true>
        el(
            &mut doc,
            root,
            Tag::Text,
            &[("for", "b2")],
            Some("Named by for"),
        );
        let by_for = el(
            &mut doc,
            root,
            Tag::Switch,
            &[("id", "b2"), ("role", "checkbox"), ("aria-checked", "true")],
            None,
        );
        // <label>Wrap <span><input type=checkbox></span></label>: the first labelable descendant.
        let l = el(&mut doc, root, Tag::Text, &[], None);
        text(&mut doc, l, "Wrap");
        let span = el(&mut doc, l, Tag::View, &[], None);
        let nested = el(&mut doc, span, Tag::TextInput, &[("type", "checkbox")], None);
        // <label><button role=switch></button>Airplane Mode</label> and a radio.
        let l = el(&mut doc, root, Tag::Text, &[], None);
        let switch = el(
            &mut doc,
            l,
            Tag::Switch,
            &[("role", "switch"), ("aria-checked", "false")],
            None,
        );
        text(&mut doc, l, "Airplane Mode");
        let l = el(&mut doc, root, Tag::Text, &[], None);
        let radio = el(
            &mut doc,
            l,
            Tag::Switch,
            &[("role", "radio"), ("aria-checked", "false")],
            None,
        );
        text(&mut doc, l, "Compact");
        // Not labelable: <label for=d>For div</label><div id=d role=checkbox>, and one wrapped.
        el(&mut doc, root, Tag::Text, &[("for", "d")], Some("For div"));
        let div_for = el(
            &mut doc,
            root,
            Tag::View,
            &[("id", "d"), ("role", "checkbox"), ("aria-checked", "false")],
            None,
        );
        let l = el(&mut doc, root, Tag::Text, &[], None);
        let div_wrapped = el(
            &mut doc,
            l,
            Tag::View,
            &[("role", "checkbox"), ("aria-checked", "false")],
            None,
        );
        text(&mut doc, l, "Div in label");
        // A label with `for` labels only that element, not its own descendant.
        let l = el(&mut doc, root, Tag::Text, &[("for", "nowhere")], None);
        text(&mut doc, l, "Points elsewhere");
        let not_labelled = el(&mut doc, l, Tag::TextInput, &[("type", "checkbox")], None);
        doc.commit(390.0, 844.0);

        let expected: [(&str, *mut Node, &str); 12] = [
            ("wrapped button role=checkbox", checkbox, "Accept terms"),
            ("wrapped button with contents", button, "Outer text"),
            ("input by for", username, "Username"),
            ("textarea by htmlFor", bio, "Bio"),
            ("button role=checkbox by for", by_for, "Named by for"),
            ("nested input", nested, "Wrap"),
            ("wrapped button role=switch", switch, "Airplane Mode"),
            ("wrapped button role=radio", radio, "Compact"),
            ("div role=checkbox by for", div_for, ""),
            ("wrapped div role=checkbox", div_wrapped, ""),
            ("input inside a label for another id", not_labelled, ""),
            ("input by for (again, unchanged)", username, "Username"),
        ];
        let got: Vec<_> = expected
            .iter()
            .map(|(what, n, _)| (*what, names(&doc, *n)))
            .collect();
        let want: Vec<_> = expected
            .iter()
            .map(|(what, _, name)| (*what, (name.to_string(), name.to_string())))
            .collect();
        assert_eq!(got, want);
    }
}

#[test]
fn a_label_that_arrives_or_changes_later_renames_its_control() {
    let mut doc = new_doc();
    unsafe {
        let root = doc.root;
        let input = el(&mut doc, root, Tag::TextInput, &[("id", "late")], None);
        doc.commit(390.0, 844.0);
        assert_eq!(names(&doc, input), (String::new(), String::new()));

        // The label mounts in a later commit.
        let label = el(&mut doc, root, Tag::Text, &[("for", "late")], None);
        let t = text(&mut doc, label, "Email");
        doc.commit(390.0, 844.0);
        assert_eq!(names(&doc, input), ("Email".into(), "Email".into()));

        // Its text changes.
        doc.set_text(t, "Work email");
        doc.commit(390.0, 844.0);
        assert_eq!(
            names(&doc, input),
            ("Work email".into(), "Work email".into())
        );

        // It points elsewhere.
        doc.set_attr(label, "for", Some("other"));
        doc.commit(390.0, 844.0);
        assert_eq!(names(&doc, input), (String::new(), String::new()));

        // A control already on screen moves into a label.
        let button = el(
            &mut doc,
            root,
            Tag::Switch,
            &[("role", "checkbox"), ("aria-checked", "false")],
            None,
        );
        doc.commit(390.0, 844.0);
        let wrap = el(&mut doc, root, Tag::Text, &[], None);
        doc.insert_node(wrap, button, std::ptr::null_mut());
        text(&mut doc, wrap, "Remember me");
        doc.commit(390.0, 844.0);
        assert_eq!(
            names(&doc, button),
            ("Remember me".into(), "Remember me".into())
        );

        // The label goes away.
        doc.set_attr(label, "for", Some("late"));
        doc.commit(390.0, 844.0);
        assert_eq!(
            names(&doc, input),
            ("Work email".into(), "Work email".into())
        );
        doc.remove_node(root, label);
        doc.commit(390.0, 844.0);
        assert_eq!(names(&doc, input), (String::new(), String::new()));
    }
}

/// Chromium names nothing from a hidden label and renames the control once the label shows (a
/// Radix Popover's content mounts hidden until Popper places it): `<div style="display:none">
/// <label for=c>Later</label></div><input id=c>` is "" and then "Later" after the div shows.
#[test]
fn a_label_that_shows_or_hides_renames_its_control() {
    let mut doc = new_doc();
    unsafe {
        doc.load_stylesheet(".gone { display: none; }");
        let root = doc.root;
        let wrap = el(&mut doc, root, Tag::View, &[("class", "gone")], None);
        el(&mut doc, wrap, Tag::Text, &[("for", "c")], Some("Later"));
        let input = el(&mut doc, root, Tag::TextInput, &[("id", "c")], None);
        doc.commit(390.0, 844.0);
        assert_eq!(names(&doc, input), (String::new(), String::new()));

        doc.set_class_list(wrap, "");
        doc.commit(390.0, 844.0);
        assert_eq!(names(&doc, input), ("Later".into(), "Later".into()));

        doc.set_class_list(wrap, "gone");
        doc.commit(390.0, 844.0);
        assert_eq!(names(&doc, input), (String::new(), String::new()));
    }
}

/// Chromium 159: the spaces of a name that comes from elsewhere. The control inside its own label and each further
/// label or id stand apart; the parts of one line do not.
#[test]
fn a_label_keeps_the_words_of_its_line_and_stands_apart_from_the_next_one() {
    let mut doc = new_doc();
    unsafe {
        let root = doc.root;
        // <label><input type=checkbox>un<b>believ</b>able</label>
        let l = el(&mut doc, root, Tag::Text, &[], None);
        let divided = el(&mut doc, l, Tag::Switch, &[], None);
        for part in ["un", "believ", "able"] {
            text(&mut doc, l, part);
        }
        // <label>Allow<input type=checkbox>mail</label>
        let l = el(&mut doc, root, Tag::Text, &[], None);
        text(&mut doc, l, "Allow");
        let between = el(&mut doc, l, Tag::Switch, &[], None);
        text(&mut doc, l, "mail");
        // <label for=q>A<b>b</b></label><label for=q>C</label><input id=q>
        let l = el(&mut doc, root, Tag::Text, &[("for", "q")], None);
        text(&mut doc, l, "A");
        text(&mut doc, l, "b");
        el(&mut doc, root, Tag::Text, &[("for", "q")], Some("C"));
        let two = el(&mut doc, root, Tag::TextInput, &[("id", "q")], None);
        // <span id=a1>A<b>b</b></span><span id=a2>C</span><div role=group aria-labelledby="a1 a2">
        let first = text(&mut doc, root, "");
        doc.set_attr(first, "id", Some("a1"));
        text(&mut doc, first, "A");
        text(&mut doc, first, "b");
        let second = text(&mut doc, root, "C");
        doc.set_attr(second, "id", Some("a2"));
        let by = el(&mut doc, root, Tag::View, &[("role", "group"), ("aria-labelledby", "a1 a2")], None);
        doc.commit(390.0, 844.0);

        let got = [divided, between, two, by].map(|n| names(&doc, n));
        let want = ["unbelievable", "Allow mail", "Ab C", "Ab C"].map(|name| (name.to_string(), name.to_string()));
        assert_eq!(got, want);
    }
}
