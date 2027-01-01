//! The cases of the review as tests of bake-core: copy to `native/rust/crates/bake-core/tests/`.
//! Run at the head 37e97458a7ae: the tree test passes, the other three fail (defects 1 and 3).
mod support;
use bake_core::a11y::AxNodeSnapshot;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// A Text with `text` in it: on the element, or in a child as the renderers do it for more than one string.
unsafe fn text(doc: &mut MockDoc, parent: *mut Node, classes: &str, role: Option<&str>, text: &str, in_child: bool) -> *mut Node {
    unsafe {
        let element = doc.create_node(Tag::Text);
        doc.set_class_list(element, classes);
        if let Some(role) = role { doc.set_attr(element, "role", Some(role)); }
        if in_child {
            let run = doc.create_node(Tag::Text);
            doc.set_attr(run, "data-bake-text", Some("1"));
            doc.set_text(run, text);
            doc.insert_node(element, run, null_mut());
        } else {
            doc.set_text(element, text);
        }
        doc.insert_node(parent, element, null_mut());
        element
    }
}
unsafe fn name(doc: &MockDoc, n: *mut Node) -> String {
    unsafe { doc.host.views[&MockViewId((*n).view as usize)].a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default() }
}
fn find(tree: &AxNodeSnapshot, key: u64) -> Option<&AxNodeSnapshot> {
    if tree.node_key == key { Some(tree) } else { tree.children.iter().find_map(|child| find(child, key)) }
}

/// Defect 1. Chromium: `word`. Parent: `word`. Head: `word *` in a row, `word*` with the absolute `::before`.
/// With the text on the element, the parent stops at SETUP: its name never has the sign.
unsafe fn sign_goes(in_child: bool) {
    const CSS: &str = ".row { display: flex; flex-direction: row; gap: 4px } .line::before { content: \"\"; position: absolute; width: 20px; height: 2px }
        .sign::after { content: \"*\" } .on .sign::after { content: \"\" }";
    for (classes, role) in [("row sign", "heading"), ("row sign", "button"), ("row sign", "link"), ("line sign", "checkbox")] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(CSS);
            let outer = doc.create_node(Tag::View);
            let root = doc.root;
            doc.insert_node(root, outer, null_mut());
            let element = text(&mut doc, outer, classes, Some(role), "word", in_child);
            doc.commit(400., 900.);
            assert_eq!(name(&doc, element).replace(' ', ""), "word*", "SETUP: {classes} {role}");
            doc.set_class_list(outer, "on");
            doc.commit(400., 900.);
            assert_eq!(name(&doc, element), "word", "{classes} {role}, text in a child: {in_child}");
        }
    }
}
#[test]
fn a_sign_that_gets_empty_leaves_the_name() { unsafe { sign_goes(false) } }
/// Fails at the parent too.
#[test]
fn a_sign_that_gets_empty_leaves_the_name_of_a_text_in_a_child() { unsafe { sign_goes(true) } }

/// Defect 2. Each of the three patches in `revert/` must make this red.
#[test]
fn the_tree_has_the_text_beside_a_sign_once() {
    const CSS: &str = ".empty::after { content: \"\" } .sign::after { content: \"*\" }";
    // With the line of the parent: label `word` (272), value `word` (297), text `word` (393).
    for (classes, role, label, value, own) in
        [("empty", None, "", "", ""), ("sign", Some("heading"), "word*", "", ""), ("empty", Some("radiogroup"), "", "", "")]
    {
        for in_child in [false, true] {
            unsafe {
                let mut doc = mock_doc();
                doc.load_stylesheet(CSS);
                let root = doc.root;
                let element = text(&mut doc, root, classes, role, "word", in_child);
                doc.commit(400., 900.);
                let tree = doc.a11y_snapshot().unwrap();
                let node = find(&tree, element as u64).unwrap();
                let got = (&*node.label.to_string(), &*node.value.to_string(), &*node.text.to_string()) == (label, value, own);
                assert!(got, "{classes} {role:?}, text in a child: {in_child}: {:?} {:?} {:?}", node.label, node.value, node.text);
            }
        }
    }
}

/// Defect 3. Chromium and the text in a child: `*word`. Parent and head with the text on the element: `word`.
#[test]
fn a_new_sign_inside_gives_the_outer_element_a_new_name() {
    for in_child in [true, false] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(".normal { white-space: normal } .sign::before { content: \"*\" }");
            let outer = doc.create_node(Tag::View);
            doc.set_attr(outer, "role", Some("heading"));
            let root = doc.root;
            doc.insert_node(root, outer, null_mut());
            let inner = text(&mut doc, outer, "", None, "word", in_child);
            doc.commit(400., 900.);
            doc.set_class_list(inner, "normal sign");
            doc.commit(400., 900.);
            assert_eq!(name(&doc, outer), "*word", "text in a child: {in_child}");
        }
    }
}
