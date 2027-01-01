#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{events::bounding_client_rect, tags::Tag};
use std::ptr::null_mut;
#[test]
fn dirs() {
    for over in ["", "html{overflow:auto}body{overflow:auto}", "html{overflow:auto}body{overflow:hidden}", "body{overflow:hidden}"] {
        for d in ["html{direction:rtl}body{direction:ltr}", "html{direction:ltr}body{direction:rtl}", "html{direction:rtl}body{direction:ltr}#root{direction:rtl}", "html{direction:rtl}#root{direction:ltr}", "#root{direction:rtl}"] {
            unsafe {
                let mut doc = support::mock_doc();
                doc.load_stylesheet(&format!("body{{margin:0}}{over}{d}"));
                let n = doc.create_node(Tag::View);
                doc.set_attr(n, "style", Some("width:600px;height:50px;flex-shrink:0"));
                doc.insert_node(doc.root, n, null_mut());
                doc.commit(280., 160.);
                let (start, x) = ((*doc.root).scroll_x, bounding_client_rect(n).x);
                doc.scroll_to(doc.root, -999., 0., false);
                let left = (*doc.root).scroll_x;
                doc.scroll_to(doc.root, 999., 0., false);
                println!("D|{over}|{d}|start {start} x {x} range {left}..{}", (*doc.root).scroll_x);
            }
        }
    }
}
