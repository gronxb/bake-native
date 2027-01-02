#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::events::bounding_client_rect;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;

/// Each page: the range it scrolls, the range and box of `#root`'s children. A kid is a chain of nested boxes.
#[test]
fn six() {
    const G: &str = "html { overflow: auto } body { margin: 0; display: grid; padding: 5px 3px 10px 9px; overflow: auto; height: 100px;";
    const R: &str = "#root { display: contents }";
    const EMPTY: &str = "display: block; width: 30px; height: 0; margin: 11px 0 27px";
    let chain = format!("display: block; position: absolute; top: 0; left: 0; width: 50px > display: block; height: 0; margin: 14px 0 9px > {EMPTY}");
    let cases: Vec<(&str, String, Vec<&str>)> = vec![
        ("grid-rows 0,60", format!("{G} grid-template-rows: 40px 120px }} {R}"), vec![]),
        ("grid-center 0,100", format!("{G} grid-template-rows: 300px; align-content: center }} {R}"), vec![]),
        ("grid-end 0,0", format!("{G} grid-template-rows: 300px; align-content: end }} {R}"), vec![]),
        ("grid-columns 63,0", format!("{G} grid-template-columns: 200px 120px; column-gap: 11px }} {R}"), vec![]),
        ("grid-justify 36,0", format!("{G} grid-template-columns: 300px 40px; justify-content: center }} {R}"), vec![]),
        ("cut-margin 0,28", "body { margin: 0 } html { display: flex; flex-direction: column; overflow: auto } body { overflow: hidden; border: 2px solid } #root { height: 144px }".into(), vec!["width: 50px; height: 330px; margin: 40px 0 13px; flex-shrink: 0"]),
        ("ordinary h27", "body { margin: 0 }".into(), vec![&chain]),
        ("empty-body 0,0", "body { margin: 0 } html { display: flex; overflow: auto } body { overflow: auto } #root { height: 0; margin: 14px 0 9px }".into(), vec![EMPTY]),
    ];
    for (name, css, kids) in cases {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(&css);
            let mut boxes = vec![];
            for kid in kids {
                let mut parent = doc.root;
                for style in kid.split(" > ") {
                    let node = doc.create_node(Tag::View);
                    doc.set_attr(node, "style", Some(style));
                    doc.insert_node(parent, node, null_mut());
                    parent = node;
                    boxes.push(node);
                }
            }
            doc.commit(280., 160.);
            let rects: Vec<_> = boxes.iter().map(|&n| { let r = bounding_client_rect(n); (r.x, r.y, r.w, r.h) }).collect();
            let root = doc.root;
            doc.scroll_to(root, 9999., 9999., false);
            println!("SIX {name} | {:?} {:?} | {rects:?}", (*root).scroll_x, (*root).scroll_y);
        }
    }
}
