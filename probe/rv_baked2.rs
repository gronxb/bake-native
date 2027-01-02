//! A page that opens from a baked file, and then one text is another one: what the host has for it.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{baked::{encode_baked_from_doc, load_baked}, node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".row { display: flex } .v { flex-direction: row } .box { container-type: inline-size } .grow { flex: 1 } .half { width: 50% } @container (min-width: 100px) { .plain { color: blue } }";
fn on(x: &str) -> bool { std::env::var(x).as_deref() == Ok("1") }
fn css() -> String { format!("{}{}", if on("MARGIN") { "body { margin: 0 } " } else { "" }, if on("LIMIT") { CSS.replace("100px", "200px") } else if on("PLAIN") { CSS.replace("container-type: inline-size", "left: auto").replace("@container (min-width: 100px) { .plain { color: blue } }", ".plain { color: blue }") } else { CSS.into() }) }
fn made() -> Box<MockDoc> { let mut d = mock_doc(); if on("LETTERS") { d.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| { let w = text.chars().count() as f32 * size * 0.6; Some((w.min(width), (w / width.max(1.)).ceil().max(1.) * size * 1.25)) }); } d }
unsafe fn add(d: &mut MockDoc, p: *mut Node, t: Tag, c: &str, x: &str) -> *mut Node { let n = d.create_node(t); d.set_class_list(n, c); if c.is_empty() { d.set_attr(n, "data-bake-text", Some("")); } if !x.is_empty() { d.set_text(n, x); } d.insert_node(p, n, null_mut()); n }
unsafe fn fill(d: &mut MockDoc, t: Tag, half: bool) { let r = d.root; let page = if on("WRAP") { add(d, r, Tag::View, "page", "") } else { r }; for i in 0..3 { let g = add(d, page, t, if t == Tag::View { "row v" } else { "row" }, ""); let w = add(d, g, Tag::Text, "t", ""); add(d, w, Tag::Text, "", &format!("some words {i} beside")); let b = add(d, g, t, if half { "box half" } else { "box grow" }, ""); let p = add(d, b, Tag::Text, "plain", ""); add(d, p, Tag::Text, "", "some plain words of a text"); } }
#[test]
fn rv_baked() { unsafe {
    for t in [Tag::View, Tag::Text] { for half in [false, true] { for baked in [false, true] {
        let mut d = made();
        if baked { let mut s = made(); fill(&mut s, t, half); let b = encode_baked_from_doc(&s, &css(), 0, 0, 320., 480.); load_baked(&mut d, &b, None).unwrap(); } else { d.set_stylesheet("a", &css()); fill(&mut d, t, half); }
        d.commit(320., 480.); d.commit(320., 480.); d.host.calls.clear();
        let mut n = if on("WRAP") { (&(*(&(*d.root).children)[0]).children)[1] } else { (&(*d.root).children)[1] }; while (*n).text.is_none() { n = (&(*n).children)[0]; }
        d.set_text(n, "another text"); d.commit(320., 480.);
        let mut seen = vec![]; let mut st = vec![bake_host::MockHostConfig::ROOT_ID]; while let Some(v) = st.pop().and_then(|i| d.host.views.get(&i)) { seen.push(v); st.extend(v.children.iter()); } let drawn: Vec<String> = seen.iter().filter_map(|v| v.text_runs.as_ref()).map(|r| r.runs.iter().map(|r| r.text.as_str()).collect::<String>()).collect();
        println!("BAKED {t:?} half {half} restored {baked}: calls {}, the new text is drawn {}, the old one still {}", d.host.calls.len(), drawn.iter().any(|x| x.contains("another")), drawn.iter().any(|x| x.contains("words 1")));
    } } }
} }
