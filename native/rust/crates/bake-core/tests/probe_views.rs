//! Probe, not for a merge: plain Views after a direct write.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{style::Transform2D, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
#[test]
fn probe() {
    println!("PROBE a Node has {} bytes", std::mem::size_of::<bake_core::node::Node>());
    unsafe {
        for opacity in [true, false] {
            let mut doc = support::mock_doc();
            doc.load_stylesheet(".box { width:16px; height:16px } .over { margin-top:-16px }");
            let page = doc.create_node(Tag::View);
            let root = doc.root;
            doc.insert_node(root, page, null_mut());
            let mut names = vec![];
            for class in ["box", "box over", "box over"] {
                let node = doc.create_node(Tag::View);
                doc.set_class_list(node, class);
                names.push(node);
            }
            doc.insert_node(page, names[0], null_mut());
            doc.insert_node(page, names[1], null_mut());
            doc.commit(300., 200.);
            for step in ["direct write", "commit", "a third box and a commit"] {
                match step {
                    "direct write" if opacity => doc.set_opacity_direct(names[0], 0.5),
                    "direct write" => { doc.set_transform_direct(names[0], Transform2D { tx: 1., ..Transform2D::IDENTITY }); }
                    "commit" => { doc.commit(300., 200.); }
                    _ => { doc.insert_node(page, names[2], null_mut()); doc.commit(300., 200.); }
                }
                let name = |id: MockViewId| names.iter().position(|&n| (*n).view as usize == id.0).map(|i| ["A", "B", "C"][i]);
                let order: Vec<_> = doc.host.views[&MockViewId((*page).view as usize)].children.iter().map(|&c| name(c)).collect();
                let hit = doc.hit_test(8., 8.);
                println!("PROBE opacity {opacity}, {step}: host {order:?}, touch {:?}", names.iter().position(|&n| n == hit).map(|i| ["A", "B", "C"][i]));
            }
        }
    }
}
