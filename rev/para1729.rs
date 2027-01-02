//! How often a paragraph with an inline box is sent when its line goes to another side. OLD=1: only numbers of older JavaScript.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::mock_doc;
#[test]
fn paragraph_moves() { unsafe {
    let mut all = vec![("ltr", 0., 2.), ("ltr", 1., 2.), ("rtl", 3., 1.), ("rtl", 0., 1.), ("rtl", 1., 2.)];
    if std::env::var("OLD").is_err() { all.extend([("rtl", 0.5, 0.25), ("rtl", 0.25, 0.5), ("rtl", 2.5, 2.25), ("ltr", 0.25, 2.5), ("ltr", 1., 2.25)]); }
    for (direction, from, to) in all { for by_class in [false, true] {
        let mut doc = mock_doc();
        doc.load_stylesheet(".rtl { direction: rtl } .ltr { direction: ltr } .p { width: 200px } .b { display: inline-block; width: 10px; height: 10px } .n0 { text-align: start } .n1 { text-align: center } .n2 { text-align: right } .n3 { text-align: justify } .n0_5 { text-align: left } .n0_25 { text-align: start } .n2_5 { text-align: right } .n2_25 { text-align: end }");
        let root = doc.root;
        let (parent, paragraph) = (doc.create_node(Tag::View), doc.create_node(Tag::Text));
        let class = |n: f64| format!("p {direction} n{}", n.to_string().replace('.', "_"));
        doc.set_class_list(parent, &if by_class { class(from) } else { format!("p {direction}") });
        doc.insert_node(root, parent, null_mut());
        doc.set_class_list(paragraph, "p"); doc.insert_node(parent, paragraph, null_mut());
        let mut parts = vec![];
        for (class, text) in [("", "words"), ("b", "x")] { let n = doc.create_node(Tag::Text); doc.set_class_list(n, class); doc.set_text(n, text); doc.insert_node(paragraph, n, null_mut()); parts.push(n); }
        if !by_class { doc.set_style(parent, StyleKey::TextAlign, from, UNIT_POINT); }
        doc.commit(400., 400.);
        let before = doc.node_rect(parts[1]).x;
        doc.host.calls.clear();
        if by_class { doc.set_class_list(parent, &class(to)); } else { doc.set_style(parent, StyleKey::TextAlign, to, UNIT_POINT); }
        doc.commit(400., 400.);
        let view = MockViewId((*paragraph).view as usize);
        let sent = doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { view: v, .. } if *v == view)).count();
        println!("PARA {direction} {from} to {to} by {}: box {} to {}, paragraph sent {sent}, calls {}", if by_class { "class" } else { "style" }, before, doc.node_rect(parts[1]).x, doc.host.calls.len());
    } }
} }
