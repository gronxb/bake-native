//! One kind of event with its commits, `n` times, on the page of zz_counts.rs. Arguments: mode, count.
#![allow(unsafe_op_in_unsafe_fn)]
#[path = "../tests/support/mod.rs"]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::MockDoc as Doc;
unsafe fn div(d: &mut Doc, p: *mut Node, c: &str) -> *mut Node {
    let n = d.create_node(Tag::View);
    d.set_class_list(n, c);
    d.insert_node(p, n, null_mut());
    n
}
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let n: usize = args[2].parse().unwrap();
    let class = if args[1] == "hover-background" { "b tint" } else { "b hov" };
    unsafe {
        let mut d = support::mock_doc();
        d.load_stylesheet("body { margin: 0 } .b { width: 100px; height: 60px; background: blue }
            .l { width: 100px; height: 60px; margin-top: -50px; background: red }
            .o5 { opacity: .5 } .press:active { opacity: .5 } .tint:hover { background: green } .hov:hover { opacity: .5 }");
        let mut first: *mut Node = null_mut();
        for _ in 0..20 {
            let root = d.root;
            let page = div(&mut d, root, "");
            let outer = div(&mut d, page, "");
            let inner = div(&mut d, outer, "");
            let boxed = div(&mut d, inner, class);
            div(&mut d, page, "l");
            if first.is_null() { first = boxed; }
        }
        d.commit(390., 844.);
        for _ in 0..n {
            d.host.calls.clear();
            for target in [first, null_mut()] { d.input.set_hover(target); d.commit(390., 844.); }
        }
    }
}
