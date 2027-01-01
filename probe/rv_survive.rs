//! Inputs for two marks of `follow_box`: the one-line width that a text kept from its old font, and a layout that nothing else asks
//! for. Each case: what the host has on the live page against a page built new in the same state. Prints only.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
#[derive(Clone, Copy, Debug, PartialEq)]
enum State { None, Hover, Active, Focus, Class }
unsafe fn page(css: &str, wrap: bool, text: &str, state: State) -> (Box<MockDoc>, *mut Node, *mut Node) {
    let mut d = mock_doc();
    d.styled_measure = Some(|_, families, text, size, _, _, _, width, _, _| {
        let letter = size * match families.first().map(String::as_str) { Some("Mono") => 0.75, Some("Own") => 1.2, Some("Thin") => 0.3, _ => 0.5 };
        let all = text.chars().count() as f32 * letter;
        Some((all.min(width), (all / width).ceil().max(1.) * size * 1.25))
    });
    d.set_stylesheet("a", css);
    let root = d.root;
    let mut add = |parent, tag, class: &str| { let n = d.create_node(tag); d.set_class_list(n, class); d.insert_node(parent, n, null_mut()); n };
    let outer = add(root, Tag::View, "outer");
    let a = add(outer, Tag::View, "a");
    let at = if wrap { add(a, Tag::View, "in") } else { a };
    let t = add(at, Tag::Text, "");
    d.set_attr(t, "data-bake-text", Some("")); d.set_text(t, text);
    set(&mut d, a, state);
    d.commit(320., 480.);
    (d, a, t)
}
unsafe fn set(d: &mut MockDoc, a: *mut Node, state: State) {
    let on = |s| if state == s { a } else { null_mut() };
    d.input.set_hover(on(State::Hover)); d.input.set_active(on(State::Active));
    if state == State::Focus { d.focus_node(a, false); }
    d.set_class_list(a, if state == State::Class { "a on" } else { "a" });
}
unsafe fn told(d: &MockDoc, a: *mut Node, t: *mut Node) -> String {
    let v = &d.host.views[&MockViewId((*t).view as usize)]; let b = &d.host.views[&MockViewId((*a).view as usize)];
    format!("box {:?} text {:?} {:?}", b.frame, v.frame, v.text_runs)
}
#[test]
fn rv_survive() { unsafe {
    let (mut bad, mut all) = (0, 0);
    for (state, sel) in [(State::Hover, ".a:hover"), (State::Active, ".a:active"), (State::Focus, ".a:focus"), (State::Class, ".a.on")] {
        for (from, to) in [("Thin", "Own"), ("Own", "Thin"), ("Mono", "Own")] { for spacing in ["", "letter-spacing: 1px;"] { for text in ["some words here", " a b "] { for wrap in [false, true] {
            for (kind, a, b) in [("width of its words", "width: max-content;", ""), ("block", "width: 100px;", ""), ("fixed", "width: 100px; height: 30px;", ""), ("grid with fixed tracks", "display: grid; grid-template-columns: 100px; grid-template-rows: 30px;", ""), ("block, then such a grid", "display: block; width: 100px;", "display: grid; grid-template-columns: 100px; grid-template-rows: 30px;"), ("flex, then such a grid", "display: flex; width: 100px;", "display: grid; grid-template-columns: 100px; grid-template-rows: 30px;"), ("flex with a full size item", "display: flex; width: 100px; height: 30px;", "")] {
                let place = if wrap { ".in" } else { ".a" };
                let css = format!("{place} {{ {a} }} .a {{ font-family: {from}; {spacing} }} {sel} {{ font-family: {to} }} {}", if b.is_empty() { String::new() } else if wrap { format!("{sel} .in {{ {b} }}") } else { format!("{sel} {{ {b} }}") });
                let (mut d, x, t) = page(&css, wrap, text, State::None);
                let (n, nx, nt) = page(&css, wrap, text, state);
                let old = told(&d, x, t);
                set(&mut d, x, state); d.commit(320., 480.);
                let (now, new) = (told(&d, x, t), told(&n, nx, nt));
                all += 1;
                if now != new { bad += 1; if bad <= 12 { println!("SURVIVE BAD {state:?} {from} to {to}, {kind}, spacing {spacing:?}, {text:?}, inside {wrap}\n   before {old}\n   has    {now}\n   new    {new}"); } }
            }
        } } } }
    }
    println!("SURVIVE-TOTAL {bad} of {all} differ from a new page");
} }
