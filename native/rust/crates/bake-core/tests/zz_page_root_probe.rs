//! Probe, not for the repository: how high an empty child of the root is, with and without a stylesheet.
mod support;
use bake_core::tags::Tag;
use support::mock_doc;

#[test]
fn probe() {
    for (sheet, css) in [("root 100%", "html, body, #root { height: 100%; margin: 0 }"), ("root flex", "html, body, #root { height: 100%; margin: 0 } #root { display: flex; flex-direction: column }"), ("body min", "body { min-height: 100% }"), ("root min flex", "#root { min-height: 100vh; display: flex; flex-direction: column }"), ("same, margin 0", "body { margin: 0 } #root { min-height: 100vh; display: flex; flex-direction: column }")] {
        for style in [
            "width: 100%; height: 100%; flex-shrink: 0",
            "flex: 1",
            "min-height: 100vh",
            "width: 280px; height: 160px; flex-shrink: 0",
        ] {
            let mut doc = mock_doc();
            unsafe {
                if !css.is_empty() {
                    doc.load_stylesheet(css);
                }
                let node = doc.create_node(Tag::View);
                doc.set_attr(node, "style", Some(&format!("{style}; background-color: #101014")));
                let root = doc.root;
                doc.insert_node(root, node, std::ptr::null_mut());
                doc.commit(280., 160.);
                let f = (*node).applied.frame.unwrap();
                println!("PROBE {sheet:14} | {style:45} | {} x {} at {},{} | page #{:08x}", f.w, f.h, f.x, f.y, doc.page_background_argb());
            }
        }
    }
}
