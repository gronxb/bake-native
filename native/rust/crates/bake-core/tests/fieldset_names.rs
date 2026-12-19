//! A `<fieldset>` is a `group` named by its first `<legend>` child, as in Chromium (HTML-AAM:
//! fieldset → role group, accessible name from the first child legend element; `aria-label` and
//! `aria-labelledby` win). Expected roles and names come from Chromium 159's accessibility tree
//! (CDP `Accessibility.getFullAXTree` through Playwright) of the same markup. Both the tree hosts
//! apply (`applied.a11y`, what UIKit and Android read) and the semantic snapshot (`a11y_snapshot`,
//! what the desktop hosts and the parity checks read) must carry them.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::a11y::{AxNodeSnapshot, AxRole};
mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;

fn legend() -> Tag {
    Tag::from_name("legend").expect("the core has a <legend> tag")
}

fn new_doc() -> Box<Doc> {
    let mut doc = mock_doc();
    unsafe { doc.load_stylesheet(".none { display: none; }") };
    doc
}

unsafe fn el(doc: &mut Doc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)], text: Option<&str>) -> *mut Node {
    let n = doc.create_node(tag);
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

fn find<'a>(n: &'a AxNodeSnapshot, key: u64) -> Option<&'a AxNodeSnapshot> {
    if n.node_key == key {
        return Some(n);
    }
    n.children.iter().find_map(|c| find(c, key))
}

/// (applied role, applied name, snapshot role, snapshot name) of `node`.
unsafe fn group(doc: &Doc, node: *mut Node) -> (Option<u8>, String, Option<AxRole>, String) {
    let applied = (*node).applied.a11y.as_ref();
    let snap = doc.a11y_snapshot().expect("snapshot");
    let key = (node as usize as u64) & 0x0000_FFFF_FFFF_FFFF;
    let s = find(&snap, key);
    (
        applied.map(|a| a.role),
        applied.map(|a| a.label.clone()).unwrap_or_default(),
        s.map(|s| s.role),
        s.map(|s| s.label.clone()).unwrap_or_else(|| "<not in tree>".into()),
    )
}

#[track_caller]
unsafe fn assert_group(doc: &Doc, node: *mut Node, name: &str) {
    let g = AxRole::Group;
    assert_eq!(group(doc, node), (Some(g as u8), name.to_owned(), Some(g), name.to_owned()));
}

#[test]
fn a_fieldset_is_a_group_named_by_its_first_legend() {
    let mut doc = new_doc();
    unsafe {
        let root = doc.root;
        // <fieldset><legend>Profile</legend><input></fieldset> → group "Profile"
        let profile = el(&mut doc, root, Tag::Fieldset, &[], None);
        el(&mut doc, profile, legend(), &[], Some("Profile"));
        el(&mut doc, profile, Tag::Input, &[], None);
        // <fieldset aria-label=Al><legend>Leg</legend></fieldset> → group "Al"
        let labelled = el(&mut doc, root, Tag::Fieldset, &[("aria-label", "Al")], None);
        el(&mut doc, labelled, legend(), &[], Some("Leg"));
        // <span id=x>Lb</span><fieldset aria-labelledby=x><legend>Leg2</legend></fieldset> → "Lb"
        el(&mut doc, root, Tag::Span, &[("id", "x")], Some("Lb"));
        let by = el(&mut doc, root, Tag::Fieldset, &[("aria-labelledby", "x")], None);
        el(&mut doc, by, legend(), &[], Some("Leg2"));
        // <fieldset><legend></legend></fieldset> → group ""
        let empty = el(&mut doc, root, Tag::Fieldset, &[], None);
        el(&mut doc, empty, legend(), &[], None);
        // <fieldset><legend>A <b>bold</b> c</legend></fieldset> → "A bold c"
        let nested = el(&mut doc, root, Tag::Fieldset, &[], None);
        let l = el(&mut doc, nested, legend(), &[], Some("A "));
        el(&mut doc, l, Tag::Strong, &[], Some("bold"));
        el(&mut doc, l, Tag::Span, &[], Some(" c"));
        // <fieldset><div>a</div><legend>Leg</legend><legend>Two</legend></fieldset> → "Leg"
        let later = el(&mut doc, root, Tag::Fieldset, &[], None);
        el(&mut doc, later, Tag::Div, &[], Some("a"));
        el(&mut doc, later, legend(), &[], Some("Leg"));
        el(&mut doc, later, legend(), &[], Some("Two"));
        // <fieldset><legend style="display:none">One</legend><legend>Two</legend></fieldset> → ""
        let hidden = el(&mut doc, root, Tag::Fieldset, &[], None);
        el(&mut doc, hidden, legend(), &[("class", "none")], Some("One"));
        el(&mut doc, hidden, legend(), &[], Some("Two"));
        // <div><legend>Outside</legend></div>: a legend names no div.
        let div = el(&mut doc, root, Tag::Div, &[], None);
        el(&mut doc, div, legend(), &[], Some("Outside"));
        doc.commit(400.0, 600.0);

        assert_group(&doc, profile, "Profile");
        assert_group(&doc, labelled, "Al");
        assert_group(&doc, by, "Lb");
        assert_group(&doc, empty, "");
        assert_group(&doc, nested, "A bold c");
        assert_group(&doc, later, "Leg");
        assert_group(&doc, hidden, "");
        assert_ne!(group(&doc, div).2, Some(AxRole::Group));
    }
}

#[test]
fn a_legend_that_arrives_or_changes_later_renames_its_fieldset() {
    let mut doc = new_doc();
    unsafe {
        let root = doc.root;
        let fs = el(&mut doc, root, Tag::Fieldset, &[], None);
        let input = el(&mut doc, fs, Tag::Input, &[], None);
        doc.commit(400.0, 600.0);
        assert_group(&doc, fs, "");

        let l = doc.create_node(legend());
        let t = doc.create_node(Tag::Text);
        doc.set_text(t, "Profile");
        doc.insert_node(l, t, std::ptr::null_mut());
        doc.insert_node(fs, l, input);
        doc.commit(400.0, 600.0);
        assert_group(&doc, fs, "Profile");

        doc.set_text(t, "Account");
        doc.commit(400.0, 600.0);
        assert_group(&doc, fs, "Account");

        doc.set_attr(l, "class", Some("none"));
        doc.commit(400.0, 600.0);
        assert_group(&doc, fs, "");

        doc.set_attr(l, "class", Some(""));
        doc.commit(400.0, 600.0);
        assert_group(&doc, fs, "Account");

        doc.remove_node(fs, l);
        doc.commit(400.0, 600.0);
        assert_group(&doc, fs, "");
    }
}
