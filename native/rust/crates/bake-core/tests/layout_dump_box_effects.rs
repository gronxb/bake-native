//! The layout dump says of every box whether it clips and how opaque it is. `article-box.ts` of the parity5
//! check leaves a box out only when the dump says that it does neither.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::tags::Tag;
use support::mock_doc;

#[test]
fn a_box_says_whether_it_clips_and_its_opacity() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(".clip { overflow: hidden } .across { overflow-x: hidden } .faded { opacity: 0.5 }");
        let root = doc.root;
        for class in ["", "clip", "across", "faded", "faded"] {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, class);
            doc.insert_node(root, node, std::ptr::null_mut());
        }
        doc.commit(400., 300.);
        // A value that the app wrote straight to the view.
        let last = *(*root).children.last().unwrap();
        doc.set_opacity_direct(last, 0.25);
        let dump = doc.layout_dump_json();
        let said: Vec<&str> = dump
            .split("\"clips\":")
            .skip(1)
            .map(|rest| rest.split(",\"onScreen\"").next().unwrap())
            .collect();
        assert_eq!(
            said,
            ["false,\"opacity\":1", "true,\"opacity\":1", "true,\"opacity\":1", "false,\"opacity\":0.5", "false,\"opacity\":0.25"],
            "{dump}"
        );
    }
}
