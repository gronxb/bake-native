//! A font arrives and the host does not say so. Then a style sheet, a height, a safe area or a width comes. Is each text sent again,
//! and has each box the size of a page built new with the font? With `said` the host calls `invalidate_font_metrics` (the control).
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::{cell::Cell, ptr::null_mut};
use support::{MockDoc, mock_doc};
thread_local! { static HERE: Cell<bool> = const { Cell::new(false) }; }
const CSS: &str = ".page { padding-top: env(safe-area-inset-top); max-height: 100vh; font-family: Own, Mono } .grid { display: grid; width: max-content } .c { container-type: inline-size } .w { width: max-content }";
const QUERY: &str = " @container (min-width: 120px) { .p { color: blue } }";
unsafe fn page(css: &str) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut d = mock_doc();
    d.styled_measure = Some(|_, families, text, size, _, _, _, width, _, _| {
        let own = families.first().is_some_and(|f| f == "Own") && HERE.get();
        let letter = size * if own { 1. } else { 0.5 };
        let all = text.chars().count() as f32 * letter;
        Some((all.min(width), (all / width.max(letter)).ceil().max(1.) * size * 1.25))
    });
    d.set_stylesheet("app.css", css);
    let root = d.root;
    let mut all = vec![];
    let mut add = |d: &mut MockDoc, parent, tag, class: &str, text: &str| { let n = d.create_node(tag); d.set_class_list(n, class); if !text.is_empty() { d.set_text(n, text); } d.insert_node(parent, n, null_mut()); all.push(n); n };
    let g = add(&mut d, root, Tag::View, "page", "");
    add(&mut d, g, Tag::Text, "w", "some words");
    add(&mut d, g, Tag::Text, "", "a text in a block");
    // A paragraph with pieces, and one without: its word of a joined script goes over the edge of two texts.
    for (a, b) in [("some ", "words"), ("\u{645}\u{631}\u{62d}", "\u{628}\u{627}")] { let l = add(&mut d, g, Tag::Text, "w", ""); let x = add(&mut d, l, Tag::Text, "", a); d.set_attr(x, "data-bake-text", Some("")); let y = add(&mut d, l, Tag::Text, "part", ""); let z = add(&mut d, y, Tag::Text, "", b); d.set_attr(z, "data-bake-text", Some("")); }
    let grid = add(&mut d, g, Tag::View, "grid", "");
    add(&mut d, grid, Tag::Text, "side", "twelve chars");
    let c = add(&mut d, grid, Tag::View, "c", "");
    add(&mut d, c, Tag::Text, "p", "in it");
    (d, all)
}
unsafe fn boxes(d: &MockDoc, all: &[*mut Node]) -> Vec<String> { all.iter().map(|&n| format!("{:?}", (*n).applied.frame.map(|f| (f.w, f.h)))).collect() }
unsafe fn color(d: &MockDoc, n: *mut Node) -> String { d.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.text_runs.as_ref()).map_or("none".into(), |r| r.runs.iter().map(|r| format!("{:08x}", r.argb)).collect::<Vec<_>>().join("+")) }
#[test]
fn rv_font_late() { unsafe {
    type Op = fn(&mut MockDoc) -> (f32, f32);
    let ops: [(&str, Op); 6] = [("nothing", |_| (320., 480.)), ("same css", |d| unsafe { let css = format!("{CSS} .other {{ color: red }}"); d.set_stylesheet("m", &css); (320., 480.) }), ("height", |_| (320., 300.)), ("safe area", |d| unsafe { d.set_root_insets(7., 0., 7., 0.); (320., 480.) }), ("width", |_| (600., 480.)), ("pixel ratio", |d| unsafe { d.set_environment(false, 2., false, "en"); (320., 480.) })];
    for containers in [false, true] { for said in [false, true] { for (name, op) in ops {
        HERE.set(false);
        let css = if containers { format!("{CSS}{QUERY}") } else { CSS.into() };
        let (mut d, all) = page(&css); d.commit(320., 480.);
        HERE.set(true);
        if said { d.invalidate_font_metrics(); }
        d.host.calls.clear();
        let (w, h) = op(&mut d); d.commit(w, h);
        let sent = d.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count();
        // A text on the screen that was not sent after the font came. A host that looks for the font when it draws shows the right one.
        let old: Vec<usize> = (0..all.len()).filter(|&i| { let n = &*all[i]; n.kind == Tag::Text && n.view_attached && !n.view.is_null() && !d.host.calls.iter().any(|c| matches!(c, HostCall::SetText { view, .. } if *view == MockViewId(n.view as usize))) }).collect();
        let (mut e, new) = page(&css); op(&mut e); e.commit(w, h);
        let (a, b) = (boxes(&d, &all), boxes(&e, &new));
        let last = all.len() - 1;
        println!("LATE containers {containers} said {said} | {name} | sent {sent} | old letters on {old:?} | boxes wrong {} | answer of the container {} | {a:?}", a.iter().zip(&b).filter(|(x, y)| x != y).count(), if color(&d, all[last]) == color(&e, new[last]) { "right" } else { "WRONG" });
    } } }
} }
