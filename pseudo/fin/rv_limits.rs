//! Prints the names of the known limits; asserts nothing.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, attrs: &[(&str, &str)], text: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    if !text.is_empty() { doc.set_text(node, text); }
    doc.insert_node(parent, node, null_mut());
    node
}
unsafe fn name(doc: &MockDoc, node: *mut Node) -> String {
    doc.host.views[&MockViewId((*node).view as usize)].a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default()
}
#[test]
fn limits() {
    for case in ["hidden elements", "shown elements", "value in a label", "labelledby in a label", "aria-hidden with a sign"] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("app.css", ".gone { display: none } .s::before { content: \"- \" } .s::after { content: \"*\" }");
            let root = doc.root;
            let class = match case { "hidden elements" => "gone", "aria-hidden with a sign" => "s", _ => "" };
            let text = match case { "aria-hidden with a sign" => "first", _ => "" };
            let l = add(&mut doc, root, Tag::Text, class, &[("id", "l"), ("for", "f")], text);
            match case {
                "hidden elements" | "shown elements" => { add(&mut doc, l, Tag::Text, "", &[], "Name"); add(&mut doc, l, Tag::Text, "", &[], "part"); }
                "aria-hidden with a sign" => doc.set_attr(l, "aria-hidden", Some("true")),
                _ => {
                    add(&mut doc, l, Tag::Text, "", &[("data-bake-text", "1")], "Wait ");
                    if case.starts_with("value") { add(&mut doc, l, Tag::TextInput, "", &[("value", "3")], ""); } else { add(&mut doc, l, Tag::Text, "", &[("aria-labelledby", "z")], "x"); }
                    add(&mut doc, l, Tag::Text, "", &[("data-bake-text", "1")], " minutes");
                }
            }
            let f = add(&mut doc, root, Tag::TextInput, "", &[("id", "f")], "");
            add(&mut doc, root, Tag::Text, "", &[("id", "z")], "long");
            let g = add(&mut doc, root, Tag::View, "", &[("role", "group"), ("aria-labelledby", "l")], "");
            doc.commit(320.0, 480.0);
            println!("LIMIT {case}: field {:?} group {:?}", name(&doc, f), name(&doc, g));
        }
    }
}

/// A box that is no container any more: a text that a container rule hid shows again.
#[test]
fn container() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_stylesheet("app.css", ".box { container-type: inline-size; width: 300px } @container (min-width: 200px) { .small { display: none } }");
        let root = doc.root;
        let outer = add(&mut doc, root, Tag::View, "box", &[], "");
        let text = add(&mut doc, outer, Tag::Text, "small", &[], "word");
        doc.commit(320.0, 480.0);
        let hidden = |text: *mut Node| (*text).computed.display == bake_core::tags::DISPLAY_NONE;
        let first = hidden(text);
        doc.set_class_list(outer, "");
        doc.commit(320.0, 480.0);
        println!("LIMIT container: the text is hidden in it {first}, after it is none {}", hidden(text));
    }
}

/// A field inside an element that gives a name, with a label of its own.
#[test]
fn field_with_a_label() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let group = add(&mut doc, root, Tag::View, "", &[("role", "group"), ("aria-labelledby", "a")], "");
        let named = add(&mut doc, root, Tag::View, "", &[("id", "a")], "");
        add(&mut doc, named, Tag::Text, "", &[], "x ");
        add(&mut doc, named, Tag::TextInput, "", &[("id", "f")], "");
        add(&mut doc, root, Tag::Text, "", &[("for", "f")], "two");
        doc.commit(320.0, 480.0);
        println!("LIMIT a field with a label inside: group {:?}", name(&doc, group));
    }
}
