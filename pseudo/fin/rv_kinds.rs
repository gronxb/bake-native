//! The name of the element with the role, for each state of the grid and after each change between two of them. Prints to RV_OUT.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::{fmt::Write, ptr::null_mut};
use support::{MockDoc, mock_doc};
const LOOKS: [&str; 8] = ["", "content: \"\"", "content: \"*\"", "content: \"+ +\"", "content: \"\"; position: absolute", "content: \"*\"; position: absolute", "content: \"*\"; display: flex", "content: \"*\"; visibility: hidden"];
unsafe fn page(css: &str, on_box: bool, role: &str, text: &str, child: bool, class: &str) -> (Box<MockDoc>, *mut Node, *mut Node) {
    let mut d: Box<MockDoc> = mock_doc().into();
    d.set_stylesheet("a", css);
    let (o, t, root) = (d.create_node(Tag::View), d.create_node(Tag::Text), d.root);
    d.set_class_list(o, class); d.set_class_list(t, text); d.set_attr(if on_box { o } else { t }, "role", Some(role));
    if child { let c = d.create_node(Tag::Text); d.set_attr(c, "data-bake-text", Some("1")); d.set_text(c, "word"); d.insert_node(t, c, null_mut()); } else { d.set_text(t, "word"); }
    d.insert_node(o, t, null_mut()); d.insert_node(root, o, null_mut()); d.commit(320., 480.);
    (d, o, if on_box { o } else { t })
}
unsafe fn name(d: &MockDoc, n: *mut Node) -> String { d.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone()).unwrap_or_default() }
#[test]
fn rv_kinds() { unsafe {
    let mut css = String::from(".fr { display: flex; flex-direction: row } .in { display: inline }");
    for (i, l) in LOOKS.iter().enumerate() { css += &format!(" .b{i} .x::before {{ {l} }} .a{i} .x::after {{ {l} }}"); }
    let mut out = String::new();
    for side in ["b", "a", "b2 a"] { for (on_box, role) in [(false, "heading"), (false, "button"), (true, "button"), (true, "heading")] { for text in ["x", "x fr", "x in"] { for child in [false, true] {
        let key = format!("{side}|{}|{role}|{text}|{}", on_box as u8, child as u8);
        for from in 0..8 {
            let (d, _, n) = page(&css, on_box, role, text, child, &format!("{side}{from}"));
            writeln!(out, "NEW\t{key}|{from}\t{}", name(&d, n)).unwrap();
            for to in 0..8 {
                let (mut d, o, n) = page(&css, on_box, role, text, child, &format!("{side}{from}"));
                for (step, at) in [(0, to), (1, from)] {
                    let had = name(&d, n); d.host.calls.clear(); d.set_class_list(o, &format!("{side}{at}")); d.commit(320., 480.);
                    let sent = d.host.calls.iter().filter(|c| matches!(c, HostCall::SetA11y { view, .. } if view.0 == (*n).view as usize)).count();
                    writeln!(out, "STEP\t{key}|{at}\t{}\t{from}>{to}#{step}\t{sent}\t{}", name(&d, n), (had != name(&d, n)) as u8).unwrap();
                }
            }
        }
    } } } }
    std::fs::write(std::env::var("RV_OUT").unwrap(), out).unwrap();
} }
