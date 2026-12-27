//! After which frames of a movement the host draws its glasses (`backdrop-filter`) again: when something changed that a
//! glass can show. A movement inside the only glass changes nothing behind it.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::HostCall;
use support::{MockDoc, mock_doc};

const SHEET: &str = ".glass { backdrop-filter: blur(4px) } .fade { transition: opacity 100ms linear } .slide { transition: transform 100ms linear }
    .grow { height: 10px; transition: height 100ms linear } .color { background-color: red; transition: background-color 100ms linear }
    .to-fade { opacity: 0.5 } .to-slide { transform: translateX(30px) } .to-grow { height: 40px } .to-color { background-color: blue }
    .gone { display: none } .unseen { visibility: hidden } .slide { visibility: visible }";

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

/// A page with a `behind` box, a glass with a box in it, and `more` beside them.
unsafe fn page(more: &str) -> (Box<MockDoc>, [*mut Node; 5]) {
    let mut doc = mock_doc();
    doc.load_stylesheet(SHEET);
    let root = doc.root;
    let behind = add(&mut doc, root, "");
    let around = add(&mut doc, root, "");
    let glass = add(&mut doc, around, "glass");
    let inside = add(&mut doc, glass, "");
    let holder = add(&mut doc, root, "");
    let beside = add(&mut doc, holder, more);
    doc.commit(200., 200.);
    (doc, [behind, around, glass, inside, beside])
}

/// `ViewRef` writes go straight to the view. The one that makes a box appear goes through a commit when a glass can be
/// in it, because the glass had no picture.
#[test]
fn a_box_with_a_glass_appears_through_one_commit() {
    unsafe {
        for (row, with_glass, on, commits) in [
            ("around the glass", true, 1, 1),
            ("the glass", true, 2, 1),
            ("a box without children", true, 0, 0),
            ("no glass in the document", false, 1, 0),
        ] {
            let (mut doc, nodes) = page("");
            if !with_glass {
                doc = mock_doc();
            }
            let root = doc.root;
            let node = if with_glass {
                nodes[on]
            } else {
                let node = add(&mut doc, root, "");
                add(&mut doc, node, "");
                node
            };
            doc.commit(200., 200.);
            doc.set_opacity_direct(node, 0.);
            doc.commit(200., 200.);
            doc.host.calls.clear();
            let mut through_commit = 0;
            for frame in 1..=30 {
                doc.set_opacity_direct(node, frame as f32 * 0.03);
                let direct = doc.host.calls.iter().any(|c| matches!(c, HostCall::SetOpacityDirect { .. }));
                if !direct {
                    through_commit += 1;
                    doc.commit(200., 200.);
                    assert_eq!((*node).applied.visual.unwrap().opacity, frame as f32 * 0.03, "{row}");
                } else {
                    assert_eq!(doc.host.calls.len(), 1, "{row}, frame {frame}: {:?}", doc.host.calls);
                }
                doc.host.calls.clear();
            }
            assert_eq!(through_commit, commits, "{row}");
        }
    }
}
