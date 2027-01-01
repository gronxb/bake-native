//! Calls for each kind of commit, with the text measurements apart: pages of 1,000 parts, one change, one commit.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".page { padding-top: env(safe-area-inset-top) } .plain { max-height: 100vh } .red { color: red } .big { font-size: 20px } .gone { display: none } .flex { display: flex } .row { display: flex; gap: 4px } .grid { display: grid } .mono { font-family: Mono }";
const QUERY: &str = " .c { container-type: inline-size } @container (min-width: 150px) { .p { color: blue } }";
unsafe fn add(d: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let n = d.create_node(tag);
    d.set_class_list(n, class);
    if class.is_empty() { d.set_attr(n, "data-bake-text", Some("")); }
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(parent, n, null_mut());
    n
}
/// The page, its 1,000 parts and one text in each.
unsafe fn page(kind: &str) -> (Box<MockDoc>, *mut Node, Vec<(*mut Node, *mut Node)>, String) {
    let mut d = mock_doc();
    let css = if kind.contains("container") { format!("{CSS}{QUERY}") } else { CSS.into() };
    d.set_stylesheet("app.css", &css);
    let root = d.root;
    let page = add(&mut d, root, Tag::View, "page", "");
    let parts = (0..1000).map(|i| match kind {
        "texts" => { let t = add(&mut d, page, Tag::Text, "plain", &format!("text number {i}")); (t, t) }
        "boxes" => { let b = add(&mut d, page, Tag::View, "box", ""); let t = add(&mut d, b, Tag::Text, "", &format!(" text number {i} ")); (b, t) }
        "lines" => { let l = add(&mut d, page, Tag::Text, "line", ""); let t = add(&mut d, l, Tag::Text, "", &format!("text number {i} ")); let p = add(&mut d, l, Tag::Text, "part", ""); add(&mut d, p, Tag::Text, "", "a part"); (l, t) }
        "flex texts" => { let l = add(&mut d, page, Tag::Text, "flex", ""); let t = add(&mut d, l, Tag::Text, "", &format!(" text number {i} ")); let p = add(&mut d, l, Tag::Text, "part", ""); add(&mut d, p, Tag::Text, "", "a part"); (l, t) }
        "container in a block" => { let b = add(&mut d, page, Tag::View, "c", ""); let t = add(&mut d, b, Tag::Text, "p", &format!("text number {i}")); (b, t) }
        // The layout of a grid or a row asks for the text beside a container.
        _ => { let g = add(&mut d, page, Tag::View, if kind == "container in a grid" { "grid" } else { "row" }, ""); let t = add(&mut d, g, Tag::Text, "side", &format!("text number {i}")); let c = add(&mut d, g, Tag::View, "c", ""); add(&mut d, c, Tag::Text, "p", "in it"); (g, t) }
    }).collect();
    (d, page, parts, css)
}
fn count(d: &MockDoc) -> String {
    let of = |f: fn(&HostCall) -> bool| d.host.calls.iter().filter(|c| f(c)).count();
    let (all, measured, texts) = (d.host.calls.len(), of(|c| matches!(c, HostCall::MeasureText { .. })), of(|c| matches!(c, HostCall::SetText { .. })));
    format!("calls {} measured {measured} texts {texts}", all - measured)
}
type Op = fn(&mut MockDoc, *mut Node, &[(*mut Node, *mut Node)], &str) -> (f32, f32);
#[test]
fn rv_measure() { unsafe {
    let ops: [(&str, Op); 27] = [
        ("nothing", |_, _, _, _| (320., 480.)), ("same css", |d, _, _, css| unsafe { d.set_stylesheet("m", css); (320., 480.) }), ("css of another thing", |d, _, _, _| unsafe { d.set_stylesheet("m", ".zzz { color: red }"); (320., 480.) }),
        ("css goes", |d, _, _, css| unsafe { d.set_stylesheet("m", css); d.commit(320., 480.); d.host.calls.clear(); d.set_stylesheet("m", ""); (320., 480.) }),
        ("height", |_, _, _, _| (320., 300.)), ("width", |_, _, _, _| (300., 480.)), ("safe area", |d, _, _, _| unsafe { d.set_root_insets(20., 0., 10., 0.); (320., 480.) }),
        ("dark", |d, _, _, _| unsafe { d.set_environment(true, 1., false, "en"); (320., 480.) }), ("direction", |d, _, _, _| unsafe { d.set_environment(false, 1., true, "en"); (320., 480.) }), ("language", |d, _, _, _| unsafe { d.set_environment(false, 1., false, "ja"); (320., 480.) }),
        ("pixel ratio", |d, _, _, _| unsafe { d.set_environment(false, 2., false, "en"); (320., 480.) }), ("text size", |d, _, _, _| unsafe { d.set_font_scale(1.5); (320., 480.) }), ("late font", |d, _, _, _| unsafe { d.invalidate_font_metrics(); (320., 480.) }),
        ("one text", |d, _, p, _| unsafe { d.set_text(p[500].1, "another text"); (320., 480.) }), ("one text there and back", |d, _, p, _| unsafe { let old = (&(*p[500].1).text).as_deref().unwrap().to_owned(); d.set_text(p[500].1, "another"); d.set_text(p[500].1, &old); (320., 480.) }),
        ("all texts", |d, _, p, _| unsafe { for (i, x) in p.iter().enumerate() { d.set_text(x.1, &format!("new text {i}")); } (320., 480.) }),
        ("colour of a part", |d, _, p, _| unsafe { let c = (&(*p[500].0).classes)[0].clone(); d.set_class_list(p[500].0, &format!("{c} red")); (320., 480.) }), ("size of a part", |d, _, p, _| unsafe { let c = (&(*p[500].0).classes)[0].clone(); d.set_class_list(p[500].0, &format!("{c} big")); (320., 480.) }),
        ("family of a part", |d, _, p, _| unsafe { let c = (&(*p[500].0).classes)[0].clone(); d.set_class_list(p[500].0, &format!("{c} mono")); (320., 480.) }),
        ("colour of the page", |d, g, _, _| unsafe { d.set_class_list(g, "page red"); (320., 480.) }), ("family of the page", |d, g, _, _| unsafe { d.set_class_list(g, "page mono"); (320., 480.) }),
        ("hide the page", |d, g, _, _| unsafe { d.set_class_list(g, "page gone"); (320., 480.) }), ("show the page again", |d, g, _, _| unsafe { d.set_class_list(g, "page gone"); d.commit(320., 480.); d.host.calls.clear(); d.set_class_list(g, "page"); (320., 480.) }),
        ("hide and show, css between", |d, g, _, css| unsafe { d.set_class_list(g, "page gone"); d.commit(320., 480.); d.set_stylesheet("m", css); d.commit(320., 480.); d.host.calls.clear(); d.set_class_list(g, "page"); (320., 480.) }),
        ("move a part", |d, g, p, _| unsafe { d.insert_node(g, p[900].0, p[3].0); (320., 480.) }), ("remove a part", |d, g, p, _| unsafe { d.remove_node(g, p[3].0); (320., 480.) }),
        ("page is flex", |d, g, _, _| unsafe { d.set_class_list(g, "page flex"); (320., 480.) }),
    ];
    for kind in ["texts", "boxes", "lines", "flex texts", "container in a block", "container in a grid", "container in a row"] {
        let (mut d, ..) = page(kind);
        d.commit(320., 480.);
        println!("MEASURE {kind} | first screen | {}", count(&d));
        for (name, op) in ops {
            let (mut d, g, parts, css) = page(kind);
            d.commit(320., 480.); d.commit(320., 480.); d.host.calls.clear();
            let (w, h) = op(&mut d, g, &parts, &css);
            d.commit(w, h);
            println!("MEASURE {kind} | {name} | {}", count(&d));
        }
    }
} }
