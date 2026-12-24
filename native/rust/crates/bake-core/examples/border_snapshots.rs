//! Writes `.baked` files with borders, and the borders and frames a document has after it loaded
//! them, to compare two versions of the engine byte by byte:
//! `cargo run -p bake-core --example border_snapshots -- <file>`.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::MockHostConfig;
use std::ptr::null_mut;

/// The widths a `style` prop sets.
const PROPS: [&[(StyleKey, f64)]; 3] =
    [&[], &[(StyleKey::BorderWidth, 2.)], &[(StyleKey::BorderWidth, 0.), (StyleKey::BorderTopWidth, 1.)]];
const SIZE: (f32, f32) = (320., 480.);

unsafe fn describe(node: *mut Node, out: &mut Vec<u8>) {
    let c = &(*node).computed;
    let frame = (*node).applied.frame.map(|f| [f.x, f.y, f.w, f.h]);
    let widths = [c.border_width_top, c.border_width_right, c.border_width_bottom, c.border_width_left];
    out.extend_from_slice(format!("{frame:?} {widths:?} {}\n", c.border_style).as_bytes());
    for &child in &(*node).children {
        describe(child, out);
    }
}

fn main() {
    let path = std::env::args().nth(1).expect("the file to write");
    let (mut out, mut files) = (Vec::new(), 0u32);
    for sheet in [
        "",
        "border-width: 4px",
        "border-style: solid",
        "border-style: hidden; border-width: 2px",
        "border: 4px dashed red",
        "border: 1.5px solid",
        "border-bottom: 1px solid",
        "border-width: 1px 2px 3px 4px; border-style: solid none dashed hidden",
        "border: 2px dotted; border-left: 5px",
    ] {
        // The numbers of the `style` prop: 0 solid, 1 dashed, 2 dotted, 3 none.
        for style in [None, Some(0.), Some(1.), Some(2.), Some(3.)] {
            for widths in PROPS {
                let css = format!(".box {{ width: 100px; {sheet} }} .child {{ height: 10px }}");
                unsafe {
                    let mut source = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
                    source.load_stylesheet(&css);
                    let root = source.root;
                    let outer = source.create_baked_node(Tag::View);
                    source.insert_node(root, outer, null_mut());
                    source.set_class_list(outer, "box");
                    for &(key, value) in style.map(|s| (StyleKey::BorderStyle, s)).iter().chain(widths) {
                        source.set_style(outer, key, value, UNIT_POINT);
                    }
                    let child = source.create_baked_node(Tag::View);
                    source.insert_node(outer, child, null_mut());
                    source.set_class_list(child, "child");
                    source.commit(SIZE.0, SIZE.1);
                    let bytes = encode_baked_from_doc(&source, &css, 0, 1, SIZE.0, SIZE.1);
                    out.extend_from_slice(&bytes);

                    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
                    load_baked(&mut doc, &bytes, Some(1)).expect("load");
                    doc.commit(SIZE.0, SIZE.1);
                    describe(doc.root, &mut out);
                }
                files += 1;
            }
        }
    }
    std::fs::write(&path, &out).expect("write");
    println!("{files} files, {} bytes", out.len());
}
