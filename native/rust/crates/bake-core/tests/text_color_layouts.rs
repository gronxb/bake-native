//! A measurement, not to land: how often a paragraph is laid out when only the text color of one part changes.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;

#[test]
fn a_text_color_of_a_part_lays_the_paragraph_out() {
    for part in ["color: red", "color: red; background-color: #00aa00"] {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let paragraph = doc.create_node(Tag::Text);
            doc.set_attr(paragraph, "style", Some("display: block; font-size: 10px; width: 200px"));
            doc.insert_node(root, paragraph, null_mut());
            let runs = ["a", "bc", "d"].map(|text| {
                let run = doc.create_node(Tag::Text);
                doc.set_attr(run, "style", Some(&format!("display: inline; {part}")));
                doc.set_text(run, text);
                doc.insert_node(paragraph, run, null_mut());
                run
            });
            doc.commit(400., 900.);
            let before = doc.layout_runs;
            doc.commit(400., 900.);
            assert_eq!(doc.layout_runs - before, 0, "SETUP: a commit without a change");
            for color in ["blue", "green"] {
                doc.set_attr(runs[1], "style", Some(&format!("display: inline; {part}; color: {color}")));
                doc.commit(400., 900.);
            }
            println!("{part}: {} layouts for two colors", doc.layout_runs - before);
            assert_eq!(doc.layout_runs - before, 2, "{part}");
        }
    }
}
