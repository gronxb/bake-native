//! How many layouts an animated font size runs for texts in boxes of fixed width and height. Run with `--nocapture` for the
//! table.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;

const FRAMES: u64 = 30;

#[test]
fn an_animated_font_size_runs_a_layout_only_when_a_line_height_is_unknown() {
    // Without a `line-height` a new font has lines of an unknown height, which can end below the content of the page.
    let cases =
        [("line-height: 20px", 0), ("line-height: 20px; overflow: hidden", 0), ("overflow: hidden", 0), ("", FRAMES)];
    for (style, layouts) in cases {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet("html, body, #root { height: 100%; margin: 0 }");
            let texts = ["$1,234.50", "+1.25%", "Bitcoin"].map(|words| {
                let node = doc.create_node(Tag::Text);
                doc.set_attr(node, "style", Some(&format!("width: 160px; height: 20px; font-size: 14px; {style}")));
                doc.set_text(node, words);
                doc.insert_node(doc.root, node, null_mut());
                node
            });
            doc.commit(390., 844.);
            let before = doc.layout_runs;
            for frame in 1..=FRAMES {
                for node in texts {
                    let size = 14. + frame as f32 / 16.;
                    doc.set_attr(node, "style", Some(&format!("width: 160px; height: 20px; font-size: {size}px; {style}")));
                }
                doc.commit(390., 844.);
            }
            println!("ANIMATED FONT {style:?}: {} layouts in {FRAMES} frames", doc.layout_runs - before);
            assert_eq!(doc.layout_runs - before, layouts, "{style:?}");
        }
    }
}
