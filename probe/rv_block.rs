//! A part with `display: block` in a text, without any container query: lines and size. Prints only. Letters of 6px, lines of 20px.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn add(d: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let n = d.create_node(tag);
    if class.is_empty() { d.set_attr(n, "data-bake-text", Some("")); } else { d.set_class_list(n, class); }
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(parent, n, null_mut());
    n
}
#[test]
fn rv_block() { unsafe {
    let long = ["Some words ".repeat(6), "and a link ".repeat(6), " after it".repeat(8)];
    let l = [long[0].as_str(), long[1].as_str(), long[2].as_str()];
    // A text that starts with `#` stands in a block part.
    let cases: Vec<(&str, Vec<&str>)> = vec![("before and after", vec!["Some words ", "#and a link", " after it"]), ("only before", vec!["Some words ", "#and a link"]), ("only after", vec!["#and a link", " after it"]), ("no text around", vec!["#and a link"]), ("two in a row, text around", vec!["Some words ", "#one", "#two", " after it"]), ("two in a row, no text around", vec!["#one", "#two"]), ("a space between two", vec!["#one", " ", "#two"]), ("an empty one between texts", vec!["Some words ", "#", " after it"])];
    for flex in [false, true] { for (k, name) in cases.iter().map(|c| c.0).chain(["long texts"]).enumerate() {
        let mut d = mock_doc();
        d.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| {
            let letter = size * 1229. / 2048.;
            let (mut lines, mut widest) = (0, 0f32);
            for hard in text.split('\n') { let (mut at, mut count) = (0f32, 1); for word in hard.split_inclusive(' ') { let ink = word.trim_end_matches(' ').chars().count() as f32 * letter; if at > 0. && at + ink > width + 0.02 { count += 1; at = 0.; } widest = widest.max(at + ink); at += word.chars().count() as f32 * letter; } lines += count; }
            Some((widest, lines as f32 * 20.))
        });
        d.set_stylesheet("a", &format!(".page {{ width: 320px; {} }} .p {{ display: block; font-size: 10px; line-height: 20px }} .block {{ display: block }}", if flex { "display: flex" } else { "display: block" }));
        let root = d.root;
        let page = add(&mut d, root, Tag::View, "page", "");
        let p = add(&mut d, page, Tag::Text, "p", "");
        if k < cases.len() { for part in &cases[k].1 { match part.strip_prefix('#') { Some(t) => { let b = add(&mut d, p, Tag::Text, "block", ""); if !t.is_empty() { add(&mut d, b, Tag::Text, "", t); } } None => { add(&mut d, p, Tag::Text, "", part); } } } }
        else { add(&mut d, p, Tag::Text, "", l[0]); let b = add(&mut d, p, Tag::Text, "block", ""); add(&mut d, b, Tag::Text, "", l[1]); add(&mut d, p, Tag::Text, "", l[2]); }
        d.commit(320., 480.);
        let f = (*p).applied.frame.unwrap();
        let runs = d.host.views.get(&MockViewId((*p).view as usize)).and_then(|v| v.text_runs.as_ref()).map(|r| r.runs.iter().map(|r| r.text.clone()).collect::<Vec<_>>());
        println!("BLOCK {} | {name} | lines {} | size {:.1}x{} | {:.90}", if flex { "flex" } else { "div" }, (f.h / 20.).round(), f.w, f.h, format!("{runs:?}"));
    } }
} }
