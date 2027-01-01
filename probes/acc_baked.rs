//! Writes `.baked` files of 200 sheets, and reads the files that the other side wrote.
#![allow(unsafe_op_in_unsafe_fn, dead_code)]
mod support;
mod rv_side;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::node::Node;
use rv_side::spec;
include!("rv_common.inc");
fn sheet(i: usize) -> String {
    let shadow = ["1px 2px", "1px 2px lime", "3px 4px lime, 1px 2px 3px currentColor", "0 1px color-mix(in srgb, currentColor 50%, transparent)", "none"][i % 5];
    let color = ["blue", "#123456", "rgba(255,0,0,.5)", "lime"][i / 5 % 4];
    format!(".o{i} {{ color: red; text-shadow: {shadow} }} .t {{ color: {color} }}")
}
#[test]
fn acc_baked() {
    let (dir, from) = (std::env::var("ACC_OUT").unwrap(), std::env::var("ACC_FROM"));
    let mut out = String::new();
    for i in 0..200 { unsafe {
        let css = sheet(i);
        let mut doc = mock_doc();
        doc.load_stylesheet(&css);
        let root = doc.root;
        let o = add(&mut doc, root, Tag::View, ""); doc.set_class_list(o, &format!("o{i}"));
        let t = add(&mut doc, o, Tag::Text, ""); doc.set_class_list(t, "t"); doc.set_text(t, "Label");
        doc.commit(320., 480.);
        let live = spec(&*t);
        match &from {
            Err(_) => std::fs::write(format!("{dir}/{i}.baked"), encode_baked_from_doc(&doc, &css, 0, 0, 320., 480.)).unwrap(),
            Ok(from) => {
                let mut new = mock_doc();
                load_baked(&mut new, &std::fs::read(format!("{from}/{i}.baked")).unwrap(), None).expect("load_baked");
                new.commit(320., 480.);
                let t = (&*(&*new.root).children[0]).children[0];
                assert_eq!(spec(&*t), live, "{css}");
                out += &format!("{live}\n");
            }
        }
    } }
    if from.is_ok() { println!("BAKED read 200 files, {} with a mark", out.lines().filter(|l| l.contains(",c")).count()); }
}
