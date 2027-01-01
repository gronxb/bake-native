//! Prints the boxes of some pages.
use super::*;
use crate::layout::PlacedFrom;
use bake_host::MockHostConfig;
use std::ptr::null_mut;
const PAGES: &[(&str, f32, &str, &[(i32, &str)])] = &[
    ("wild/1970", 1.0, "body { margin: 0 } html { max-height: 240px; padding: 14px 11px 8px 3px; display: grid; position: fixed; top: -10px; left: -28px; overflow-x: auto; } body { max-height: 240px; padding: 17px 6px 25px 10px; margin: 6px 0px 20px; display: flex; overflow-x: scroll; } #root { }@keyframes a1 { from, to { transform: none } } @keyframes a2 { to { transform: translateX(133px) } } @keyframes a3 { 50% { transform: translateY(-162px) } } .s0:hover { transform: scale(0.5) } .s1:hover { animation: a1 100ms ease forwards }", &[(-1, "height: 60px; width: 51px; flex-shrink: 0; "), (-1, "height: 49px; flex-shrink: 0; transition: transform 100ms linear;")]),
    ("wild/1338", 1.0, "body { margin: 0 } html { height: 100%; margin: 27px 0px 15px; position: fixed; top: 56px; overflow: visible clip; direction: rtl; } body { margin: 2px 2px 27px; position: absolute; top: -16px; left: -17px; width: 100%; overflow: visible; } #root { }@keyframes a1 { from, to { transform: translateX(-252px) } } @keyframes a2 { to { transform: translateY(-49px) } } @keyframes a3 { 50% { transform: translateY(100%) } } .s0:hover { animation: a2 100ms ease forwards } .s1:hover { transform: none } .s2:hover { animation: a1 100ms linear forwards }", &[(-1, "height: 121px; margin: -19px 6px 10px; overflow: auto; "), (0, "height: 283px; position: absolute; bottom: -54px; left: 3px; width: 60px; flex-shrink: 0; "), (0, "height: 87px; position: absolute; top: 94px; right: -3px; width: 24px; flex-shrink: 0; overflow: hidden; ")]),
    ("wild/130", 1.0, "body { margin: 0 } html { padding: 7px 0px 21px 10px; display: flex; overflow: auto; } body { position: sticky; width: 200px; overflow: scroll; } #root { }@keyframes a1 { from, to { transform: translateY(-123px) } } @keyframes a2 { to { transform: rotate(90deg) } } @keyframes a3 { 50% { transform: rotate(90deg) } } .s0:hover { animation: a2 100ms linear }", &[(-1, "height: 68px; flex-shrink: 0; margin: 39px -7px 26px; ")]),
];
#[test]
fn zz_diag() {
    for &(id, dpr, css, kids) in PAGES {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_environment(false, dpr, false, "en");
            doc.load_stylesheet(css);
            let (root, mut nodes) = (doc.root, vec![]);
            for &(up, style) in kids {
                let node = doc.create_node(Tag::View);
                doc.set_attr(node, "style", Some(style));
                let up = if up < 0 { root } else { nodes[up as usize] };
                doc.insert_node(up, node, null_mut());
                nodes.push(node);
            }
            doc.commit(280., 160.);
            println!("DIAG {id} extent {:?} start {} limit {:?} holds {:?}", doc.page_extent(), doc.page_start(), (*root).scroll_limit, doc.page_holds);
            for i in 0..3 { println!("DIAG {id} box {i} {}", doc.layout.zz_box(i)); }
            println!("DIAG {id} {}", doc.layout.zz_page());
            for from in [PlacedFrom::Flow, PlacedFrom::Absolute, PlacedFrom::Fixed] { println!("DIAG {id} reach {:?}", doc.layout.page_reach(from)); }
            for &n in &nodes { println!("DIAG {id} node {:?} frame {:?} sticky {:?} rect {:?}", (*n).computed.position, (*n).applied.frame, (*n).applied.sticky, crate::events::bounding_client_rect(n)); }
        }
    }
}
