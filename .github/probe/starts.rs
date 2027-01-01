//! Where a page from right to left starts, in device pixels: `S|form dpr k ours chromium`.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
#[test]
fn starts() {
    for line in include_str!("starts.txt").lines() {
        let f: Vec<&str> = line.split(' ').collect();
        let (dpr, css, want): (f32, f32, f32) = (f[1].parse().unwrap(), f[3].parse().unwrap(), f[4].parse().unwrap());
        unsafe {
            let mut doc = support::mock_doc();
            doc.load_stylesheet("html { direction: rtl } body { margin: 0 }");
            doc.dpr = dpr;
            let node = doc.create_node(Tag::View);
            let style = if f[0] == "whole" { format!("position: absolute; left: {}px; width: 100px; height: 50px", -css) } else { format!("width: {css}px; height: 50px; flex-shrink: 0") };
            doc.set_attr(node, "style", Some(&style));
            doc.insert_node(doc.root, node, null_mut());
            doc.commit(280., 160.);
            println!("S|{} {} {} {} {}", f[0], f[1], f[2], (*doc.root).scroll_x * dpr, want);
        }
    }
}
