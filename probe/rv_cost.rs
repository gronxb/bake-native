#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::alloc::{GlobalAlloc, Layout, System};
use std::collections::BTreeMap;
use std::{cell::Cell, ptr::null_mut, time::Instant};
use support::{MockDoc, mock_doc};
struct Count;
thread_local! { static N: Cell<u64> = const { Cell::new(0) }; }
#[global_allocator]
static A: Count = Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { let _ = N.try_with(|n| n.set(n.get() + 1)); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
const PAGE: &str = ".page { padding-top: env(safe-area-inset-top) } .plain { max-height: 100vh } .red { color: red } .shade { text-shadow: 1px 1px red } .big { font-size: 20px } .clip { overflow: clip auto } .auto { overflow: auto } .gone { display: none }";
/// Only for the kinds with containers, so the others keep their sheets.
const BOXES: &str = ".box { container-type: inline-size } .grid { display: grid } .row { display: flex; flex-direction: row } .trow { display: flex } .grow { flex: 1 } .half { width: 50% } @container (min-width: 100px) { .plain { color: blue } .part { color: green } }";
fn boxes() -> String { if std::env::var("RV_NOC").is_ok() { BOXES.replace("container-type: inline-size", "left: auto").replace("@container (min-width: 100px) { .plain { color: blue } .part { color: green } }", ".plain { color: blue } .part { color: green }") } else { BOXES.into() } }
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let node = doc.create_node(tag); doc.set_class_list(node, class);
    if class.is_empty() { doc.set_attr(node, "data-bake-text", Some("")); }
    if !text.is_empty() { doc.set_text(node, text); }
    doc.insert_node(parent, node, null_mut()); node
}
fn k_text(kind: &str) -> bool { kind.contains("text row") }
unsafe fn fill(doc: &mut MockDoc, kind: &str) {
    let root = doc.root;
    let page = add(doc, root, Tag::View, "page auto", "");
    for i in 0..std::env::var("RV_COUNT").map_or(1000, |n| n.parse().unwrap()) { match if kind == "mixed" { ["plain", "holder", "line"][i % 3] } else { kind } {
        "plain" => { add(doc, page, Tag::Text, "plain", "some plain words of a text"); }
        "box with a text" => { let h = add(doc, page, Tag::View, "box", ""); add(doc, h, Tag::Text, "plain", "some plain words of a text"); }
        "grid in a box" => { let g = add(doc, page, Tag::View, "box grid", ""); add(doc, g, Tag::Text, "", &format!("some words {i} beside")); let b = add(doc, g, Tag::View, "box", ""); add(doc, b, Tag::Text, "plain", "some plain words of a text"); }
        "box in a row" | "wide box in a row" | "box in a text row" => { let t = if k_text(kind) { Tag::Text } else { Tag::View }; let g = add(doc, page, t, if k_text(kind) { "trow" } else { "row" }, ""); let w = add(doc, g, Tag::Text, "t", ""); add(doc, w, Tag::Text, "", &format!("some words {i} beside")); let b = add(doc, g, t, if kind.starts_with("wide") { "box half" } else { "box grow" }, ""); let p = add(doc, b, Tag::Text, "plain", ""); add(doc, p, Tag::Text, "", "some plain words of a text"); }
        "line in a box" => { let h = add(doc, page, Tag::View, "box", ""); let l = add(doc, h, Tag::Text, "line", ""); add(doc, l, Tag::Text, "", "un"); let p = add(doc, l, Tag::Text, "part", ""); add(doc, p, Tag::Text, "", "believ"); }
        "holder" => { let h = add(doc, page, Tag::View, "holder", ""); add(doc, h, Tag::Text, "", " words in a box "); }
        "fixed" => { let n = add(doc, page, Tag::Text, "plain", "fixed"); doc.set_attr(n, "style", Some("width: 200px; height: 20px; flex-shrink: 0")); }
        k => { let l = add(doc, page, Tag::Text, "line", ""); add(doc, l, Tag::Text, "", "un"); let p = add(doc, l, Tag::Text, "part", ""); add(doc, p, Tag::Text, "", "believ"); add(doc, l, Tag::Text, if k == "line with a hidden part" { "gone" } else { "last" }, "able words"); }
    } }
}
unsafe fn page(kind: &str, baked: bool) -> Box<MockDoc> {
    let mut doc = mock_doc();
    if baked { let mut s = mock_doc(); fill(&mut s, kind); let b = encode_baked_from_doc(&s, &if kind.contains("box") { format!("{PAGE} {}", boxes()) } else { PAGE.to_owned() }, 0, 0, 320., 480.); load_baked(&mut doc, &b, None).unwrap(); }
    else { doc.set_stylesheet("app.css", PAGE); if kind.contains("box") { doc.set_stylesheet("box.css", &boxes()); } fill(&mut doc, kind); }
    doc
}
fn calls(doc: &MockDoc) -> String {
    let mut m = BTreeMap::new();
    for c in &doc.host.calls { *m.entry(format!("{c:?}").split([' ', '{', '(']).next().unwrap().to_owned()).or_insert(0) += 1; }
    format!("{} {m:?}", doc.host.calls.len())
}
unsafe fn nth(doc: &MockDoc, i: usize) -> *mut Node { let page = (&(*doc.root).children)[0]; let kids = &(*page).children; kids[i % kids.len()] }
#[test]
fn rv_calls() { unsafe {
    for kind in ["plain", "holder", "line", "mixed", "line with a hidden part", "box with a text", "line in a box", "grid in a box", "box in a row", "wide box in a row", "box in a text row"] { for baked in [false, true] {
        let mut doc = page(kind, baked);
        doc.commit(320., 480.);
        println!("CALLS {kind} restored {baked} | first screen: {}", calls(&doc));
        let ops: [(&str, fn(&mut MockDoc) -> (f32, f32)); 16] = [
            ("same css, new key", |d| { unsafe { d.set_stylesheet("m1", PAGE) }; (320., 480.) }), ("height", |_| (320., 300.)), ("same css and height", |d| { unsafe { d.set_stylesheet("m2", PAGE) }; (320., 480.) }),
            ("safe area", |d| { unsafe { d.set_root_insets(20., 0., 10., 0.) }; (320., 480.) }), ("nothing", |_| (320., 480.)), ("one text", |d| { unsafe { let mut n = nth(d, 500); while (*n).text.is_none() { n = (&(*n).children)[0]; } d.set_text(n, "another text") }; (320., 480.) }),
            ("one text and same css", |d| { unsafe { let mut n = nth(d, 501); while (*n).text.is_none() { n = (&(*n).children)[0]; } d.set_text(n, "another text"); d.set_stylesheet("m3", PAGE) }; (320., 480.) }),
            ("one colour by class", |d| { unsafe { let n = nth(d, 400); let c = (&(*n).classes)[0].clone(); d.set_class_list(n, &format!("{c} red")) }; (320., 480.) }), ("one shadow by class", |d| { unsafe { let n = nth(d, 400); let c = (&(*n).classes)[0].clone(); d.set_class_list(n, &format!("{c} red shade")) }; (320., 480.) }),
            ("one size by class", |d| { unsafe { let n = nth(d, 300); let c = (&(*n).classes)[0].clone(); d.set_class_list(n, &format!("{c} big")) }; (320., 480.) }), ("page clips", |d| { unsafe { let p = (&(*d.root).children)[0]; d.set_class_list(p, "page clip") }; (320., 480.) }), ("page scrolls", |d| { unsafe { let p = (&(*d.root).children)[0]; d.set_class_list(p, "page auto") }; (320., 480.) }),
            ("colour of the page", |d| { unsafe { let p = (&(*d.root).children)[0]; d.set_class_list(p, "page auto red") }; (320., 480.) }), ("shadow of the page", |d| { unsafe { let p = (&(*d.root).children)[0]; d.set_class_list(p, "page auto red shade") }; (320., 480.) }),
            ("width", |_| (300., 480.)), ("pixel ratio", |d| { unsafe { d.set_environment(false, 2., false, "en") }; (300., 480.) }) ];
        for (name, op) in ops { doc.host.calls.clear(); let (w, h) = op(&mut doc); let st = doc.commit(w, h); println!("CALLS {kind} restored {baked} | {name}: {} | nodes restyled {}", calls(&doc), st.nodes_visited); }
    } }
} }
#[test]
fn rv_time() { unsafe {
    let ops: [(&str, &str, fn(&mut MockDoc, usize)); 10] = [
        ("plain", "1 of 1000 texts", |d, i| unsafe { let n = nth(d, 500); d.set_text(n, if i % 2 == 0 { "other words here" } else { "some plain words of a text" }) }), ("fixed", "1 of 1000 texts, fixed box", |d, i| unsafe { let n = nth(d, 500); d.set_text(n, if i % 2 == 0 { "other" } else { "fixed" }) }),
        ("line", "1 of 1000 lines", |d, i| unsafe { let n = (&(*nth(d, 500)).children)[0]; d.set_text(n, if i % 2 == 0 { "other" } else { "un" }) }), ("holder", "1 box by class", |d, i| unsafe { let n = nth(d, 500); d.set_class_list(n, if i % 2 == 0 { "holder big" } else { "holder" }) }),
        ("plain", "colour by class", |d, i| unsafe { let n = nth(d, 500); d.set_class_list(n, if i % 2 == 0 { "plain red" } else { "plain" }) }), ("plain", "nothing", |_, _| {}), ("plain", "same css, new key", |d, i| unsafe { d.set_stylesheet("m", if i % 2 == 0 { PAGE } else { "" }) }), ("mixed", "same css, new key, mixed", |d, i| unsafe { d.set_stylesheet("m", if i % 2 == 0 { PAGE } else { "" }) }),
        ("box with a text", "same css, new key, containers", |d, i| unsafe { d.set_stylesheet("m", if i % 2 == 0 { PAGE } else { "" }) }), ("line in a box", "same css, new key, lines in containers", |d, i| unsafe { d.set_stylesheet("m", if i % 2 == 0 { PAGE } else { "" }) }) ];
    for (kind, name, op) in ops {
        let mut doc = page(kind, false); doc.commit(320., 480.); doc.commit(320., 480.);
        let rounds = if name.starts_with("same") { 40 } else { 200 };
        let (mut times, mut allocs) = (vec![], vec![]);
        for i in 0..rounds + 10 { op(&mut doc, i); doc.host.calls.clear(); let (a, t) = (N.with(Cell::get), Instant::now()); doc.commit(320., 480.); let us = t.elapsed().as_secs_f64() * 1e6; if i >= 10 { times.push(us); allocs.push(N.with(Cell::get) - a); } }
        times.sort_by(f64::total_cmp); allocs.sort_unstable();
        println!("TIME {name} | median {:.1} us, p10 {:.1}, p90 {:.1} | allocations median {} max {}", times[rounds / 2], times[rounds / 10], times[rounds * 9 / 10], allocs[rounds / 2], allocs[rounds - 1]);
    }
} }
/// For each row with one changed text: how many calls there are, and how many values of the host are other ones afterwards. A
/// call that gives the host what it has is not needed.
#[test]
fn rv_needed() { unsafe {
    use bake_host::{HostCall, MockViewId};
    let seen = |d: &MockDoc| d.host.views.iter().map(|(id, v)| (*id, [format!("{:?}", v.text_runs), format!("{:?}", v.frame), format!("{:?}", v.visual), format!("{:?}", v.children), format!("{:?}", v.a11y)])).collect::<BTreeMap<MockViewId, _>>();
    for kind in ["plain", "holder", "line", "box with a text", "box in a row", "wide box in a row", "box in a text row"] { for baked in [false, true] {
        let mut d = page(kind, baked); d.commit(320., 480.);
        let mut n = nth(&d, 500); while (*n).text.is_none() { n = (&(*n).children)[0]; }
        let (old, which) = ((*n).text.clone(), (*n).kind); let before = seen(&d); d.host.calls.clear();
        d.set_text(n, "another text"); d.commit(320., 480.);
        let after = seen(&d); let (calls, frames, texts) = (d.host.calls.len(), d.host.calls.iter().filter(|c| matches!(c, HostCall::SetFrame { .. })).count(), d.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count());
        let other: usize = after.iter().map(|(id, v)| before.get(id).map_or(5, |b| (0..5).filter(|&i| b[i] != v[i]).count())).sum();
        let shows = d.host.views.values().filter(|v| v.text_runs.as_ref().is_some_and(|r| r.runs.iter().any(|r| r.text == "another text"))).count();
        println!("NEEDED {kind} restored {baked}: text {old:?} of a {which:?}, calls {calls} (frames {frames}, texts {texts}), values of the host that are other ones {other}, views that show the new text {shows}");
    } }
} }
