//! Containers in rows: the width of each against that of Chromium. RV_ROWS: the file of the cases.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn add(d: &mut MockDoc, parent: *mut Node, kind: &str, class: &str, style: &str, text: &str) -> *mut Node {
    let n = d.create_node(if kind == "v" { Tag::View } else { Tag::Text }); d.set_class_list(n, class); if !style.is_empty() { d.set_attr(n, "style", Some(style)); } d.insert_node(parent, n, null_mut());
    if !text.is_empty() { let r = d.create_node(Tag::Text); d.set_attr(r, "data-bake-text", Some("")); d.set_text(r, text); d.insert_node(n, r, null_mut()); } n
}
#[test]
fn rv_row() { unsafe {
    let Ok(file) = std::env::var("RV_ROWS") else { return };
    for (i, line) in std::fs::read_to_string(file).unwrap().lines().enumerate() {
        let c: Vec<_> = line.split('|').collect(); let [kind, inside, beside, row, own, _, _, ref more @ ..] = c[..] else { panic!() };
        let mut d = mock_doc();
        // Styles in a sheet, so a row of a text says its direction only where the case does.
        d.set_stylesheet("a", &format!("body {{ margin: 0 }} #root {{ display: block }} .out {{ display: block }} .row {{ {row} }} .own {{ {own} }} .b {{ display: block }} .box {{ display: block; width: 50px }} .shrink {{ display: block; width: 150px; flex-shrink: 3 }} .half {{ display: block; width: 150px; flex-shrink: .5 }} .in {{ display: block; width: 150px }} .image {{ display: block; width: 150px; height: 10px }} .slack {{ display: block; width: 150px; min-width: 0; height: 10px }} .image50 {{ display: block; width: 50px; height: 10px }} .c {{ container-type: inline-size }} @container (min-width: 1px) {{ .p {{ color: red }} }}"));
        let root = d.root; let out = add(&mut d, root, "v", "out", "", ""); let row = add(&mut d, out, kind, "row", "", "");
        match beside { "image50" | "image" | "slack" => { let n = d.create_node(Tag::Image); d.set_class_list(n, beside); d.insert_node(row, n, null_mut()); } "box" | "shrink" | "half" => { add(&mut d, row, kind, beside, "", ""); } "text" => { add(&mut d, row, "t", "", "", "beside"); } "long" => { add(&mut d, row, "t", "", "", "wwwwwwwwwwwwwwwwww"); } _ => {} }
        let c = if inside != "0" { let mut item = add(&mut d, row, kind, "own", "", ""); if inside == "2" { item = add(&mut d, item, kind, "in", "", ""); }
            match more.first().copied() { Some("image") => { let n = d.create_node(Tag::Image); d.set_class_list(n, "image"); d.insert_node(item, n, null_mut()); } Some("mixed") => { add(&mut d, item, "t", "", "", "wide words here"); let n = d.create_node(Tag::Image); d.set_class_list(n, "image50"); d.insert_node(item, n, null_mut()); add(&mut d, item, "t", "", "", "wwwwwwwwwwww"); } Some("longword") => { add(&mut d, item, "t", "", "", "wwwwwwwwwwwwwwwwwwww"); } _ => { add(&mut d, item, "t", "", "", "wide words here"); } } add(&mut d, item, kind, "c b", "", "some") } else { add(&mut d, row, kind, "c own", "", "some") };
        d.commit(320., 480.);
        println!("ROW {i} {}", (*c).container_size.map_or("none".into(), |(w, _)| w.to_string()));
    }
} }
