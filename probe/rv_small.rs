//! Review: the name of a field that a label names, when the label changes late in a commit. Not for merging.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".fi:focus-within .fa::after{content:'F'} .hide .hd{display:none} .box{container-type:inline-size;width:300px} .narrow{width:100px}
    .on .ca::after{content:'Q'} @container (max-width:200px){.on .ca::after{content:none}}";
unsafe fn add(d: &mut MockDoc, p: *mut Node, tag: Tag, class: &str, a: &[(&str, &str)], text: &str) -> *mut Node {
    let n = d.create_node(tag);
    d.set_class_list(n, class);
    for (k, v) in a { d.set_attr(n, k, Some(v)); }
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(p, n, null_mut());
    n
}
unsafe fn name(d: &MockDoc, n: *mut Node) -> String { d.host.views[&MockViewId((*n).view as usize)].a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default() }
unsafe fn page(outer: &str, inner: &str, sign: &str, focus: bool, text: &str) -> (Box<MockDoc>, [*mut Node; 4]) {
    let mut d = mock_doc();
    d.load_stylesheet(CSS);
    let root = d.root;
    let o = add(&mut d, root, Tag::View, outer, &[], "");
    let i = add(&mut d, o, Tag::View, inner, &[], "");
    let first = add(&mut d, i, Tag::TextInput, "hd", &[], "");
    let label = add(&mut d, i, Tag::Text, sign, &[("for", "f")], text);
    let field = add(&mut d, o, Tag::TextInput, "", &[("id", "f")], "");
    if focus { d.focus_node(first, false); }
    d.commit(320., 480.);
    (d, [o, i, label, field])
}
#[test]
fn a_field_follows_its_label_when_the_focus_goes() { unsafe {
    let (mut d, [o, i, _, field]) = page("", "fi", "fa", false, "Name");
    let first = (&(*i).children)[0];
    d.focus_node(first, false);
    d.commit(320., 480.);
    println!("FOCUS in: {:?}", name(&d, field));
    d.set_class_list(o, "hide");
    d.commit(320., 480.);
    let now = name(&d, field);
    d.commit(320., 480.);
    println!("FOCUS gone: {now:?}, after an empty commit {:?}, a new page {:?}", name(&d, field), { let (f, n) = page("hide", "fi", "fa", false, "Name"); name(&f, n[3]) });
    assert_eq!(now, "Name");
} }
#[test]
fn a_field_follows_its_label_in_a_container() { unsafe {
    let (mut d, [o, i, _, field]) = page("", "box", "ca", false, "Name");
    d.set_class_list(o, "on");
    d.commit(320., 480.);
    println!("CONTAINER wide: {:?}", name(&d, field));
    d.set_class_list(i, "box narrow");
    d.commit(320., 480.);
    let now = name(&d, field);
    d.commit(320., 480.);
    println!("CONTAINER narrow: {now:?}, after an empty commit {:?}, a new page {:?}", name(&d, field), { let (f, n) = page("on", "box narrow", "ca", false, "Name"); name(&f, n[3]) });
    assert_eq!(now, "Name");
} }
#[test]
fn a_field_follows_the_own_text_of_its_label() { unsafe {
    for sign in ["", "on fa"] {
        let (mut d, [_, _, label, field]) = page("", "", sign, false, "Name");
        d.set_text(label, "Other");
        d.commit(320., 480.);
        println!("TEXT `{sign}`: {:?}", name(&d, field));
    }
    let (mut d, [_, _, label, field]) = page("", "", "", false, "Name");
    d.set_text(label, "Other");
    d.commit(320., 480.);
    assert_eq!(name(&d, field), "Other");
} }
