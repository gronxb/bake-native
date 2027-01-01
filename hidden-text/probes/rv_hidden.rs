//! Step 1 of the review of #1728: a text changes while it, its box, or its part of a paragraph is `display: none`,
//! then it shows. Compares what the mock host has with a page built new in the same state.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{baked::{encode_baked_from_doc, load_baked}, node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::{collections::BTreeMap, ptr::null_mut};
use support::{MockDoc, mock_doc};

const CSS: &str = ".m { font-family: Mono } .s { font-synthesis: none } .w { white-space: pre } .p { white-space: pre } \
    .z { tab-size: 2 } .k { word-break: break-all }";
const OFF: &str = ".t { display: none }";
const ON: &str = ".t { display: block }";
const NARROW: f32 = 240.;
const WIDE: f32 = 320.;

/// The element that hides. The text that changes is in it, or is it.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Shape { Text, Box, Paragraph, Part }
#[derive(Clone, Copy, Debug, PartialEq)]
enum Way { Width, SheetAdded, SheetReplaced, OwnClass, ClassAbove }

#[derive(Clone, PartialEq)]
struct State { shape: Shape, width: f32, app: String, extra: String, page: String, hider: String, text: String }

unsafe fn add(d: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let n = d.create_node(tag);
    d.set_class_list(n, class);
    if class.is_empty() { d.set_attr(n, "data-bake-text", Some("")); }
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(parent, n, null_mut());
    n
}
unsafe fn fill(d: &mut MockDoc, s: &State) {
    let root = d.root;
    let page = add(d, root, Tag::View, &s.page, "");
    match s.shape {
        Shape::Text => { add(d, page, Tag::Text, &s.hider, &s.text); }
        Shape::Box => { let b = add(d, page, Tag::View, &s.hider, ""); add(d, b, Tag::Text, "", &s.text); }
        Shape::Paragraph => { let p = add(d, page, Tag::Text, &s.hider, ""); add(d, p, Tag::Text, "", &s.text); let q = add(d, p, Tag::Text, "q", ""); add(d, q, Tag::Text, "", "tail"); }
        Shape::Part => { let p = add(d, page, Tag::Text, "line", ""); add(d, p, Tag::Text, "", "head "); let q = add(d, p, Tag::Text, &s.hider, ""); add(d, q, Tag::Text, "", &s.text); }
    }
}
unsafe fn kid(n: *mut Node, i: usize) -> *mut Node { (&(*n).children)[i] }
/// (page, the element that hides, the text that changes)
unsafe fn nodes(d: &MockDoc, shape: Shape) -> [*mut Node; 3] {
    let page = kid(d.root, 0);
    let first = kid(page, 0);
    match shape { Shape::Text => [page, first, first], Shape::Box | Shape::Paragraph => [page, first, kid(first, 0)], Shape::Part => { let q = kid(first, 1); [page, q, kid(q, 0)] } }
}
unsafe fn build(s: &State, baked: bool) -> Box<MockDoc> {
    let new = || { let mut d = mock_doc(); d.styled_measure = Some(|_, f, t, size, _, _, _, width, _, _| {
        let all = t.chars().count() as f32 * size * if f.iter().any(|f| f == "Mono") { 0.75 } else { 0.5 };
        Some((all.min(width), (all / width.max(1.)).ceil().max(1.) * size * 1.25)) }); d };
    let mut d = new();
    if baked {
        let mut source = new();
        fill(&mut source, s);
        let bytes = encode_baked_from_doc(&source, &format!("{}\n{}", s.app, s.extra), 0, 0, s.width, 480.);
        load_baked(&mut d, &bytes, None).unwrap();
        d.commit(s.width, 480.);
        // As at each start: JavaScript registers the same CSS under its own keys.
    }
    d.set_stylesheet("app.css", &s.app);
    d.set_stylesheet("extra.css", &s.extra);
    if !baked { fill(&mut d, s); }
    d.commit(s.width, 480.);
    d
}
unsafe fn go(d: &mut MockDoc, old: &State, new: &State) -> usize {
    let [page, hider, text] = nodes(d, new.shape);
    d.host.calls.clear();
    if old.app != new.app { d.set_stylesheet("app.css", &new.app); }
    if old.extra != new.extra { d.set_stylesheet("extra.css", &new.extra); }
    if old.page != new.page { d.set_class_list(page, &new.page); }
    if old.hider != new.hider { d.set_class_list(hider, &new.hider); }
    if old.text != new.text { d.set_text(text, &new.text); }
    d.commit(new.width, 480.);
    d.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count()
}
/// What the host has for each text that shows, without the insets and the frame.
unsafe fn has(d: &MockDoc) -> Vec<String> {
    let mut out = vec![];
    unsafe fn walk(d: &MockDoc, n: *mut Node, out: &mut Vec<String>) {
        let node = &*n;
        if !node.is_root && (!node.view_attached || node.view.is_null()) { return; }
        if node.kind == Tag::Text && let Some(r) = d.host.views.get(&MockViewId(node.view as usize)).and_then(|v| v.text_runs.as_ref()) {
            // A restored paragraph has empty runs for its elements. They draw nothing.
            out.push(r.runs.iter().filter(|r| !r.text.is_empty()).map(|r| format!("{:?}/{}/syn{}/join{}", r.text, r.font_family, r.synthesis, r.joins_previous)).collect::<Vec<_>>().join("+"));
        }
        for &c in &node.children { walk(d, c, out); }
    }
    walk(d, d.root, &mut out);
    out
}
fn hide(s: &mut State, way: Way, off: bool) {
    match way {
        Way::Width => s.width = if off { NARROW } else { WIDE },
        Way::SheetAdded => s.extra = if off { OFF.into() } else { String::new() },
        Way::SheetReplaced => s.app = if off { format!("{CSS} {OFF}") } else { CSS.into() },
        Way::OwnClass => s.hider = if off { format!("{} off", s.hider) } else { s.hider.replace(" off", "") },
        Way::ClassAbove => s.page = if off { format!("{} above", s.page) } else { s.page.replace(" above", "") },
    }
}
const CHANGES: [&str; 9] = ["nothing", "text", "text twice", "family", "font-synthesis", "white-space", "tab-size", "word-break", "family of the page"];
fn change(s: &State, what: &str) -> Vec<State> {
    let mut a = s.clone();
    let class = |c: &str| { let mut a = s.clone(); a.hider += c; vec![a] };
    match what {
        "nothing" => vec![],
        "text" => { a.text = "new words".into(); vec![a] }
        "text twice" => { a.text = "middle".into(); let mut b = a.clone(); b.text = "new words".into(); vec![a, b] }
        "family" => class(" m"), "font-synthesis" => class(" s"), "white-space" => class(" w"), "tab-size" => class(" z"), "word-break" => class(" k"),
        _ => { a.page += " m"; vec![a] }
    }
}

#[test]
fn rv_hidden() {
    let mut table: BTreeMap<(String, String), String> = BTreeMap::new();
    let (mut wrong, mut blind, mut all) = (0, 0, 0);
    unsafe {
        for shape in [Shape::Text, Shape::Box, Shape::Paragraph, Shape::Part] { for way in [Way::Width, Way::SheetAdded, Way::SheetReplaced, Way::OwnClass, Way::ClassAbove] {
            for before in [true, false] { for baked in [false, true] { for what in CHANGES {
                let app = match way { Way::Width => format!("{CSS} @media (max-width: 300px) {{ {OFF} }}"), Way::OwnClass => format!("{CSS} .off {{ display: none }}"), Way::ClassAbove => format!("{CSS} .above .t {{ display: none }}"), _ => CSS.into() };
                let mut s = State { shape, width: WIDE, app, extra: String::new(), page: "page".into(), hider: if what == "tab-size" { "t p" } else { "t" }.into(), text: "old\twords  here".into() };
                let untouched = has(&build(&s, false));
                let mut d;
                if before { d = build(&s, baked); let old = s.clone(); hide(&mut s, way, true); go(&mut d, &old, &s); }
                else { hide(&mut s, way, true); d = build(&s, baked); }
                let hidden = has(&d);
                assert!(hidden.len() == usize::from(shape == Shape::Part), "SETUP: {shape:?} {way:?} must hide, shows {hidden:?}");
                for next in change(&s, what) { go(&mut d, &s, &next); s = next; }
                let old = s.clone(); hide(&mut s, way, false);
                // The stylesheet of a `.baked` file stays, so there a later rule shows the text.
                if baked && !before { match way { Way::SheetAdded => s.extra = ON.into(), Way::SheetReplaced => s.app = format!("{CSS} {ON}"), _ => {} } }
                let sent = go(&mut d, &old, &s);
                let (now, want) = (has(&d), has(&build(&s, false)));
                assert_eq!(now.len(), 1, "SETUP: one text shows");
                // The wrong state lasts: one more restyle of the page, by another height.
                d.commit(s.width, 500.); 
                let later = has(&d);
                let sees = want != untouched;
                all += 1;
                let verdict = if now != want { wrong += 1; if later == want { "WRONG, right later" } else { "WRONG" } } else if !sees && what != "nothing" { blind += 1; "no difference to see" } else { "right" };
                println!("HIDDEN {shape:?} | {way:?} | {} | {} | {what} | sent {sent} | {verdict}{}", if before { "shown before" } else { "never shown" }, if baked { "restored" } else { "script" }, if now != want { format!(" | host {now:?} | new page {want:?}") } else { String::new() });
                let cell = table.entry((format!("{shape:?} {way:?} {}", if before { "before" } else { "never" }), what.into())).or_default();
                cell.push(match verdict { "right" => 'r', "WRONG" => 'W', "WRONG, right later" => 'w', _ => '-' });
            } } }
        } }
    }
    println!("TABLE each cell: script, restored. r right, W wrong and stays after another height, w wrong once, - the new page looks as before the change");
    println!("TABLE {:36}{}", "", CHANGES.map(|c| format!("{c:>20}")).concat());
    let mut rows: Vec<_> = table.keys().map(|k| k.0.clone()).collect(); rows.dedup();
    for row in rows { println!("TABLE {row:36}{}", CHANGES.map(|c| format!("{:>20}", table[&(row.clone(), c.to_string())])).concat()); }
    println!("TOTAL {all} cases, {wrong} wrong, {blind} without a difference to see");
}
