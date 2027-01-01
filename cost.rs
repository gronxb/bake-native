//! Measuring only: reads of one element, for an instruction counter.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;

#[test]
fn cost() {
    let env = |n: &str| std::env::var(n).unwrap_or_default();
    let (depth, reads, kind, whole) = (env("DEPTH").parse().unwrap_or(3), env("READS").parse().unwrap_or(0), env("KIND"), env("WHOLE") == "1");
    unsafe {
        let mut doc = support::mock_doc();
        doc.set_stylesheet("page", "body { margin: 0 }");
        let mut at = doc.root;
        for i in 0..depth {
            let n = doc.create_node(Tag::View);
            doc.set_attr(n, "style", Some(if i == 0 { "position:relative;padding:1px;flex-shrink:0" } else { "padding:1px;flex-shrink:0" }));
            doc.insert_node(at, n, null_mut());
            at = n;
        }
        if kind != "flow" {
            let n = doc.create_node(Tag::View);
            doc.set_attr(n, "style", Some(&format!("position:{kind};left:1px;top:1px;width:5px;height:5px")));
            doc.insert_node(at, n, null_mut());
            at = n;
        }
        doc.commit(320., 480.);
        for _ in 0..reads {
            std::hint::black_box(doc.offset_box(std::hint::black_box(at)));
            if whole { std::hint::black_box(doc.measure_in_window(at, 0., 0.)); }
        }
    }
}
