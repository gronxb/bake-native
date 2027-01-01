//! Prints where a fixed or absolute box with an automatic height ends, for an ordinary box and for `html`.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::events::bounding_client_rect;
use bake_core::tags::Tag;
use std::ptr::null_mut;
#[test]
fn zz_grid() {
    for display in ["grid", "flex", "block"] { for position in ["fixed", "absolute"] { for top in ["-10px", "0", "20px", "auto"] { for bottom in ["auto", "0"] { for content in [60, 155, 177, 300] {
        unsafe {
            let css = format!("display: {display}; position: {position}; top: {top}; bottom: {bottom}; left: 0; width: 100px; padding: 5px 0");
            let mut seen = vec![];
            for page in [false, true] {
                let mut doc = support::mock_doc();
                doc.load_stylesheet(&if page { format!("body {{ margin: 0 }} html {{ {css} }}") } else { "body { margin: 0 }".into() });
                let mut add = |up, style: &str| { let node = doc.create_node(Tag::View); doc.set_attr(node, "style", Some(style)); doc.insert_node(up, node, null_mut()); node };
                let root = doc.root;
                let outer = if page { root } else { add(root, &css) };
                add(outer, &format!("height: {content}px; flex-shrink: 0"));
                let end = add(outer, "position: absolute; bottom: 0; left: 0; width: 1px; height: 0");
                let start = add(outer, "position: absolute; top: 0; left: 0; width: 1px; height: 0");
                doc.commit(280., 160.);
                seen.push(bounding_client_rect(start).y.to_string()); seen.push((bounding_client_rect(end).y - bounding_client_rect(start).y).to_string());
            }
            println!("GRID {display} {position} {top} {bottom} {content} box {} {} html {} {}", seen[0], seen[1], seen[2], seen[3]);
        }
    } } } } }
}
