//! `.on .b::before { content: none }`: what one text says and draws, with `on` on the page or on a box, from the start or later.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{a11y::compute_applied_a11y, node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn say(d: &MockDoc, t: *mut Node) -> String {
    let boxes: Vec<_> = (&(*t).children).iter().map(|&c| format!("{:?} {:?}", (*c).generated, (*c).text)).collect();
    let drawn = |n: *mut Node| d.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.text_runs.as_ref()).map(|t| t.runs.iter().map(|r| r.text.clone()).collect::<Vec<_>>());
    format!("name {:?}, told {:?}, boxes {boxes:?}, drawn {:?}", compute_applied_a11y(t).label, d.host.views.get(&MockViewId((*t).view as usize)).and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone()), drawn(t))
}
#[test]
fn rv_on() { unsafe {
    for css in [".b::before{content:'B'}.on .b::before{content:none}", ".b::before{content:'B'}.d::after{content:''}.on .b::before{content:none}", ".fb{width:200px;height:20px}.gn{display:none}.b::before{content:'B'}.d::after{content:''}.on .b::before{content:none}"] {
    for role in [None, Some("button"), Some("group")] { for class in ["b", "b d", "fb b"] { for place in ["page", "box"] { for when in ["before the text", "at the start", "later", "later, then off"] {
        let mut d = mock_doc(); d.load_stylesheet(css); let root = d.root;
        let outer = if place == "page" { root } else { let v = d.create_node(Tag::View); d.insert_node(root, v, null_mut()); v };
        if when == "before the text" { d.set_attr(outer, "class", Some("on")); }
        let t = d.create_node(Tag::Text); d.set_attr(t, "role", role); d.set_class_list(t, class); _ = d.set_text(t, "w"); d.insert_node(outer, t, null_mut());
        if when == "at the start" { d.set_attr(outer, "class", Some("on")); }
        d.commit(320., 480.);
        if when.starts_with("later") { d.set_attr(outer, "class", Some("on")); d.commit(320., 480.); }
        if when == "later, then off" { d.set_attr(outer, "class", None); d.commit(320., 480.); }
        println!("ON sheet {} role {role:?} class {class:?} on the {place} {when}: {}", css.len(), say(&d, t));
    } } } }
    }
} }
