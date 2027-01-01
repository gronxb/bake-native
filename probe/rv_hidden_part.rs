//! How many texts the host gets in each restyle of an unchanged page, when a paragraph has a part with `display: none`.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{baked::{encode_baked_from_doc, load_baked}, node::Node, tags::Tag};
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = ".page { padding-top: env(safe-area-inset-top) } .gone { display: none }";
unsafe fn add(d: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let n = d.create_node(tag);
    d.set_class_list(n, class);
    if class.is_empty() { d.set_attr(n, "data-bake-text", Some("")); }
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(parent, n, null_mut());
    n
}
unsafe fn fill(d: &mut MockDoc, shape: &str) {
    let root = d.root;
    let page = add(d, root, Tag::View, "page", "");
    for _ in 0..100 {
        let line = add(d, page, Tag::Text, "line", "");
        add(d, line, Tag::Text, "", "words ");
        let part = add(d, line, Tag::Text, if shape == "hidden part" { "gone" } else { "part" }, "");
        add(d, part, Tag::Text, "", "in a part");
        if shape == "hidden part in a part" { add(d, part, Tag::Text, "gone", "hidden"); }
    }
}
#[test]
fn rv_hidden_part() {
    unsafe {
        for shape in ["no hidden part", "hidden part", "hidden part in a part"] { for baked in [false, true] {
            let mut d = mock_doc();
            if baked {
                let mut source = mock_doc();
                fill(&mut source, shape);
                let bytes = encode_baked_from_doc(&source, CSS, 0, 0, 320., 480.);
                load_baked(&mut d, &bytes, None).unwrap();
            } else { d.set_stylesheet("app.css", CSS); fill(&mut d, shape); }
            d.commit(320., 480.);
            let mut out = vec![];
            for what in ["nothing", "same CSS, new key", "height", "safe area", "height", "height"] {
                d.host.calls.clear();
                let mut h = d.viewport_h;
                match what { "same CSS, new key" => d.set_stylesheet("again", CSS), "safe area" => d.set_root_insets(20., 0., 0., 0.), "height" => h -= 20., _ => {} }
                d.commit(320., h);
                let sent = d.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count();
                out.push(format!("{what}: {sent}"));
            }
            let line = (&(*(&(*d.root).children)[0]).children)[0];
            let part = (&(*line).children)[1];
            println!("PART {shape} | {} | texts sent of 100: {} | marks left on the line {:#x}, on the part {:#x}", if baked { "restored" } else { "script" }, out.join(", "), (*line).dirty, (*part).dirty);
        } }
    }
}
