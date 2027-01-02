//! Heights in percent when the box around them gets or loses its height: the page is as the same page made new.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{events::bounding_client_rect, node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn build(boxes: &[(i32, String)]) -> (Box<MockDoc>, Vec<*mut Node>) {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 }");
        let root = doc.root;
        let mut nodes: Vec<*mut Node> = Vec::new();
        for (parent, style) in boxes {
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "style", Some(style));
            doc.insert_node(usize::try_from(*parent).map_or(root, |parent| nodes[parent]), node, null_mut());
            nodes.push(node);
        }
        doc.commit(280., 160.);
        (doc, nodes)
    }
}

#[test]
fn a_height_in_percent_follows_the_box_around_it() {
    let (mut wrong, mut pages) = (Vec::new(), 0);
    for outer in ["", "position: absolute", "flex-direction: row", "display: grid", "display: block", "display: block; position: absolute", "align-items: flex-start"] {
        for display in ["", "display: block; ", "flex-direction: row; ", "display: grid; "] {
            for inner in ["min-height: 30%", "height: 30%", "max-height: 30%", "flex-basis: 30%", "min-height: 30%; aspect-ratio: 2", "display: grid; min-height: 30%; grid-template-rows: 50% 9px", "display: block; min-height: 30%"] {
                for (from, to, next) in [("height: 26px; ", "", "height: 30px; width: 9px"), ("height: 26px; ", "", "height: 0; width: 50px; margin-top: 31px"), ("", "height: 26px; ", "height: 30px; width: 9px"), ("height: 90px; ", "height: 26px; ", "height: 30px; width: 9px")] {
                    let child = if next.contains("margin") { "" } else { "height: 7px; width: 20px" };
                    let page = |own: &str| {
                        vec![(-1, outer.into()), (0, "display: block".into()), (1, format!("{own}{display}")), (2, next.into()), (2, inner.into()), (4, child.into())]
                    };
                    unsafe {
                        let (mut doc, nodes) = build(&page(from));
                        doc.set_attr(nodes[2], "style", Some(&page(to)[2].1));
                        doc.commit(280., 160.);
                        let (_fresh, want) = build(&page(to));
                        let rects = |nodes: &[*mut Node]| nodes.iter().map(|&n| bounding_client_rect(n)).map(|r| [r.x, r.y, r.w, r.h]).collect::<Vec<_>>();
                        pages += 1;
                        let (got, want) = (rects(&nodes), rects(&want));
                        if got.iter().flatten().zip(want.iter().flatten()).any(|(a, b)| (a - b).abs() > 0.02) {
                            wrong.push(format!("[{outer}] [{display}{from}->{to}] [{next}] [{inner}] {got:?} new {want:?}"));
                        }
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of {pages}\n{}", wrong.len(), wrong.join("\n"));
}
