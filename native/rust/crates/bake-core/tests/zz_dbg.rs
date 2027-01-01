#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use bake_core::events::bounding_client_rect;
use std::ptr::null_mut;
use support::mock_doc;
#[test]
fn zero() { unsafe {
    let mut bad = 0;
    for (css, kid, x, y) in [
("html { height: 100px; direction: ltr } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 70.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 80.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 50.0, 240.0),
("html { height: 100px; direction: ltr } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px", 50.0, 240.0),
("html { height: 100px; direction: ltr } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px", 0.0, 240.0),
("html { height: 100px; direction: ltr } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 80.0, 0.0),
("html { height: 100px; direction: ltr } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: ltr } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 50.0, 0.0),
("html { height: 100px; direction: ltr } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { position: absolute; width: 0; height: 400px }", "width: 50px; height: 50px", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 80.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 50.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 70.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; left: 0; width: 0; height: 400px }", "width: 50px; height: 50px", 50.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { position: absolute; right: 0; width: 0; height: 400px }", "width: 50px; height: 50px", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { position: relative; width: 0; height: 400px }", "width: 50px; height: 50px", 0.0, 240.0),
("html { height: 100px; direction: rtl } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -80px; top: 0", 80.0, 0.0),
("html { height: 100px; direction: rtl } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: 20px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; left: -50px; top: 0", 50.0, 0.0),
("html { height: 100px; direction: rtl } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -80px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: 20px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px; position: absolute; right: -50px; top: 0", 0.0, 0.0),
("html { height: 100px; direction: rtl } body { margin: 0; width: 0; height: 400px }", "width: 50px; height: 50px", 0.0, 240.0),
    ] {
        let mut d = mock_doc(); d.load_stylesheet(&format!("body {{ margin: 0 }} {css}"));
        let n = d.create_node(Tag::View); d.set_attr(n, "style", Some(kid)); d.insert_node(d.root, n, null_mut());
        d.commit(280., 160.);
        let e = d.page_extent(); let got = ((e.width - 280.).max(0.), (e.height - 160.).max(0.));
        if (got.0 - x).abs() > 0.5 || (got.1 - y).abs() > 0.5 { bad += 1; eprintln!("ZERO {css} | {kid}: chromium {x} {y} core {got:?} rect {:?}", bounding_client_rect(n)); std::env::set_var("DBG", "1"); d.page_extent(); std::env::remove_var("DBG"); }
    }
    eprintln!("ZERO bad {bad}");
    std::env::set_var("DBG", "1");
    for (css, kids) in [("html { direction: rtl } body { margin: 0 } @keyframes k0 { from, to { transform: translate(-40px, 30px) } } .a0 { animation: k0 100ms steps(3) forwards }", vec![("s0", "flex-shrink: 0; width: 400px"), ("a0", "flex-shrink: 0; height: 10px; transform: translate(60px, 30px)")]),
        ("html { direction: rtl } body { margin: 0 } @keyframes k7 { from, to { transform: translate(-300px, 0px) } } .a7 { animation: k7 100ms linear forwards }", vec![("a7", "flex-shrink: 0; height: 90px; transform: translateX(0)")])] {
        eprintln!("ANIM {css}");
        let mut d = mock_doc(); d.load_stylesheet(css); let mut up = d.root;
        for (c, s) in kids { let n = d.create_node(Tag::View); d.set_class_list(n, c); d.set_attr(n, "style", Some(s)); d.insert_node(up, n, null_mut()); up = n; }
        d.commit(280., 160.); eprintln!("after commit");
        for t in [0., 50., 110., 210., 320.] { d.tick_motion_and_flush(t); eprintln!("after {t} {:?} {:?}", d.page_extent(), bounding_client_rect(up)); }
        d.commit(280., 167.); eprintln!("forced {:?}", d.page_extent());
    }
} }
