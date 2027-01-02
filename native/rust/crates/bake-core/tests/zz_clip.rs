//! Not for the commit: what the host hears and how often the layout runs when `overflow` changes, written to the file ZZ.
mod support;
use bake_core::{events::bounding_client_rect, node::Node, tags::Tag};
use std::{fmt::Write, ptr::null_mut};
use support::mock_doc;

#[test]
fn zz_clip() {
    let Ok(file) = std::env::var("ZZ") else { return };
    let mut out = String::new();
    let plain: &[(i32, &str)] = &[(1, "height: 90px; width: 120px; flex-shrink: 0; background-color: red")];
    let margins: &[(i32, &str)] = &[(1, "display: block; height: 9px; margin: 12px 0")];
    let pages: [(&str, &str, &str, &[(i32, &str)]); 8] = [
        ("plain", "", "width: 50px; height: 40px; border-radius: 6px; background-color: blue; ", plain),
        ("rtl", "direction: rtl", "width: 50px; height: 40px; ", plain),
        ("sized-row", "flex-direction: row; width: 300px", "width: 50px; height: 40px; flex-shrink: 0; ", plain),
        ("grid", "display: grid; grid-template-columns: 60px", "width: 50px; height: 40px; ", plain),
        ("page", "overflow: auto; height: 100px", "width: 50px; height: 40px; ", plain),
        ("row-auto", "flex-direction: row; width: 60px", "height: 40px; ", plain),
        ("grid-auto", "display: grid; width: 60px; grid-template-columns: 1fr 1fr", "height: 40px; ", plain),
        ("margins", "display: block", "display: block; ", margins),
    ];
    for (name, outer, own, inside) in pages {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet("body { margin: 0 }");
            let mut nodes: Vec<*mut Node> = vec![];
            for (parent, style) in [(-1, outer), (0, own)].iter().chain(inside) {
                let node = doc.create_node(Tag::View);
                doc.set_attr(node, "style", Some(style));
                let parent = usize::try_from(*parent).map_or(doc.root, |parent| nodes[parent]);
                doc.insert_node(parent, node, null_mut());
                nodes.push(node);
            }
            doc.commit(280., 160.);
            for overflow in ["visible", "hidden", "visible", "auto", "visible", "scroll", "hidden", "auto", "hidden", "clip", "hidden", "clip", "visible", "clip", "auto", "clip", "clip", "clip visible", "visible clip", "visible"] {
                let (runs, calls) = (doc.layout_runs, doc.host.calls.len());
                doc.set_attr(nodes[1], "style", Some(&format!("{own}overflow: {overflow}")));
                doc.commit(280., 160.);
                let rects = nodes.iter().map(|&n| bounding_client_rect(n)).map(|r| [r.x, r.y, r.w, r.h]).collect::<Vec<_>>();
                let heard = &doc.host.calls[calls..];
                writeln!(out, "{name}\t{overflow}\tlayouts {}\tcalls {}\t{rects:?}\t{heard:?}", doc.layout_runs - runs, heard.len()).unwrap();
            }
        }
    }
    std::fs::write(file, out).unwrap();
}
