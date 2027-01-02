//! A group outside takes its name from a text in a hidden list of 10 rows. The class of that text changes, four times: what the host
//! has for the name after each commit, what a new page has, and how many boxes the restyle visited.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn page(class: &str, words: &str, style: &str, born: bool) -> (Box<MockDoc>, *mut Node, *mut Node) {
    let mut d = mock_doc();
    d.set_stylesheet("a", ".gone { display: none } .p { color: black } .q::before { content: 'new ' } .r::before { content: 'last ' }");
    let root = d.root;
    let group = d.create_node(Tag::View); d.set_attr(group, "role", Some("group")); d.set_attr(group, "aria-labelledby", Some("t")); d.insert_node(root, group, null_mut());
    let list = d.create_node(Tag::View); d.insert_node(root, list, null_mut()); let mut named = null_mut();
    for i in 0..10 {
        let (row, text) = (d.create_node(Tag::View), d.create_node(Tag::Text));
        d.set_class_list(text, "p"); d.set_text(text, "text"); d.insert_node(row, text, null_mut()); d.insert_node(list, row, null_mut());
        if i == 3 { d.set_attr(text, "id", Some("t")); d.set_class_list(text, class); d.set_text(text, words); if !style.is_empty() { d.set_attr(text, "style", Some(style)); } named = text; }
    }
    if !born { d.commit(320., 480.); }
    d.set_class_list(list, "gone"); d.commit(320., 480.);
    (d, group, named)
}
unsafe fn name(d: &MockDoc, group: *mut Node) -> String { d.host.views[&MockViewId((*group).view as usize)].a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default() }
#[test]
fn rv_hear() { unsafe {
    let (mut looked, mut wrong) = (0, 0);
    for born in [false, true] { for what in ["class", "words", "style"] {
        let (mut d, group, named) = page("p", "text", "", born);
        for i in 0..4 {
            let (mut class, mut words, mut style) = ("p", "text", "");
            match what { "class" => class = ["q", "r", "p", "q"][i], "words" => words = ["one", "two", "three", "four"][i], _ => style = ["color: red", "color: blue", "color: green", "color: red"][i] }
            d.set_class_list(named, class); _ = d.set_text(named, words); if what == "style" { d.set_attr(named, "style", Some(style)); }
            let visited = d.commit(320., 480.).nodes_visited;
            let (new, other, _) = page(class, words, style, born);
            let (has, want) = (name(&d, group), name(&new, other)); looked += 1; wrong += usize::from(has != want);
            println!("HEAR never shown {born}, {what} {i}: the host has `{has}`, a new page `{want}`{}, {visited} boxes visited", if has == want { "" } else { "  WRONG" });
        }
    } }
    println!("HEAR wrong {wrong} of {looked}");
} }
