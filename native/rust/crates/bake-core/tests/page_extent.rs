//! What the page scrolls over, beside Chromium 159.0.8154.6 in a window of 280 x 160. Only iOS scrolls a page sideways.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::doc::PageExtent;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const WINDOW: (f32, f32) = (280., 160.);

unsafe fn page(css: &str, kids: &[&str]) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    for kid in kids {
        let mut parent = doc.root;
        for style in kid.split(" > ") {
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "style", Some(style));
            doc.insert_node(parent, node, null_mut());
            parent = node;
        }
    }
    doc
}

/// How far a finger scrolls each page to the right and down. What the page reaches depends on the box that a child is placed from, the same way in both axes.
/// Where `body` scrolls by itself, each number is the range of the page and that of `body` together.
#[test]
fn a_page_reaches_as_far_as_each_child_by_what_it_is_placed_from() {
    const WIDE: &str = "width: 600px; height: 500px; flex-shrink: 0";
    const CUT: &str = "html { overflow: auto } body { overflow: hidden }";
    const PLACED: &str = "position: absolute; top: 0; left: 0; width: 600px; height: 500px";
    const FIXED: &str = "position: fixed; top: 0; left: 0; width: 600px; height: 500px";
    const LINE: &str = "height: 100px; flex-shrink: 0";
    let cases: [(&str, &[&str], f32, f32); 146] = [
        ("", &[WIDE], 320., 340.),
        ("html { overflow: auto } body { overflow-y: clip }", &[WIDE], 320., 340.),
        ("html { overflow: auto } body { display: contents; overflow: hidden }", &[WIDE], 320., 340.),
        ("body { display: contents; overflow: hidden }", &[WIDE], 320., 340.),
        // A margin in it is not part of what runs out of the box around it.
        ("", &["height: 50px; flex-shrink: 0 > display: contents > width: 50px; height: 300px; margin-bottom: 200px; flex-shrink: 0"], 0., 140.),
        ("", &["width: 50px; height: 50px; flex-shrink: 0 > display: contents > width: 300px; height: 30px; margin-right: 200px; flex-shrink: 0"], 20., 0.),
        // `overflow-x` cuts on both sides what makes the page higher.
        ("", &["width: 100px; height: 50px; overflow-x: clip; flex-shrink: 0 > width: 600px; height: 500px; flex-shrink: 0"], 0., 340.),
        ("html { direction: rtl }", &["width: 100px; height: 50px; overflow-x: clip; flex-shrink: 0 > width: 600px; height: 500px; flex-shrink: 0"], 0., 340.),
        // A body that is fixed, scrolls and holds the fixed boxes in it scrolls to them.
        ("html { overflow: auto } body { overflow: auto; position: fixed; width: 100%; height: 100%; transform: translateX(0) }", &[FIXED], 320., 340.),
        ("html { overflow: auto } body { overflow: auto; position: fixed; width: 100%; height: 100%; filter: blur(1px) }", &[FIXED], 320., 340.),
        ("html { overflow: auto } body { overflow: auto; position: fixed; width: 100%; height: 100%; transform: translateX(0) }", &[PLACED], 320., 340.),
        // An html out of the flow counts where it lies, and one that is fixed does not.
        ("html { position: absolute; left: -300px; width: 400px }", &["height: 50px"], 0., 0.),
        ("html { position: absolute; left: -300px; width: 400px; direction: rtl }", &["height: 50px"], 300., 0.),
        ("html { position: absolute; right: -300px; width: 400px; direction: rtl }", &["height: 50px"], 0., 0.),
        ("html { position: fixed; width: 400px; overflow: auto } body { overflow: scroll }", &["height: 50px"], 0., 0.),
        // A box of the page without an area does not count, and neither does what it cuts off.
        ("html { height: 100% } body { width: 0; height: 400px }", &["height: 0"], 0., 0.),
        ("html { height: 100% } #root { width: 0; height: 400px; position: absolute }", &["height: 0"], 0., 0.),
        ("html { overflow: auto; height: 100% } body { overflow: hidden; height: 0; margin-top: 300px }", &["height: 500px; width: 50px; flex-shrink: 0"], 0., 0.),
        ("html { overflow: auto; height: 100% } body { overflow: hidden; position: relative; width: 0; height: 400px }", &[PLACED], 0., 0.),
        // One without an area counts with what runs out of it, unless both lie before the page.
        ("html { height: 100px } body { width: 0; height: 400px }", &["width: 50px; height: 50px"], 0., 240.),
        ("html { height: 100px } body { position: absolute; width: 0; height: 400px }", &["width: 50px; height: 50px; position: absolute; left: 20px; top: 0"], 0., 240.),
        ("html { height: 100px } body { position: absolute; width: 0; height: 400px }", &["width: 50px; height: 50px; position: absolute; left: -80px; top: 0"], 0., 0.),
        ("html { height: 100px; direction: rtl } body { position: absolute; width: 0; height: 400px }", &["width: 50px; height: 50px; position: absolute; right: -80px; top: 0"], 0., 0.),
        ("html { height: 100px } #root { position: absolute; left: -90px; width: 0 }", &["width: 50px; height: 300px; flex-shrink: 0"], 0., 0.),
        ("html { height: 100px } #root { position: absolute; left: -90px; width: 0 }", &["width: 50px; height: 300px; flex-shrink: 0; transform: translateX(100px)"], 0., 140.),
        ("html { height: 100px } body { position: absolute; width: 0; height: 30px } #root { position: absolute; left: -90px }", &["width: 50px; height: 300px; flex-shrink: 0; transform: translateX(100px)"], 0., 140.),
        // A body that scrolls shows the margin of `#root` and its own padding at the end.
        ("html { direction: rtl; overflow: auto } body { overflow: auto; padding: 5px } #root { width: 400px }", &["height: 50px"], 130., 0.),
        ("html { direction: rtl; overflow: auto } body { overflow: auto; padding: 5px } #root { width: 400px; margin-left: 30px }", &["height: 50px"], 160., 0.),
        ("html { overflow: auto } body { overflow: auto; padding: 5px } #root { width: 400px; margin-right: 30px }", &["height: 50px"], 160., 0.),
        ("html, body, #root { height: 100% } html { overflow: auto } body { overflow: auto; padding: 5px } #root { padding: 5px }", &["height: 50px"], 0., 20.),
        ("html, body, #root { height: 100% } html { overflow: auto } body { overflow: auto; padding: 5px } #root { margin-bottom: 30px }", &["height: 50px"], 0., 40.),
        // From right to left, in a body that scrolls or cuts by itself.
        ("html { direction: rtl; overflow: auto } body { overflow: auto hidden; position: fixed; width: 100% }", &["width: 500px; height: 50px; flex-shrink: 0"], 220., 0.),
        ("html { direction: rtl; overflow: auto } body { overflow: auto hidden; width: 400px }", &["width: 600px; height: 50px; flex-shrink: 0"], 320., 0.),
        ("html { direction: rtl; overflow: auto } body { overflow: hidden; width: 400px }", &["width: 600px; height: 50px; flex-shrink: 0"], 120., 0.),
        ("html { direction: rtl; overflow: auto; height: 100%; position: relative } body { overflow: auto clip; height: 100% } #root { height: 100px }", &["width: 400px; height: 30px; flex-shrink: 0"], 120., 0.),
        ("html { direction: rtl; overflow: auto; position: fixed; width: 100%; height: 100% } body { overflow: scroll; height: 100% } #root { height: 100% }", &["width: 150px; height: 400px; margin-right: 300px; flex-shrink: 0"], 170., 240.),
        // Such a body places each child of a `#root` without a box alone, and nobody scrolls to one before its start.
        ("html { overflow: auto; height: 100% } body { overflow: auto; height: 100% } #root { display: contents }", &["position: relative; left: -300px; top: 300px; width: 20px; height: 50px"], 0., 0.),
        ("html { direction: rtl; overflow: auto; height: 100% } body { overflow: auto; height: 100% } #root { display: contents }", &["position: relative; left: 300px; top: 300px; width: 20px; height: 50px"], 0., 0.),
        (CUT, &[WIDE], 0., 340.),
        // A margin that goes through `#root` is in a `body` that cuts.
        ("html { overflow: auto } body { overflow: hidden; border: 2px solid } #root { height: 144px }", &["width: 50px; height: 330px; margin: 40px 0 13px; flex-shrink: 0"], 0., 28.),
        ("html { overflow: auto } body { overflow: clip; border: 2px solid } #root { height: 144px }", &["width: 50px; height: 330px; margin: 40px 0 13px; flex-shrink: 0"], 0., 28.),
        // `#root` cuts what it places. Without a box it cuts nothing.
        ("#root { height: 120px; overflow: clip }", &[WIDE], 0., 0.),
        ("#root { height: 120px; overflow: hidden }", &[WIDE], 0., 0.),
        ("#root { height: 120px; overflow: clip visible }", &[WIDE], 0., 340.),
        ("#root { height: 120px; overflow: visible clip }", &[WIDE], 320., 0.),
        ("#root { height: 120px; overflow: clip; width: 400px }", &[WIDE], 120., 0.),
        ("#root { height: 300px; overflow: hidden }", &[WIDE], 0., 140.),
        ("#root { overflow: hidden }", &[WIDE], 0., 340.),
        ("#root { height: 120px; overflow: hidden }", &[PLACED], 320., 340.),
        ("#root { height: 120px; overflow: hidden; position: relative }", &[PLACED], 0., 0.),
        ("#root { height: 120px; overflow: hidden; position: relative }", &[FIXED], 0., 0.),
        ("#root { height: 120px; overflow: hidden; transform: translateX(0) }", &[FIXED], 0., 0.),
        ("#root { height: 0; overflow: hidden }", &[WIDE], 0., 0.),
        ("#root { display: contents; overflow: hidden }", &[WIDE], 320., 340.),
        ("html { direction: rtl } #root { height: 120px; overflow: hidden }", &[WIDE], 0., 0.),
        ("html { direction: rtl } #root { height: 120px; overflow: hidden; width: 400px }", &[WIDE], 120., 0.),
        ("html { overflow: auto } body { overflow: auto; height: 100px } #root { height: 120px; overflow: hidden }", &[WIDE], 0., 20.),
        ("html { overflow: auto } body { overflow: hidden; height: 400px } #root { height: 200px; overflow: hidden }", &[WIDE], 0., 240.),
        ("html, body, #root { height: 100% } #root { overflow: hidden }", &[WIDE], 0., 0.),
        ("#root { height: 120px; overflow: hidden; margin-top: 100px }", &[WIDE], 0., 60.),
        ("html { overflow: auto } body { overflow: clip }", &[WIDE], 0., 340.),
        ("body { overflow-x: hidden }", &[WIDE], 0., 340.),
        ("html { overflow-x: hidden }", &[WIDE], 0., 340.),
        ("html { overflow-x: clip }", &[WIDE], 0., 340.),
        ("html { overflow: auto } body { overflow-y: clip; position: fixed; width: 100% }", &[WIDE], 0., 0.),
        ("html { overflow: auto } body { overflow: hidden } #root { position: fixed; width: 100% }", &[WIDE], 0., 0.),
        // A body that cuts and is wider than the window.
        ("html { overflow: auto } body { overflow: hidden; width: 400px }", &[WIDE], 120., 340.),
        // A static body does not hold an absolute child, so it does not cut it. One with a position does.
        ("html { overflow-y: auto } body { overflow-x: hidden }", &["height: 400px", "position: absolute; top: 0; left: 0; width: 600px; height: 30px"], 320., 240.),
        (CUT, &[LINE, PLACED], 320., 340.),
        ("html { overflow: auto } body { overflow: hidden; position: relative }", &[LINE, PLACED], 0., 0.),
        ("html { overflow: auto } body { overflow: hidden } #root { position: relative }", &[LINE, PLACED], 0., 0.),
        (CUT, &[LINE, "position: absolute; top: -450px; left: -500px; width: 600px; height: 500px"], 0., 0.),
        (CUT, &[LINE, "position: absolute; top: -50px; left: -100px; width: 600px; height: 500px"], 220., 290.),
        // What the window holds does not scroll, with other content or alone.
        ("", &["position: fixed; left: 0; width: 600px; height: 50px"], 0., 0.),
        ("", &[FIXED], 0., 0.),
        ("", &[LINE, FIXED], 0., 0.),
        (CUT, &[LINE, FIXED], 0., 0.),
        ("html { transform: translateX(0) }", &[LINE, FIXED], 320., 340.),
        ("html { overflow: auto } body { overflow: hidden; transform: translateX(0) }", &[LINE, FIXED], 0., 0.),
        // A transform and a margin count, and so does a box of the page itself.
        ("", &["width: 100px; height: 50px; transform: translateX(300px)"], 120., 0.),
        ("", &["width: 200px; height: 50px; margin-left: 200px"], 120., 0.),
        ("body { width: 400px }", &[LINE], 120., 0.),
        // Without an area nothing counts, and nothing that the window places above the page or beside it. In a page that
        // holds it, it counts with the rest.
        ("", &["width: 600px; height: 0"], 0., 0.),
        ("body { width: 400px }", &[FIXED], 0., 0.),
        ("", &[LINE, "position: absolute; top: -50px; left: 0; width: 600px; height: 50px"], 0., 0.),
        ("html { overflow: auto } body { position: absolute; top: -100px; width: 400px }", &[LINE], 0., 0.),
        ("", &[LINE, "position: absolute; top: 300px; left: -700px; width: 600px; height: 50px"], 0., 0.),
        ("", &[LINE, "position: absolute; top: 300px; left: 0; width: 600px; height: 0"], 0., 0.),
        ("", &[LINE, "position: relative; top: -300px; width: 600px; height: 50px"], 320., 0.),
        ("body { position: relative }", &[LINE, "position: absolute; top: 300px; left: -700px; width: 600px; height: 50px"], 0., 190.),
        ("html { width: 400px }", &[FIXED], 120., 0.),
        ("html { width: 400px } body { position: fixed; width: 100% }", &[LINE], 120., 0.),
        // A hidden box counts as a visible one does.
        ("", &["width: 600px; height: 500px; flex-shrink: 0; visibility: hidden"], 320., 340.),
        ("", &["width: 20px; height: 20px; visibility: hidden > width: 600px; height: 500px; flex-shrink: 0"], 320., 340.),
        ("", &["height: 5px; flex-shrink: 0 > position: absolute; top: 700px; width: 10px; height: 20px"], 0., 560.),
        // What runs out of a box without an area counts, unless that box cuts it.
        ("", &[LINE, "width: 600px; height: 0 > width: 400px; height: 300px; flex-shrink: 0"], 320., 240.),
        ("", &[LINE, "width: 600px; height: 0; overflow: hidden > width: 400px; height: 300px; flex-shrink: 0"], 0., 0.),
        ("", &[LINE, "width: 600px; height: 0 > position: fixed; top: 0; left: 0; width: 600px; height: 500px"], 0., 0.),
        // What is placed from such a box, or runs out of it on one side only.
        (CUT, &[LINE, "position: relative; width: 100px; height: 0 > position: absolute; top: 0; left: 0; width: 600px; height: 500px"], 0., 0.),
        ("", &["width: 100px; height: 0; transform: translateX(0) > position: fixed; top: 0; left: 0; width: 600px; height: 500px"], 320., 340.),
        ("", &["width: 200px; height: 50px; overflow-y: clip > width: 400px; height: 500px; flex-shrink: 0"], 120., 0.),
        ("", &["width: 50px; height: 150px; margin-left: 200px; transform: rotate(-90deg)"], 20., 0.),
        // Boxes of the page: beside the window, without an area, and with margins.
        ("body { position: absolute; left: -100px }", &["width: 50px; height: 500px"], 0., 0.),
        ("html { position: relative } body { width: 400px }", &["position: absolute; top: 0; left: 0; width: 50px; height: 50px"], 0., 0.),
        ("html { width: 280px; margin: 0 20px }", &[FIXED], 40., 0.),
        // A body that cuts below and scrolls sideways by itself.
        ("html { overflow: auto } body { overflow-y: hidden }", &[WIDE], 320., 340.),
        ("html { direction: rtl }", &[LINE, "position: absolute; top: 300px; right: -700px; width: 600px; height: 50px"], 0., 0.),
        ("html { overflow: auto } body { overflow: auto } #root { width: 400px }", &["width: 50px; height: 100px"], 120., 0.),
        // What runs out to the left of a body that scrolls from its left end, in a page that reads from the right.
        ("html { overflow: auto; direction: rtl } body { overflow: auto; direction: ltr } #root { direction: rtl }", &["width: 600px; height: 50px; flex-shrink: 0"], 0., 0.),
        // A body that scrolls also goes to what is fixed in it.
        ("html { overflow: auto } body { overflow: auto; transform: translateX(0) }", &[LINE, FIXED], 320., 400.),
        // A parent without a box of its own, in a page that starts beside the corner of the window.
        ("body { margin: 20px 40px }", &["display: contents > width: 600px; height: 500px; flex-shrink: 0"], 360., 380.),
        ("body { margin: 20px 40px }", &["display: contents > position: absolute; top: 0; left: 0; width: 600px; height: 500px"], 320., 340.),
        ("body { position: relative; left: 40px }", &["display: contents > width: 400px; height: 50px; transform: scale(2)"], 360., 0.),
        // One edge past the window, or a start before it.
        ("html { overflow-y: auto } body { overflow-x: hidden }", &["height: 400px", "position: absolute; top: 0; right: -100px; width: 600px; height: 30px"], 100., 240.),
        ("html { overflow: auto } body { overflow-y: hidden }", &["width: 600px; height: 500px; flex-shrink: 0; margin-left: -50px"], 270., 340.),
        ("html { overflow: auto } body { overflow-x: auto; overflow-y: clip }", &[WIDE], 320., 340.),
        // A body that keeps one axis, and who is in it.
        ("html { overflow: auto } body { overflow-y: hidden }", &["height: 400px", "position: absolute; top: 0; left: 0; width: 600px; height: 30px"], 320., 240.),
        ("html { overflow: auto } body { overflow-y: hidden; position: relative }", &["height: 400px", "position: absolute; top: 0; left: 0; width: 600px; height: 30px"], 320., 240.),
        ("html { overflow: auto } body { overflow-y: hidden } #root { position: relative }", &["height: 400px", "position: absolute; top: 0; left: 0; width: 600px; height: 30px"], 320., 240.),
        ("html { overflow: auto } body { overflow-y: hidden; position: absolute }", &["width: 50px; height: 400px", "position: absolute; top: 0; left: 0; width: 600px; height: 30px"], 550., 240.),
        ("html { overflow: auto } body { overflow-y: hidden }", &["height: 400px", FIXED], 0., 240.),
        ("html { overflow: auto } body { overflow-y: clip }", &["height: 400px", FIXED], 0., 240.),
        // The page ends at the right end of a body that is wider than the window or starts beside it.
        ("html { overflow: auto } body { overflow-x: clip; width: 400px }", &["height: 500px"], 120., 340.),
        ("html { overflow: auto } body { overflow-x: clip; width: 400px }", &["height: 500px", FIXED], 120., 340.),
        ("html { overflow: scroll; width: 100%; position: relative; margin: 5px 6px 2px } body { position: absolute; width: 100%; margin: 16px 9px 20px; overflow-x: hidden }", &["height: 400px"], 15., 261.),
        // A filter that is no value holds nothing. Beside `hidden` a `clip` stays one, and the box as high as its content.
        ("body { margin-top: 20px; height: 100px; --f: nope(1px); filter: var(--f) }", &["position: absolute; top: 0; left: 0; width: 100px; height: 450px"], 0., 290.),
        ("body { margin-top: 20px; height: 100px; filter: blur(1px) }", &["position: absolute; top: 0; left: 0; width: 100px; height: 450px"], 0., 310.),
        ("html { height: 75px; display: flex; flex-direction: column; align-items: flex-start; overflow: auto } body { overflow: hidden clip }", &["height: 261px; width: 50px"], 0., 101.),
        // What runs out of a view counts, unless the view or the body keeps it.
        ("", &["width: 200px; height: 50px > width: 400px; height: 20px; flex-shrink: 0"], 120., 0.),
        ("", &["width: 200px; height: 50px; border-left: 10px solid > width: 400px; height: 20px; flex-shrink: 0"], 130., 0.),
        ("", &["width: 200px; height: 50px; overflow: hidden > width: 400px; height: 20px; flex-shrink: 0"], 0., 0.),
        ("", &["width: 200px; height: 50px; overflow-x: clip > width: 400px; height: 20px; flex-shrink: 0"], 0., 0.),
        ("", &["width: 200px; height: 50px; transform: scale(2) > width: 300px; height: 20px; flex-shrink: 0"], 220., 0.),
        ("", &["width: 200px; height: 50px > width: 600px; height: 20px; flex-shrink: 0; transform: scale(0.5)"], 170., 0.),
        ("", &["width: 200px; height: 50px; transform: translateX(50px) > width: 400px; height: 20px; flex-shrink: 0 > width: 500px; height: 10px; flex-shrink: 0"], 270., 0.),
        ("", &["width: 200px; height: 50px > width: 400px; height: 20px; flex-shrink: 0; transform: translateX(-300px)"], 0., 0.),
        (CUT, &["width: 200px; height: 50px > width: 400px; height: 20px; flex-shrink: 0"], 0., 0.),
        ("html { overflow: auto } body { overflow-y: hidden }", &["width: 200px; height: 50px > width: 400px; height: 20px; flex-shrink: 0"], 120., 0.),
        ("html { overflow: auto } body { overflow: auto }", &["width: 200px; height: 50px > width: 400px; height: 20px; flex-shrink: 0"], 120., 0.),
        (CUT, &["position: absolute; top: 0; left: 0; width: 200px; height: 50px > width: 400px; height: 20px; flex-shrink: 0"], 120., 0.),        // A box before the start of the page counts as soon as what runs out of it reaches in.
        ("", &["height: 50px", "position: absolute; left: -300px; top: 30px; width: 100px; height: 50px > width: 400px; height: 247px; flex-shrink: 0"], 0., 117.),
        ("", &["height: 50px", "position: absolute; left: -300px; top: 30px; width: 100px; height: 276px > width: 20px; height: 20px; position: relative; left: 320px"], 0., 146.),
        ("", &["height: 50px", "position: absolute; left: -300px; top: 30px; width: 100px; height: 276px > width: 200px; height: 20px; flex-shrink: 0"], 0., 0.),
        ("", &["height: 50px", "position: absolute; top: -300px; left: 30px; width: 500px; height: 50px > width: 20px; height: 300px; flex-shrink: 0"], 0., 0.),
        ("html { direction: rtl }", &["height: 50px", "position: absolute; right: -300px; top: 30px; width: 100px; height: 276px > width: 20px; height: 20px; position: relative; right: 320px"], 0., 146.),
        ("html { direction: rtl }", &["height: 50px", "position: absolute; right: -300px; top: 30px; width: 100px; height: 276px > width: 200px; height: 20px; flex-shrink: 0"], 0., 0.),
    ];
    let mut wrong = vec![];
    for (css, kids, right, down) in cases {
        let (got_right, got_down) = unsafe {
            let mut doc = page(&format!("body {{ margin: 0 }} {css}"), kids);
            doc.commit(WINDOW.0, WINDOW.1);
            let PageExtent { width, height, scrolls_sideways } = doc.page_extent();
            assert_eq!(height, doc.content_height());
            (if scrolls_sideways { (width - WINDOW.0).max(0.) } else { 0. }, (height - WINDOW.1).max(0.))
        };
        if (got_right - right).abs() > 0.5 || (got_down - down).abs() > 0.5 {
            wrong.push(format!("{css} | {kids:?}: Chromium {right} {down}, core {got_right} {got_down}"));
        }
    }
    assert!(wrong.is_empty(), "{} of {} pages differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

/// A `body` without a width, and all that runs out of it. Beside `html` it counts where one of these lies past the start of
/// the page. The same in both directions, and also by what is in `#root`. The numbers are of Chromium.
#[test]
fn a_body_without_a_width_counts_when_something_in_it_lies_in_the_page() {
    const KIDS: [&str; 7] = ["START: -80px", "START: 20px", "START: -50px", "END: -80px", "END: 20px", "END: -50px", ""];
    let bodies = [
        ("position: absolute", [(0., 0.), (0., 240.), (0., 0.), (0., 240.), (0., 0.), (0., 240.), (0., 240.)]),
        ("position: absolute; START: 0", [(0., 0.), (0., 240.), (0., 0.), (0., 240.), (0., 0.), (0., 240.), (0., 240.)]),
        ("position: absolute; END: 0", [(0., 240.), (70., 240.), (0., 240.), (80., 240.), (0., 240.), (50., 240.), (50., 240.)]),
        ("position: relative", [(0., 240.), (0., 240.), (0., 240.), (0., 240.), (0., 240.), (0., 240.), (0., 240.)]),
        ("", [(0., 0.), (0., 0.), (0., 0.), (80., 0.), (0., 0.), (50., 0.), (0., 240.)]),
    ];
    // For each position of `#root` a long child in a short body and a short one in a long body, for three positions of `body`.
    let roots = [
        ("position: absolute", [140., 240., 140., 240., 140., 0.]),
        ("position: absolute; START: 30px", [140., 240., 140., 240., 140., 0.]),
        ("position: absolute; START: -90px", [0., 0., 140., 240., 0., 0.]),
        ("position: relative; START: -60px", [0., 0., 140., 240., 140., 240.]),
        ("position: relative; START: 60px", [140., 240., 140., 240., 140., 240.]),
    ];
    let mut pages: Vec<(String, String, (f32, f32))> = vec![];
    for (body, ways) in bodies {
        for (kid, way) in KIDS.into_iter().zip(ways) {
            let placed = if kid.is_empty() { String::new() } else { format!("; position: absolute; top: 0; {kid}") };
            pages.push((format!("body {{ {body}; width: 0; height: 400px }}"), format!("width: 50px; height: 50px{placed}"), way));
        }
    }
    for (root, downs) in roots {
        for (i, down) in downs.into_iter().enumerate() {
            let body = ["position: absolute", "position: relative", ""][i / 2];
            let (long, kid) = if i % 2 == 0 { (30, 300) } else { (400, 50) };
            let css = format!("body {{ {body}; width: 0; height: {long}px }} #root {{ {root} }}");
            pages.push((css, format!("width: 50px; height: {kid}px; flex-shrink: 0"), (0., down)));
        }
    }
    let mut wrong = vec![];
    for (direction, start, end) in [("ltr", "left", "right"), ("rtl", "right", "left")] {
        let physical = |text: &str| text.replace("START", start).replace("END", end);
        for (css, kid, way) in &pages {
            let (css, kid) = (physical(css), physical(kid));
            let got = unsafe {
                let mut doc = page(&format!("html {{ height: 100px; direction: {direction} }} body {{ margin: 0 }} {css}"), &[&kid]);
                doc.commit(WINDOW.0, WINDOW.1);
                let extent = doc.page_extent();
                ((extent.width - WINDOW.0).max(0.), (extent.height - WINDOW.1).max(0.))
            };
            if got != *way {
                wrong.push(format!("{direction} {css} | {kid}: Chromium {way:?}, core {got:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// An absolute `body` or `#root` beside `html`, which is no containing block. It counts as one with all that runs out of it,
/// and not at all if that lies above the page or before its start. The same in both directions. The numbers are of Chromium.
#[test]
fn a_page_box_beside_html_counts_as_one_with_what_runs_out_of_it() {
    const SIZES: [&str; 4] = ["width: 500px; height: 50px", "width: 50px; height: 300px", "width: 50px; height: 0", "width: 0; height: 50px"];
    const KIDS: [&str; 2] = ["width: 500px; height: 20px; flex-shrink: 0", "width: 20px; height: 300px; flex-shrink: 0"];
    // For each size both children.
    let cases = [
        ("top: -400px", [(0., 0.), (0., 0.), (0., 0.), (0., 0.), (0., 0.), (0., 0.), (0., 0.), (0., 0.)]),
        ("top: -40px", [(220., 0.), (220., 100.), (220., 100.), (0., 100.), (0., 0.), (0., 100.), (220., 0.), (0., 100.)]),
        ("top: -50px", [(0., 0.), (220., 90.), (220., 90.), (0., 90.), (0., 0.), (0., 90.), (0., 0.), (0., 90.)]),
        ("START: -90px", [(130., 0.), (130., 140.), (130., 140.), (0., 0.), (130., 0.), (0., 0.), (130., 0.), (0., 0.)]),
        ("START: -40px", [(180., 0.), (180., 140.), (180., 140.), (0., 140.), (180., 0.), (0., 140.), (180., 0.), (0., 0.)]),
    ];
    let mut wrong = vec![];
    for (direction, start) in [("ltr", "left"), ("rtl", "right")] {
        for name in ["body", "#root"] {
            for (at, ways) in cases {
                for (i, way) in ways.into_iter().enumerate() {
                    let css = format!("{name} {{ position: absolute; {}; {} }}", at.replace("START", start), SIZES[i / 2]);
                    let got = unsafe {
                        let mut doc = page(&format!("html {{ height: 100px; direction: {direction} }} body {{ margin: 0 }} {css}"), &[KIDS[i % 2]]);
                        doc.commit(WINDOW.0, WINDOW.1);
                        let extent = doc.page_extent();
                        ((extent.width - WINDOW.0).max(0.), (extent.height - WINDOW.1).max(0.))
                    };
                    if got != way {
                        wrong.push(format!("{direction} {css} | {}: Chromium {way:?}, core {got:?}", KIDS[i % 2]));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// A page with a child of the width of the window and one of 600px at its start, in both directions: how far the app
/// scrolls it sideways, and whether a finger does. At first the other child is at the left edge of the window.
#[test]
fn a_page_that_no_finger_moves_sideways_still_has_its_width() {
    const CUT: &str = "html { overflow-y: auto } body { overflow-x: hidden }";
    let cases = [
        ("", "static", 320., true),
        ("", "absolute", 320., true),
        ("", "fixed", 0., false),
        ("body { overflow-x: hidden }", "static", 320., false),
        ("body { overflow-x: hidden }", "absolute", 320., false),
        ("body { overflow-x: hidden }", "fixed", 0., false),
        ("html { overflow-y: clip } body { overflow-x: hidden }", "static", 0., false),
        ("html { overflow-x: clip }", "static", 320., false),
        ("html { overflow-x: clip }", "absolute", 320., false),
        ("", "static", 0., false),
        ("", "absolute", 320., true),
        ("", "fixed", 0., false),
        ("html { position: relative }", "absolute", 320., true),
        ("html { position: relative }", "fixed", 0., false),
        ("html { position: absolute; width: 100% }", "absolute", 320., true),
        ("html { position: absolute; width: 100% }", "fixed", 0., false),
        ("body { position: relative }", "absolute", 0., false),
        ("body { transform: translateX(0) }", "absolute", 0., false),
        ("body { transform: translateX(0) }", "fixed", 0., false),
        ("html { position: absolute; width: 100% }", "static", 0., false),
        ("body { position: absolute; width: 100%; overflow: visible }", "static", 320., true),
        ("html { width: 400px } #root { position: fixed; width: 100% }", "static", 120., true),
        ("#root { position: relative }", "absolute", 0., false),
        ("html { position: fixed; width: 100% }", "static", 0., false),
        ("html { position: fixed; width: 100% }", "absolute", 0., false),
        ("html { position: fixed; width: 100% }", "fixed", 0., false),
    ];
    let mut wrong = vec![];
    for (i, (css, position, range, finger)) in cases.into_iter().enumerate() {
        // From the tenth row on html takes the window, and body cuts.
        let cut = if i < 9 { "" } else { CUT };
        for (direction, side, sign) in [("ltr", "left", 1.), ("rtl", "right", -1.)] {
            let (got, want) = unsafe {
                let css = format!("html {{ direction: {direction} }} body {{ margin: 0 }} {cut} {css}");
                let kid = format!("position: {position}; top: 0; {side}: 0; width: 600px; height: 30px");
                let mut doc = page(&css, &["height: 400px", &kid]);
                doc.commit(WINDOW.0, WINDOW.1);
                let (root, child) = (doc.root, (&(*doc.root).children)[0]);
                let extent = doc.page_extent();
                let start = (*root).scroll_x;
                let moves = extent.scrolls_sideways && extent.width > WINDOW.0;
                let first = bounding_client_rect(child).x;
                doc.scroll_to(root, sign * 100., 0., false);
                let after = bounding_client_rect(child).x;
                // The window holds a fixed `#root`, and only `html` scrolls.
                let way = if css.contains("#root { position: fixed") { 0. } else { f32::min(range, 100.) };
                // The offset of the host counts from the left.
                let from = if sign < 0. { range } else { 0. };
                let got = (extent.width.max(WINDOW.0) - WINDOW.0, moves, start, first, after);
                (got, (range, finger, from, 0., -sign * way))
            };
            if got != want {
                wrong.push(format!("{direction} {cut} {css} | {position}: Chromium {want:?}, core {got:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{} pages differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// No native host scrolls `body` in the page. So where Chromium does, the page moves as far as the page and `body` move there
/// together. In each row the page alone has no range, and the numbers are those of `body`.
#[test]
fn a_body_that_scrolls_by_itself_moves_the_page_to_what_it_scrolls_to() {
    const TALL: &str = "width: 50px; height: 400px; flex-shrink: 0";
    const WIDE: &str = "width: 600px; height: 30px; flex-shrink: 0";
    const ABOVE: &str = "position: absolute; top: -50px; left: 0; width: 50px; height: 500px";
    const BESIDE: &str = "position: absolute; top: -50px; left: -700px; width: 150px; height: 500px";
    let cases = [
        ("html { overflow-x: hidden; overflow-y: auto } body { overflow: auto; height: 100px }", TALL, 0., 300.),
        ("html { overflow: auto } body { overflow: auto; height: 100px }", TALL, 0., 300.),
        ("html { overflow: auto } body { overflow: auto; height: 100px }", WIDE, 320., 0.),
        ("html { overflow: auto } body { overflow-x: hidden; overflow-y: auto; height: 100px }", TALL, 0., 300.),
        ("html { overflow: auto } body { overflow: auto; height: 100px; position: fixed; width: 100% }", TALL, 0., 300.),
        ("html { overflow: auto } body { overflow: auto; height: 100px; position: fixed; width: 100% }", WIDE, 320., 0.),
        ("html { overflow: auto } body { overflow-x: hidden; overflow-y: auto; height: 100px; position: fixed; width: 400px }", TALL, 0., 300.),
        ("html { overflow: auto; position: fixed; width: 100% } body { overflow: auto; height: 100px }", TALL, 0., 300.),
        ("html { overflow: auto; position: fixed; width: 100%; height: 500px } body { overflow: auto; height: 100px }", TALL, 0., 300.),
        ("html { overflow: auto } body { overflow-x: hidden; overflow-y: auto; height: 100px; position: fixed; width: 400px }", WIDE, 0., 0.),
        ("html { overflow: auto; position: fixed; width: 100% } body { overflow: auto; height: 100px }", WIDE, 320., 0.),
        ("html { overflow-y: auto; position: fixed; width: 100% } body { overflow-x: hidden }", TALL, 0., 0.),
        // A fixed body that is larger than the window, and does not scroll on that side.
        ("html { overflow: auto } body { overflow-x: auto; overflow-y: hidden; height: 300px; position: fixed; width: 100% }", TALL, 0., 0.),
        ("html { overflow: auto } body { overflow: auto; height: 100px; position: fixed; width: 400px }", "width: 390px; height: 30px; flex-shrink: 0", 0., 0.),
        ("html { overflow: auto } body { overflow: auto; position: fixed; width: 100% }", TALL, 0., 0.),
        ("html { overflow: auto } body { overflow: auto; position: fixed; width: 400px }", WIDE, 200., 0.),
        ("html { overflow: auto } body { overflow: auto; height: 100px; filter: blur(1px) }", ABOVE, 0., 350.),
        ("html { overflow: auto } body { overflow: auto; height: 100px; filter: blur(1px) }", BESIDE, 0., 0.),
        ("html { overflow: auto; position: fixed; width: 100% } body { overflow: auto; height: 100px; position: relative }", BESIDE, 0., 0.),
    ];
    reaches(&cases);
}

/// No native host scrolls `#root` in the page, as an app shell of `html, body, #root { height: 100% }` asks for. So the page
/// moves as far as Chromium moves the page, `body` and `#root` together, and what `#root` holds can be reached.
#[test]
fn a_root_that_scrolls_by_itself_moves_the_page_to_what_it_scrolls_to() {
    const WIDE: &str = "width: 600px; height: 500px; flex-shrink: 0";
    const PLACED: &str = "position: absolute; top: 0; left: 0; width: 600px; height: 500px";
    const FIXED: &str = "position: fixed; top: 0; left: 0; width: 600px; height: 500px";
    let cases = [
        ("#root { overflow: auto }", WIDE, 320., 340.),
        ("#root { overflow: scroll }", WIDE, 320., 340.),
        // One `auto` makes the other axis `auto` too, unless that cuts.
        ("#root { overflow-x: auto }", WIDE, 320., 340.),
        ("#root { overflow-y: auto }", WIDE, 320., 340.),
        ("#root { overflow: auto hidden }", WIDE, 320., 0.),
        ("#root { overflow: hidden auto }", WIDE, 0., 340.),
        ("#root { overflow: hidden }", WIDE, 0., 0.),
        ("#root { overflow: clip }", WIDE, 0., 0.),
        // What cuts or holds `#root` itself does not hide what it scrolls.
        ("body { overflow: hidden } #root { overflow: auto }", WIDE, 320., 340.),
        ("html { overflow: auto } body { overflow: hidden } #root { overflow: auto }", WIDE, 320., 340.),
        ("#root { overflow: auto; position: fixed; width: 100% }", WIDE, 320., 340.),
        ("body { position: fixed; width: 100% } #root { overflow: auto }", WIDE, 320., 340.),
        // Each of the three goes as far as it does alone.
        ("html { overflow: auto } body { overflow: auto } #root { overflow: auto; height: 400px }", WIDE, 320., 340.),
        ("#root { overflow: auto; height: 300px }", WIDE, 320., 340.),
        ("#root { overflow: auto; height: 100px }", WIDE, 320., 400.),
        ("#root { overflow: auto; height: auto }", WIDE, 320., 340.),
        ("body { padding-bottom: 50px } #root { overflow: auto; flex-shrink: 0 }", WIDE, 320., 390.),
        ("#root { overflow: auto; padding: 5px }", WIDE, 330., 350.),
        ("#root { overflow: auto }", "width: 50px; height: 300px; flex-shrink: 0; margin-bottom: 20px", 0., 160.),
        // Only what `#root` places is in it.
        ("#root { overflow: auto }", PLACED, 320., 340.),
        ("#root { overflow: auto; position: relative }", PLACED, 320., 340.),
        ("#root { overflow: auto }", FIXED, 0., 0.),
        ("#root { overflow: auto; transform: translateX(0) }", FIXED, 320., 340.),
        ("#root { overflow: auto; display: contents }", WIDE, 320., 340.),
    ]
    .map(|(css, kid, right, down)| (format!("html, body, #root {{ height: 100% }} {css}"), kid, right, down));
    reaches(&cases.each_ref().map(|(css, kid, right, down)| (css.as_str(), *kid, *right, *down)));
}

/// A limit: in a flex `html` the layout leaves a margin that goes through a `#root` with a height out of the height of
/// `body`, as in each box of a flex box (148 high, Chromium 188). A `body` that cuts then hides the last 28px, and the page
/// does not go there. Chromium scrolls 28. In an ordinary `html` it is right, see the first table.
#[test]
fn in_a_flex_html_a_body_that_cuts_ends_before_a_margin_that_goes_through_root() {
    let css = "body { margin: 0 } html { display: flex; flex-direction: column; overflow: auto } body { overflow: hidden; border: 2px solid } #root { height: 144px }";
    reaches(&[(css, "width: 50px; height: 330px; margin: 40px 0 13px; flex-shrink: 0", 0., 0.)]);
}

/// A part of a height that comes from the content is none (CSS 2.2 §10.5). The margins above and below such a `#root`, or one
/// without a height, are one when it is empty (§8.3.1). The numbers are of Chromium.
#[test]
fn the_margins_of_an_empty_root_with_a_part_of_no_height_are_one() {
    const NOTHING: &str = "position: absolute; top: 0; left: 0; width: 1px; height: 1px";
    const FLAT: &str = "display: block; width: 30px; height: 0; margin: 11px 0 12px";
    let mut cases = vec![];
    for kid in [NOTHING, FLAT] {
        for (body, root) in [
            ("", "height: 100%"),
            ("", "height: 50%"),
            ("", "height: calc(100% - 5px)"),
            ("", "height: 0"),
            ("", "min-height: 0%"),
            ("", "min-height: 100%"),
            ("", "max-height: 100%"),
            ("height: 100%", "height: 100%"),
        ] {
            for margin in ["14px 0 9px", "14px 0 0", "0 0 9px"] {
                cases.push((format!("html {{ overflow: auto }} body {{ overflow: auto; {body} }} #root {{ {root}; margin: {margin} }}"), kid));
            }
        }
    }
    reaches(&cases.iter().map(|(css, kid)| (css.as_str(), *kid, 0., 0.)).collect::<Vec<_>>());
}

/// A `#root` with a height of its own keeps the margin below it, and the margins of what is in it.
#[test]
fn the_margin_below_a_root_with_a_height_of_its_own_stays_there() {
    const NOTHING: &str = "position: absolute; top: 0; left: 0; width: 1px; height: 1px";
    const BOX: &str = "display: block; width: 30px; height: 20px; margin-bottom: 31px";
    let page = |html, body, root| format!("html {{ overflow: auto; {html} }} body {{ overflow: auto; {body} }} #root {{ {root}; margin: 14px 0 9px }}");
    let all = page("height: 100%", "height: 100%", "height: 100%");
    let (length, placed) = (page("", "height: 60px", "height: 100%"), page("", "position: absolute; top: 0; bottom: 20px; width: 50px", "height: 100%"));
    let (row, flat) = (page("display: flex; height: 100px", "", "height: 100%"), page("", "", "height: 0"));
    let grid = page("display: grid; height: 100px", "", "height: 100%");
    reaches(&[
        (&all, NOTHING, 0., 23.),
        (&all, BOX, 0., 23.),
        (&length, NOTHING, 0., 23.),
        (&length, BOX, 0., 23.),
        (&placed, NOTHING, 0., 23.),
        (&placed, BOX, 0., 23.),
        (&row, BOX, 0., 23.),
        (&grid, NOTHING, 0., 23.),
        (&grid, BOX, 0., 23.),
        (&flat, BOX, 0., 11.),
    ]);
}

/// A limit. The layout makes a box as large as its content 23px high around an empty box with these margins, where Chromium
/// makes it 27px. So a `body` of that form scrolls by the 4px that it is too low, and in Chromium not at all. When the
/// layout is repaired, both numbers here change together.
#[test]
fn a_box_as_large_as_its_content_is_too_low_around_an_empty_one_with_margins() {
    const EMPTY: &str = "display: block; width: 30px; height: 0; margin: 11px 0 27px";
    unsafe {
        let ordinary = format!("display: block; position: absolute; top: 0; left: 0; width: 50px > display: block; height: 0; margin: 14px 0 9px > {EMPTY}");
        let mut doc = page("body { margin: 0 }", &[&ordinary]);
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(bounding_client_rect((&(*doc.root).children)[0]).h, 23., "an ordinary box");
    }
    let root = "html { display: flex; overflow: auto } body { overflow: auto } #root { height: 0; margin: 14px 0 9px }";
    reaches(&[(root, EMPTY, 0., 4.)]);
}

/// How far each page with one box goes to the right and down.
fn reaches(cases: &[(&str, &str, f32, f32)]) {
    let mut wrong = vec![];
    for &(css, kid, right, down) in cases {
        let got = unsafe {
            let mut doc = page(&format!("body {{ margin: 0 }} {css}"), &[kid]);
            doc.commit(WINDOW.0, WINDOW.1);
            let extent = doc.page_extent();
            assert_eq!(doc.host.page_heights.last().copied().unwrap_or(extent.height), extent.height);
            ((extent.width - WINDOW.0).max(0.), (extent.height - WINDOW.1).max(0.))
        };
        if got != (right, down) {
            wrong.push(format!("{css} | {kid}: Chromium {right} {down}, core {got:?}"));
        }
    }
    assert!(wrong.is_empty(), "{} pages differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// How far a page that reads from right to left goes to the left.
#[test]
fn a_page_from_right_to_left_reaches_what_the_window_places() {
    let cases = [
        ("", "position: absolute; top: 0; right: 0; width: 600px; height: 30px", 320.),
        ("", "display: contents > position: absolute; top: 0; right: 0; width: 600px; height: 30px", 320.),
        ("", "position: absolute; top: -50px; right: 0; width: 600px; height: 50px", 0.),
        ("", "position: absolute; top: 10px; right: 0; width: 600px; height: 0", 0.),
        ("body { position: relative }", "position: absolute; top: 0; right: 0; width: 600px; height: 30px", 320.),
        ("html { position: relative; left: 200px } body { position: absolute; left: -100px; width: 100% }", "height: 50px", 0.),
        ("html { width: 280px; margin: 0 20px }", "position: fixed; top: 0; left: 0; width: 20px; height: 20px", 40.),
    ];
    for (css, kid, range) in cases {
        let got = unsafe {
            let mut doc = page(&format!("html {{ direction: rtl }} body {{ margin: 0 }} {css}"), &[kid]);
            doc.commit(WINDOW.0, WINDOW.1);
            doc.page_extent().width - WINDOW.0
        };
        assert_eq!(got, range, "{css} | {kid}");
    }
}

/// A text that runs out of its box counts with all its letters, from the inner edge of the border on.
#[test]
fn a_text_that_runs_out_of_its_box_makes_the_page_wider() {
    for (border, edge) in [("", 0.), ("; border-left: 10px solid", 10.)] {
        unsafe {
            let mut doc = page("body { margin: 0 }", &[]);
            let text = doc.create_node(Tag::Text);
            doc.set_attr(text, "style", Some(&format!("width: 100px; height: 30px; white-space: nowrap{border}")));
            doc.set_text(text, "one line with many more letters than fit into the window of this page");
            doc.insert_node(doc.root, text, null_mut());
            doc.commit(WINDOW.0, WINDOW.1);
            let letters = doc.node_scroll_metrics(text).0.0;
            assert!(letters > WINDOW.0, "{letters}");
            assert_eq!(doc.page_extent().width, edge + letters, "{border}");
        }
    }
}

/// What a renderer does to a tall box in one commit, and where a page that was scrolled to 300 is then. A keyed move is
/// one insertion of the same node. A new key or another parent removes the node and makes a new one.
#[test]
fn a_commit_that_moves_or_replaces_the_tall_box_keeps_the_place_of_the_page() {
    for (act, height, top) in [("move", 1500., 300.), ("replace", 1500., 300.), ("remove", WINDOW.1, 0.)] {
        unsafe {
            let mut doc = page("body { margin: 0 }", &["height: 1500px; flex-shrink: 0", "height: 0"]);
            doc.commit(WINDOW.0, WINDOW.1);
            let (root, tall) = (doc.root, (&(*doc.root).children)[0]);
            doc.scroll_to(root, 0., 300., false);
            if act != "move" {
                doc.remove_node(root, tall);
            }
            if act != "remove" {
                let node = if act == "move" { tall } else { doc.create_node(Tag::View) };
                doc.set_attr(node, "style", Some("height: 1500px; flex-shrink: 0"));
                doc.insert_node(root, node, null_mut());
            }
            doc.commit(WINDOW.0, WINDOW.1);
            let got = (doc.page_extent().height.max(WINDOW.1), (*root).scroll_y);
            assert_eq!(got, (height, top), "{act}");
        }
    }
}

/// Each page at the first layout, after the app scrolls it to (40, 40), after its first child grows to 500 x 900, and after
/// that shrinks to 20 x 20: how far it scrolls to the right and down, and where it is. All numbers are of Chromium. Where
/// `body` scrolls by itself they are of the page and `body` together, both scrolled.
#[test]
fn a_page_keeps_its_place_while_its_content_grows_and_shrinks() {
    type Steps = [(f32, f32, f32, f32); 4];
    let cases: [(&str, &[&str], Steps); 16] = [
        // A wide child, from both sides, and where no finger moves the page sideways.
        ("", &["width: 600px; height: 500px; flex-shrink: 0"], [(320., 340., 0., 0.), (320., 340., 40., 40.), (220., 740., 40., 40.), (0., 0., 0., 0.)]),
        ("html { direction: rtl }", &["width: 600px; height: 500px; flex-shrink: 0"], [(320., 340., 320., 0.), (320., 340., 320., 40.), (220., 740., 220., 40.), (0., 0., 0., 0.)]),
        ("html { overflow-x: hidden }", &["width: 600px; height: 500px; flex-shrink: 0"], [(320., 340., 0., 0.), (320., 340., 40., 40.), (220., 740., 40., 40.), (0., 0., 0., 0.)]),
        // An absolute child of a static one: the page places it.
        ("", &["width: 20px; height: 50px; flex-shrink: 0", "width: 20px; height: 50px; flex-shrink: 0 > position: absolute; top: 0; left: 0; width: 600px; height: 400px"], [(320., 240., 0., 0.), (320., 240., 40., 40.), (320., 790., 40., 40.), (320., 240., 40., 40.)]),
        ("html { direction: rtl }", &["width: 20px; height: 50px; flex-shrink: 0", "width: 20px; height: 50px; flex-shrink: 0 > position: absolute; top: 0; right: 0; width: 600px; height: 400px"], [(320., 240., 320., 0.), (320., 240., 320., 40.), (320., 790., 320., 40.), (320., 240., 320., 40.)]),
        // `html` beside the corner, with a child without an area.
        ("html { position: relative; left: 40px }", &["width: 150px; height: 0; flex-shrink: 0 > width: 20px; height: 50px; flex-shrink: 0"], [(40., 0., 0., 0.), (40., 0., 40., 0.), (260., 740., 40., 0.), (40., 0., 40., 0.)]),
        // A transform to the left in a page that starts at the right, and one that turns a child down.
        ("html { direction: rtl }", &["width: 20px; height: 50px; flex-shrink: 0", "width: 150px; height: 50px; flex-shrink: 0; transform: translateX(-300px)"], [(170., 0., 170., 0.), (170., 0., 170., 0.), (220., 790., 220., 0.), (170., 0., 170., 0.)]),
        ("", &["width: 20px; height: 50px; flex-shrink: 0", "width: 20px; height: 400px; flex-shrink: 0; transform: rotate(90deg)"], [(0., 290., 0., 0.), (0., 290., 0., 40.), (220., 1140., 0., 40.), (0., 260., 0., 40.)]),
        // A `body` that scrolls by itself, from both sides.
        ("html { overflow: auto } body { overflow: auto; height: 100px }", &["width: 20px; height: 50px; flex-shrink: 0", "width: 600px; height: 400px; flex-shrink: 0"], [(320., 350., 0., 0.), (320., 350., 40., 40.), (320., 1200., 40., 40.), (320., 320., 40., 40.)]),
        ("html { direction: rtl; overflow: auto } body { overflow: auto; height: 100px }", &["width: 20px; height: 50px; flex-shrink: 0", "width: 600px; height: 400px; flex-shrink: 0"], [(320., 350., 320., 0.), (320., 350., 320., 40.), (320., 1200., 320., 40.), (320., 320., 320., 40.)]),
        // What is fixed in such a `body`, and what ends above its start.
        ("html { overflow: auto } body { overflow: auto; height: 100px; filter: blur(1px) }", &["width: 20px; height: 50px; flex-shrink: 0", "position: fixed; top: 0; left: 0; width: 600px; height: 400px"], [(320., 300., 0., 0.), (320., 300., 40., 40.), (320., 800., 40., 40.), (320., 300., 40., 40.)]),
        ("html { overflow: auto } body { overflow: auto; height: 100px; filter: blur(1px) }", &["width: 20px; height: 50px; flex-shrink: 0", "position: absolute; top: -600px; left: 0; width: 600px; height: 400px"], [(0., 0., 0., 0.), (0., 0., 0., 0.), (220., 800., 0., 0.), (0., 0., 0., 0.)]),
        // A `body` without an area.
        ("html { direction: rtl; margin: 0 20px; overflow: auto } body { overflow: auto; position: absolute }", &["width: 20px; height: 50px; flex-shrink: 0", "position: fixed; top: 0; left: 0; width: 20px; height: 20px"], [(0., 0., 0., 0.), (0., 0., 0., 0.), (240., 740., 240., 0.), (0., 0., 0., 0.)]),
        // A `body` that cuts.
        ("html { overflow: auto } body { overflow: hidden }", &["width: 20px; height: 50px; flex-shrink: 0", "width: 20px; height: 50px; flex-shrink: 0 > width: 600px; height: 400px; flex-shrink: 0"], [(0., 0., 0., 0.), (0., 0., 0., 0.), (0., 790., 0., 0.), (0., 0., 0., 0.)]),
        // The window holds the second child.
        ("", &["width: 20px; height: 50px; flex-shrink: 0", "position: fixed; top: 0; left: 0; width: 600px; height: 400px"], [(0., 0., 0., 0.), (0., 0., 0., 0.), (220., 740., 0., 0.), (0., 0., 0., 0.)]),
        // Hidden boxes.
        ("", &["width: 20px; height: 50px; flex-shrink: 0; visibility: hidden", "width: 600px; height: 400px; flex-shrink: 0; visibility: hidden"], [(320., 290., 0., 0.), (320., 290., 40., 40.), (320., 1140., 40., 40.), (320., 260., 40., 40.)]),
    ];
    let mut wrong = vec![];
    for (css, kids, want) in cases {
        let got: Steps = unsafe {
            let mut doc = page(&format!("body {{ margin: 0 }} {css}"), kids);
            let root = doc.root;
            let first = (&(*root).children)[0];
            ["", "scroll", "width: 500px; height: 900px; flex-shrink: 0", "width: 20px; height: 20px; flex-shrink: 0"].map(|step| {
                match step {
                    "scroll" => drop(doc.scroll_to(root, 40., 40., false)),
                    "" => {}
                    style => doc.set_attr(first, "style", Some(style)),
                }
                doc.commit(WINDOW.0, WINDOW.1);
                let extent = doc.page_extent();
                let range = |size: f32, window: f32| (size - window).max(0.);
                (range(extent.width, WINDOW.0), range(extent.height, WINDOW.1), (*root).scroll_x, (*root).scroll_y)
            })
        };
        if got != want {
            wrong.push(format!("{css} | {kids:?}:\n  Chromium {want:?}\n  core     {got:?}"));
        }
    }
    assert!(wrong.is_empty(), "{} pages differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// A transform that changes runs no layout, and the page still ends where the box is drawn. A transition counts when it is
/// over. All numbers are of Chromium.
#[test]
fn a_transform_that_changes_without_a_layout_moves_the_end_of_the_page() {
    const BOX: &str = "width: 50px; height: 50px; flex-shrink: 0";
    for (css, side, steps) in [
        ("", 1., [(400., 300., 170., 190.), (0., 0., 0., 0.), (200., 400., 0., 290.), (0., 0., 0., 0.)]),
        ("html { direction: rtl }", -1., [(400., 300., 170., 190.), (0., 0., 0., 0.), (300., 0., 70., 0.), (0., 0., 0., 0.)]),
    ] {
        // A new `style` attribute or class runs a layout. A state and a style of its own do not.
        for (by_state, transition) in [(false, ""), (true, ""), (true, "; transition: transform 100ms linear")] {
            unsafe {
                let to = |step: usize| format!("transform: translate({}px, {}px)", steps[step].0 * side, steps[step].1);
                let states = format!(".state {{ transform: translateX(0) }} .state:hover {{ {} }} .state:active {{ {} }}", to(0), to(2));
                let mut doc = page(&format!("body {{ margin: 0 }} {css} {states}"), &[&format!("{BOX}{transition}")]);
                let root = doc.root;
                let child = (&(*root).children)[0];
                // The first transform of a box runs a layout, because it holds fixed boxes from then on.
                if by_state {
                    doc.set_class_list(child, "state");
                } else {
                    doc.set_style(child, StyleKey::TranslateX, 0., UNIT_POINT);
                }
                doc.commit(WINDOW.0, WINDOW.1);
                let (runs, resting) = (doc.layout_runs, bounding_client_rect(child).x);
                let mut now = 0.;
                for (i, (x, y, right, down)) in steps.into_iter().enumerate() {
                    if by_state {
                        doc.input.set_hover(if i == 0 { child } else { null_mut() });
                        doc.input.set_active(if i == 2 { child } else { null_mut() });
                    } else {
                        doc.set_style(child, StyleKey::TranslateX, (x * side).into(), UNIT_POINT);
                        doc.set_style(child, StyleKey::TranslateY, y.into(), UNIT_POINT);
                    }
                    doc.commit(WINDOW.0, WINDOW.1);
                    for _ in 0..3 {
                        doc.tick_motion_and_flush(now);
                        now += 100.;
                    }
                    let extent = doc.page_extent();
                    let got = ((extent.width - WINDOW.0).max(0.), (extent.height - WINDOW.1).max(0.));
                    let case = format!("{css}{transition} {by_state}: {x}, {y}");
                    assert_eq!(got, (right, down), "{case}");
                    assert_eq!((*root).scroll_x, if side < 0. { right } else { 0. }, "{case}");
                    assert_eq!(bounding_client_rect(child).x, resting + x * side, "{case}");
                    doc.scroll_to(root, if side < 0. { 0. } else { 999. }, 999., false);
                    assert_eq!((*root).scroll_y, down, "{case}");
                    doc.scroll_to(root, if side < 0. { right } else { 0. }, 0., false);
                }
                assert_eq!(doc.layout_runs, runs, "{css}{transition} {by_state}");
            }
        }
    }
}

/// An open dialog lies above the page, and the page does not scroll to its end.
#[test]
fn an_open_dialog_in_the_page_does_not_make_it_longer() {
    unsafe {
        let mut doc = page("body { margin: 0 }", &["width: 50px; height: 50px; flex-shrink: 0", "width: 600px; height: 900px; flex-shrink: 0"]);
        let dialog = (&(*doc.root).children)[1];
        for (is_open, down) in [(false, 950.), (true, WINDOW.1), (false, 950.)] {
            if is_open {
                doc.show_modal(dialog);
            } else {
                doc.hide_overlay(dialog);
            }
            doc.commit(WINDOW.0, WINDOW.1);
            assert_eq!(doc.page_extent().height.max(WINDOW.1), down, "open {is_open}");
            assert_eq!(doc.page_extent().width > WINDOW.0, !is_open, "open {is_open}");
        }
        // Nor does its margin, in a body that scrolls by itself.
        let css = "body { margin: 0 } html { overflow: auto } body { overflow: auto } #root { display: block }";
        let mut doc = page(css, &["height: 500px", "height: 85px; margin: 8px 0 22px"]);
        let dialog = (&(*doc.root).children)[1];
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(doc.page_extent().height, 615., "SETUP: its margin counts");
        doc.show_modal(dialog);
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(doc.page_extent().height, 500.);
    }
}

/// The host gets the height of the content also when it is lower than the window. A box without a height counts with what
/// runs out of it, and a child that may shrink does not. The numbers are of Chromium, in a window that is 1 px high, where
/// a box has the styles of a `View`.
#[test]
fn what_runs_out_of_a_box_without_a_height_is_content_of_the_page() {
    const FIRST: &str = "height: 30px; flex-shrink: 0";
    const LOW: &str = "height: 0; flex-shrink: 0 > height: 100px; flex-shrink: 0";
    const SHRUNK: &str = "height: 0; flex-shrink: 0 > height: 100px";
    for (kids, height) in [(&[LOW][..], 100.), (&[FIRST, LOW], 130.), (&[SHRUNK], 0.), (&[FIRST, SHRUNK], 30.)] {
        unsafe {
            let mut doc = page("html, body, #root { height: 100%; margin: 0 }", kids);
            doc.commit(WINDOW.0, WINDOW.1);
            assert_eq!(doc.content_height(), height, "{kids:?}");
        }
    }
}

/// A root that wraps its content ends where the content is drawn.
#[test]
fn a_root_that_wraps_its_content_ends_where_a_transform_draws_it() {
    unsafe {
        let mut doc = page("body { margin: 0 }", &["height: 50px; flex-shrink: 0 > height: 100px; flex-shrink: 0; transform: translateY(-100px)"]);
        doc.set_wraps_content(true);
        doc.commit(WINDOW.0, 844.);
        assert_eq!(doc.content_height(), 50.);
    }
}

/// How far the page scrolls after each way to move a box without a layout. One axis alone counts, and an absolute box counts in
/// spite of what cuts around it. An animation counts when it is over, also when it ends where it stands or another state
/// takes its place in the middle. The numbers are of Chromium.
#[test]
fn each_way_to_move_a_box_without_a_layout_moves_the_end_of_the_page() {
    const BOX: &str = "width: 50px; height: 50px; flex-shrink: 0";
    const CUT: &str = "width: 100px; height: 50px; overflow: hidden; flex-shrink: 0 > position: absolute; width: 50px; height: 50px";
    const MOVED: &str = "transform: translateY(400px)";
    const TRANSITION: &str = "transform: translateY(400px); transition: transform 100ms linear";
    /// What comes 50 ms after the first state.
    enum Then {
        Stays,
        State(&'static str),
        Removed,
    }
    use Then::{Removed, Stays, State};
    let mut wrong = vec![];
    for (kid, first, then, right, down) in [
        (BOX, "transform: translateX(400px)", Stays, 170., 0.),
        (BOX, MOVED, Stays, 0., 290.),
        (CUT, MOVED, Stays, 0., 290.),
        (BOX, "animation: stay 100ms linear forwards", Stays, 0., 290.),
        (BOX, "animation: stay 100ms linear", Stays, 0., 0.),
        (BOX, "animation: down 100ms linear forwards", Stays, 0., 290.),
        (BOX, "animation: down 100ms linear", Stays, 0., 0.),
        (BOX, "animation: back 100ms linear forwards", Stays, 0., 0.),
        (BOX, "animation: stay 100ms linear forwards", State(""), 0., 0.),
        (BOX, "animation: down 100ms linear forwards", State(""), 0., 0.),
        (BOX, "animation: stay 100ms linear forwards", State(MOVED), 0., 290.),
        (BOX, "animation: down 100ms linear forwards", State(MOVED), 0., 290.),
        (BOX, "transform: translateY(400px); animation: stay 100ms linear", State("transform: translateY(400px); animation: none"), 0., 290.),
        (BOX, TRANSITION, Stays, 0., 290.),
        (BOX, TRANSITION, State("transition: transform 100ms linear"), 0., 0.),
        (BOX, TRANSITION, State("transform: translateY(400px); transition: transform 50ms linear"), 0., 290.),
        (BOX, "animation: stay 100ms linear forwards", State("display: none"), 0., 0.),
        (BOX, "animation: stay 100ms linear forwards", Removed, 0., 0.),
    ] {
        unsafe {
            let (second, needs_layout) = match then {
                State(style) => (style, style == "display: none"),
                Stays => ("", false),
                Removed => ("", true),
            };
            let mut doc = page(
                &format!(
                    "body {{ margin: 0 }} @keyframes stay {{ from, to {{ {MOVED} }} }} @keyframes down {{ to {{ {MOVED} }} }}
                     @keyframes back {{ 50% {{ {MOVED} }} }}
                     .state {{ transform: translateX(0) }} .state:hover {{ {first} }} .state:active {{ {second} }}"
                ),
                &[kid],
            );
            let root = doc.root;
            let mut node = (&(*root).children)[0];
            if kid == CUT {
                node = (&(*node).children)[0];
            }
            doc.set_class_list(node, "state");
            doc.commit(WINDOW.0, WINDOW.1);
            let runs = doc.layout_runs;
            doc.input.set_hover(node);
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [0., 50.] {
                doc.tick_motion_and_flush(now);
            }
            match then {
                Stays => {}
                State(_) => {
                    doc.input.set_hover(null_mut());
                    doc.input.set_active(node);
                }
                Removed => {
                    doc.input.set_hover(null_mut());
                    doc.remove_node(root, node);
                }
            }
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [50., 100., 150., 200.] {
                doc.tick_motion_and_flush(now);
            }
            let host = doc.host.page_heights.last().map_or(0., |height| (height - WINDOW.1).max(0.));
            doc.scroll_to(root, 999., 999., false);
            let got = ((*root).scroll_x, (*root).scroll_y, host);
            if got != (right, down, down) || (doc.layout_runs != runs) != needs_layout {
                wrong.push(format!("{kid}, {first}, then {second}: {got:?}, not {right}, {down}, {} layouts", doc.layout_runs - runs));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// Two animations end in the same frame: one box falls back, and the other stays. The numbers are of Chromium.
#[test]
fn two_animations_that_end_in_one_frame_move_the_end_of_the_page() {
    for (first, second, down) in [("low", "stay forwards", 340.), ("stay", "low forwards", 240.), ("stay forwards", "low", 290.)] {
        unsafe {
            let mut doc = page(
                &format!(
                    "body {{ margin: 0 }} @keyframes stay {{ from, to {{ transform: translateY(400px) }} }}
                     @keyframes low {{ from, to {{ transform: translateY(300px) }} }} .state {{ transform: translateX(0) }}
                     .state:hover {{ animation: {first} 100ms linear }} .state:active {{ animation: {second} 100ms linear }}"
                ),
                &["width: 50px; height: 50px; flex-shrink: 0"; 2],
            );
            let root = doc.root;
            let [one, other] = [0, 1].map(|i| (&(*root).children)[i]);
            doc.set_class_list(one, "state");
            doc.set_class_list(other, "state");
            doc.commit(WINDOW.0, WINDOW.1);
            doc.input.set_hover(one);
            doc.input.set_active(other);
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [0., 50., 100., 150.] {
                doc.tick_motion_and_flush(now);
            }
            doc.scroll_to(root, 0., 999., false);
            assert_eq!((*root).scroll_y, down, "{first}, {second}");
        }
    }
}

/// A box with a text in it is drawn lower, higher or larger without a layout, and then other numbers of lines end inside the
/// window. The page ends with the text, in the middle of an animation, in its last frame and after it. Lines that end where
/// the last ones did run no layout. The places were measured in Chromium, each with 3 and with 9 lines.
#[test]
fn a_longer_text_in_a_moved_box_moves_the_end_of_the_page() {
    // What the state does, and how low and how large it draws the text in the end. `low`: where it is without the state.
    let mut wrong = vec![];
    for (low, state, top, scale) in [
        (0., "transform: translateY(100px)", 100., 1.),
        (0., "transform: translateY(150px)", 150., 1.),
        (0., "transform: scale(3)", 0., 3.),
        (0., "animation: stay 100ms linear forwards", 100., 1.),
        (0., "animation: down 100ms linear forwards", 100., 1.),
        (0., "animation: down 100ms linear", 0., 1.),
        (100., "animation: up 100ms linear forwards", 0., 1.),
        (100., "animation: up 100ms linear", 100., 1.),
        (100., "transform: translateY(0)", 0., 1.),
    ] {
        // Lines of 20 px: 50 ms after the state came, in the last frame, and after it.
        for lines in [[1, 1, 1], [1, 1, 5], [1, 5, 5], [5, 5, 5], [1, 5, 1], [5, 1, 1], [1, 3, 9], [9, 3, 4]] {
            unsafe {
                let css = format!(
                    "html, body, #root {{ height: 100%; margin: 0 }} @keyframes stay {{ from, to {{ transform: translateY(100px) }} }}
                     @keyframes down {{ from {{ transform: translateY(0) }} to {{ transform: translateY(100px) }} }}
                     @keyframes up {{ from {{ transform: translateY(100px) }} to {{ transform: translateY(0) }} }}
                     .state {{ transform: translateY({low}px); transform-origin: 0 0 }} .state:hover {{ {state} }}"
                );
                let mut doc = page(&css, &["flex-shrink: 0"]);
                let around = (&(*doc.root).children)[0];
                doc.set_class_list(around, "state");
                let text = doc.create_node(Tag::Text);
                doc.set_attr(text, "style", Some("font-size: 16px; line-height: 20px; width: 100px; height: 20px; flex-shrink: 0"));
                doc.insert_node(around, text, null_mut());
                let letters = |letter: &str, lines: usize| format!("{letter}en letter").repeat(lines);
                doc.set_text(text, "ten letter");
                doc.commit(WINDOW.0, WINDOW.1);
                doc.set_text(text, &letters("t", 2));
                doc.commit(WINDOW.0, WINDOW.1);
                doc.input.set_hover(around);
                doc.commit(WINDOW.0, WINDOW.1);
                doc.tick_motion_and_flush(0.);
                doc.tick_motion_and_flush(50.);
                doc.set_text(text, &letters("T", lines[0]));
                doc.commit(WINDOW.0, WINDOW.1);
                doc.set_text(text, &letters("t", lines[1]));
                let mut ends = vec![];
                for (now, lines) in [(100., lines[1]), (200., lines[2])] {
                    doc.tick_motion_and_flush(now);
                    doc.set_text(text, &letters("T", lines));
                    doc.commit(WINDOW.0, WINDOW.1);
                    let told = doc.host.page_heights.last().map_or(WINDOW.1, |height| height.max(WINDOW.1));
                    ends.push((told, WINDOW.1.max(top + scale * 20. * lines as f32)));
                }
                let runs = doc.layout_runs;
                doc.set_text(text, &letters("t", lines[2]));
                doc.commit(WINDOW.0, WINDOW.1);
                let again = doc.layout_runs - runs;
                if ends.iter().any(|(told, want)| told != want) || again != 0 {
                    wrong.push(format!("{low}, {state}, {lines:?} lines: the host has and should have {ends:?}, {again} layouts for the same lines"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A page with a box `.state` that has a text in it, and a second box that changes nothing but the layout.
unsafe fn page_with_text(css: &str, size: &str) -> (Box<MockDoc>, [*mut Node; 3]) {
    let css = format!(
        "html, body, #root {{ height: 100%; margin: 0 }} .state {{ transform: translateY(0); transform-origin: 0 0 }} @keyframes low {{ from, to {{ transform: translateY(20px) }} }}
         @keyframes down {{ from {{ transform: translateY(0) }} to {{ transform: translateY(100px) }} }}
         @keyframes early {{ from {{ transform: translateY(0) }} 50%, to {{ transform: translateY(400px) }} }} {css}"
    );
    let mut doc = page(&css, &["flex-shrink: 0", "position: absolute; width: 10px; height: 10px"]);
    let [around, other] = [0, 1].map(|i| (&(*doc.root).children)[i]);
    doc.set_class_list(around, "state");
    let text = doc.create_node(Tag::Text);
    doc.set_attr(text, "style", Some(&format!("font-family: Times; font-size: 16px; line-height: 20px; width: 100px; flex-shrink: 0; {size}")));
    doc.insert_node(around, text, null_mut());
    write(&mut doc, text, 1);
    write(&mut doc, text, 2);
    write(&mut doc, text, 1);
    (doc, [around, other, text])
}

thread_local!(static MEASURED: std::cell::Cell<u32> = const { std::cell::Cell::new(0) });

/// Commits a text of so many lines of 20 px. How many layouts run.
unsafe fn write(doc: &mut MockDoc, text: *mut Node, lines: usize) -> u64 {
    let runs = doc.layout_runs;
    let letter = if (*text).text.as_deref().is_some_and(|old| old.starts_with('t')) { "T" } else { "t" };
    doc.set_text(text, &format!("{letter}en letter").repeat(lines));
    doc.commit(WINDOW.0, WINDOW.1);
    doc.layout_runs - runs
}

/// The last change of the text comes in the middle of the animation, when its lines still end inside the window. In the last
/// frame they do not. Chromium: 200.
#[test]
fn a_text_that_an_animation_moves_past_the_end_makes_the_page_longer() {
    unsafe {
        let (mut doc, [around, _, text]) = page_with_text(".state:hover { animation: down 100ms linear forwards }", "height: 20px");
        doc.input.set_hover(around);
        doc.commit(WINDOW.0, WINDOW.1);
        for now in [0., 50.] {
            doc.tick_motion_and_flush(now);
        }
        write(&mut doc, text, 5);
        for now in [100., 200.] {
            doc.tick_motion_and_flush(now);
        }
        assert_eq!(doc.content_height(), 200.);
    }
}

/// The same in an animation that never ends: the page does not wait for its end, or nobody could scroll to the words.
#[test]
fn a_text_that_runs_out_of_a_box_that_moves_forever_makes_the_page_longer() {
    unsafe {
        for direction in ["normal", "alternate"] {
            let (mut doc, [around, _, text]) = page_with_text(&format!(".state:hover {{ animation: down 100ms linear infinite {direction} }}"), "height: 20px");
            doc.input.set_hover(around);
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [0., 50.] {
                doc.tick_motion_and_flush(now);
            }
            assert!(doc.content_height() <= WINDOW.1, "SETUP");
            write(&mut doc, text, 9);
            for now in [90., 110., 250.] {
                doc.tick_motion_and_flush(now);
                assert!(doc.content_height() >= 180., "{direction}, {now} ms: {}", doc.content_height());
            }
        }
    }
}

/// A layout in the middle of an animation counts the box where it is. It goes on, stands at its end before the last frame,
/// and the page still ends there. Chromium: 420 when no layout runs in the middle. When one does, it has the old height until
/// its next layout, and then 420 too.
#[test]
fn a_layout_in_the_middle_of_an_animation_is_not_the_end_of_it() {
    unsafe {
        let (mut doc, [around, other, _]) = page_with_text(".state:hover { animation: early 100ms linear forwards }", "height: 20px");
        doc.input.set_hover(around);
        doc.commit(WINDOW.0, WINDOW.1);
        for now in [0., 20.] {
            doc.tick_motion_and_flush(now);
        }
        let runs = doc.layout_runs;
        doc.set_attr(other, "style", Some("position: absolute; width: 20px; height: 10px"));
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(doc.layout_runs - runs, 1, "SETUP");
        for now in [60., 100., 200.] {
            doc.tick_motion_and_flush(now);
        }
        assert_eq!(doc.content_height(), 420.);
    }
}

/// LIMIT: while an animation runs, the page ends where it ends in the first frame, or in the frame of the last layout. The
/// start and the end are exact. Chromium measures each frame: 160, 170 and 220 at the start, at 75 ms and at the end.
#[test]
fn while_an_animation_runs_the_page_ends_where_its_first_frame_does() {
    for (from, to, first, end) in [(0, 200, 160., 220.), (200, 0, 220., 160.)] {
        unsafe {
            let css = format!("body {{ margin: 0 }} @keyframes go {{ from {{ transform: translateY({from}px) }} to {{ transform: translateY({to}px) }} }} .go {{ animation: go 100ms linear forwards }}");
            let mut doc = page(&css, &["height: 20px; flex-shrink: 0"]);
            let kid = (&(*doc.root).children)[0];
            doc.set_class_list(kid, "go");
            doc.commit(WINDOW.0, WINDOW.1);
            for (now, want) in [(0., first), (25., first), (75., first), (99., first), (100., end), (200., end)] {
                doc.tick_motion_and_flush(now);
                assert_eq!(doc.host.page_heights.last().map_or(WINDOW.1, |height| height.max(WINDOW.1)), want, "{from} to {to}, {now} ms");
            }
        }
    }
}

/// LIMIT: in an animation that never ends, words that come in its middle count where the box is then. At 199 ms Chromium
/// scrolls 19 px further, and the last of the words are below the end of the page. They come into it in each round, and what
/// does not move never lies below it.
#[test]
fn in_an_endless_animation_the_page_can_end_before_the_lowest_place_of_the_words() {
    unsafe {
        let css = "body { margin: 0 } @keyframes up { from { transform: translateY(0) } to { transform: translateY(-90px) } } .up { animation: up 100ms linear infinite alternate }";
        let mut doc = page(css, &["height: 120px; flex-shrink: 0", "flex-shrink: 0", "height: 140px; flex-shrink: 0"]);
        let (around, text) = ((&(*doc.root).children)[1], doc.create_node(Tag::Text));
        doc.set_attr(text, "style", Some("font-family: Times; font-size: 16px; line-height: 20px; width: 100px; height: 20px; flex-shrink: 0"));
        doc.insert_node(around, text, null_mut());
        doc.set_class_list(around, "up");
        write(&mut doc, text, 5);
        for now in [0., 25., 50.] {
            doc.tick_motion_and_flush(now);
            assert_eq!(doc.host.page_heights.last(), Some(&280.), "{now} ms");
        }
        write(&mut doc, text, 9);
        for (now, lowest) in [(75., 232.5), (100., 210.), (150., 255.), (199., 299.1), (250., 255.)] {
            doc.tick_motion_and_flush(now);
            let words = bounding_client_rect(text).y + 180.;
            assert!((words - lowest).abs() < 0.1, "SETUP: {now} ms, {words}");
            assert_eq!(doc.host.page_heights.last(), Some(&280.), "{now} ms");
        }
    }
}

/// A text that ends inside its own box, or inside the window after an animation, runs no layout.
#[test]
fn a_text_with_room_runs_no_layout_in_a_moved_box() {
    unsafe {
        // Turned or scaled, past the end of the window, and in the middle of an animation.
        for state in ["transform: scale(3)", "transform: translateY(150px)", "animation: down 100ms linear forwards"] {
            let (mut doc, [around, _, text]) = page_with_text(&format!(".state:hover {{ {state} }}"), "height: 60px");
            doc.input.set_hover(around);
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [0., 50.] {
                doc.tick_motion_and_flush(now);
            }
            let runs = [2, 3, 1].map(|lines| write(&mut doc, text, lines));
            assert_eq!(runs, [0; 3], "{state}");
            // Nor does the host measure a text that has too few letters to run out.
            doc.styled_measure = Some(|_, _, _, _, _, _, _, _, _, _| {
                MEASURED.set(MEASURED.get() + 1);
                None
            });
            let measured = ["$1", "$2", "a price"].map(|price| {
                MEASURED.set(0);
                doc.set_text(text, price);
                doc.commit(WINDOW.0, WINDOW.1);
                MEASURED.get() > 0
            });
            // While a box moves the page does not follow it, so its words wait for the end.
            let moves = state.starts_with("animation");
            assert_eq!(measured, [false, false, !moves], "{state}");
            let asks = [90., 110., 130.].map(|now| {
                MEASURED.set(0);
                doc.tick_motion_and_flush(now);
                doc.commit(WINDOW.0, WINDOW.1);
                MEASURED.get() > 0
            });
            assert_eq!(asks, [false, moves, false], "{state}: only in its last frame");
        }
        // After an animation that ends where it stands, and after one that a layout ends.
        for with_layout in [false, true] {
            let (mut doc, [around, other, text]) = page_with_text(".state:hover { animation: low 100ms linear forwards }", "height: 20px");
            doc.input.set_hover(around);
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [0., 50.] {
                doc.tick_motion_and_flush(now);
            }
            write(&mut doc, text, 1);
            if with_layout {
                doc.input.set_hover(null_mut());
                doc.set_attr(other, "style", Some("position: absolute; width: 20px; height: 10px"));
                doc.commit(WINDOW.0, WINDOW.1);
            }
            for now in [100., 200.] {
                doc.tick_motion_and_flush(now);
            }
            assert_eq!(write(&mut doc, text, 3), 0, "a layout ends it: {with_layout}");
        }
    }
}

/// Commits another style of `node`. How many offsets and heights of the page the host gets.
unsafe fn calls_of(doc: &mut MockDoc, node: *mut Node, style: &str) -> (usize, usize) {
    let count = |doc: &MockDoc| {
        let offsets = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetScrollTo { .. })).count();
        (offsets, doc.host.page_heights.len())
    };
    let before = count(doc);
    doc.set_attr(node, "style", Some(style));
    doc.commit(WINDOW.0, WINDOW.1);
    let after = count(doc);
    (after.0 - before.0, after.1 - before.1)
}

/// A transform inside the page sends only itself, and one that moves the end of the page sends that once.
#[test]
fn a_transform_inside_the_page_sends_the_host_nothing_else() {
    unsafe {
        let turned = |y: i32| format!("width: 50px; height: 50px; flex-shrink: 0; transform: translateY({y}px)");
        // The second page fits in the window, and the box moves below the other.
        for (height, ends) in [(400, [(600, 650.), (10, 450.)]), (20, [(600, 650.), (10, 70.)])] {
            let other = format!("width: 20px; height: {height}px; flex-shrink: 0");
            let mut doc = page("body { margin: 0 }", &["width: 50px; height: 50px; flex-shrink: 0", &other]);
            let child = (&(*doc.root).children)[0];
            doc.commit(WINDOW.0, WINDOW.1);
            for y in 1..50 {
                let from = doc.host.calls.len();
                let (offsets, heights) = calls_of(&mut doc, child, &turned(y));
                assert_eq!((offsets, heights), (0, 0), "{height}: {y}");
                let moves = doc.host.calls[from..].iter().filter(|call| matches!(call, HostCall::SetTransform { .. })).count();
                assert_eq!(moves, 1, "{height}: {y}: {:?}", &doc.host.calls[from..]);
            }
            for (y, end) in ends {
                let (offsets, heights) = calls_of(&mut doc, child, &turned(y));
                assert_eq!((offsets, heights, doc.content_height()), (0, 1, end), "{height}: {y}");
            }
        }
    }
}

/// A commit sends the offset of the page once when it is another one, and else not.
#[test]
fn a_commit_sends_the_offset_of_the_page_only_when_it_moves() {
    for (css, offsets) in [("", [0, 0, 0, 1, 0]), ("html { direction: rtl }", [0, 1, 0, 1, 0])] {
        unsafe {
            let mut doc = page(&format!("body {{ margin: 0 }} {css}"), &["width: 300px; height: 400px; flex-shrink: 0"]);
            let (root, child) = (doc.root, (&(*doc.root).children)[0]);
            doc.commit(WINDOW.0, WINDOW.1);
            doc.scroll_to(root, 20., 200., false);
            let styles = [
                "width: 300px; height: 500px; flex-shrink: 0",
                "width: 400px; height: 500px; flex-shrink: 0",
                "width: 400px; height: 500px; flex-shrink: 0; background-color: red",
                "width: 20px; height: 20px; flex-shrink: 0",
                "width: 20px; height: 30px; flex-shrink: 0",
            ];
            for (style, want) in styles.into_iter().zip(offsets) {
                let before = ((*root).scroll_x, (*root).scroll_y);
                let (sent, _) = calls_of(&mut doc, child, style);
                assert_eq!(sent, want, "{css} {style}");
                assert_eq!(before != ((*root).scroll_x, (*root).scroll_y), want == 1, "SETUP: {css} {style}");
            }
        }
    }
}

/// A box that the host draws in another view than its parent keeps its frame when only its parent moves.
#[test]
fn a_lifted_box_that_stays_gets_no_frame() {
    unsafe {
        let mut doc = page("body { margin: 0 }", &[
            "width: 20px; height: 20px; flex-shrink: 0",
            "width: 100px; height: 50px; flex-shrink: 0 > position: absolute; top: 5px; left: 5px; width: 30px; height: 30px",
        ]);
        let first = (&(*doc.root).children)[0];
        let placed = (&(*(&(*doc.root).children)[1]).children)[0];
        doc.commit(WINDOW.0, WINDOW.1);
        let view = MockHostConfig::view_from_raw((*placed).view);
        let (from, place) = (doc.host.calls.len(), bounding_client_rect(placed));
        doc.set_attr(first, "style", Some("width: 20px; height: 70px; flex-shrink: 0"));
        doc.commit(WINDOW.0, WINDOW.1);
        let frames = doc.host.calls[from..].iter().filter(|call| matches!(call, HostCall::SetFrame { view: v, .. } if *v == view)).count();
        assert_eq!((frames, bounding_client_rect(placed)), (0, place));
    }
}

/// A `filter` on `body` or `#root` holds the placed boxes in it, for the end of the page and for `offsetLeft` and `offsetTop`
/// alike. On `html` it holds none. The numbers are of Chromium.
#[test]
fn a_filter_on_the_page_is_where_the_offsets_count_from() {
    const KIDS: [&str; 3] = [
        "position: absolute; top: 30px; left: 20px; width: 50px; height: 10px",
        "position: fixed; top: 30px; left: 20px; width: 50px; height: 10px",
        "width: 60px; height: 10px; flex-shrink: 0 > position: absolute; top: 5px; left: 5px; width: 9px; height: 9px",
    ];
    for (css, placed, flow, nested) in [
        ("#root { margin: 10px 0 0 7px; filter: blur(1px) }", (20., 30.), (0., 0.), (5., 5.)),
        ("body { margin: 10px 0 0 7px; filter: blur(1px) }", (20., 30.), (7., 10.), (5., 5.)),
        ("body { margin: 10px 0 0 7px; filter: blur(1px) } #root { margin: 4px; filter: blur(1px) }", (20., 30.), (0., 0.), (5., 5.)),
        ("html { margin: 10px 0 0 7px; filter: blur(1px) }", (20., 30.), (0., 0.), (5., 5.)),
        ("#root { margin: 10px 0 0 7px; border: 3px solid; filter: blur(1px) }", (20., 30.), (0., 0.), (5., 5.)),
        ("body { margin: 10px 0 0 7px; border: 3px solid; filter: blur(1px) }", (23., 33.), (10., 13.), (8., 8.)),
        ("html { direction: rtl } #root { width: 400px; filter: blur(1px) }", (20., 30.), (340., 0.), (5., 5.)),
    ] {
        unsafe {
            let mut doc = page(&format!("body {{ margin: 0 }} {css}"), &KIDS);
            doc.commit(WINDOW.0, WINDOW.1);
            let all = (&(*doc.root).children).clone();
            let kids = &all[all.len() - KIDS.len()..];
            let at = |node: *mut Node| {
                let offset = doc.offset_box(node).offset;
                (offset.x, offset.y)
            };
            assert_eq!([at(kids[0]), at(kids[1]), at(kids[2]), at((&(*kids[2]).children)[0])], [placed, placed, flow, nested], "{css}");
        }
    }
}

/// Where a box is and what its offsets say, when one box of the page has a filter or a transform. On `html` neither a `filter`
/// nor a `backdrop-filter` holds a placed box. The numbers are of Chromium.
#[test]
fn what_holds_a_placed_box_on_each_box_of_the_page() {
    type At = (f32, f32);
    let free: [(At, At); 2] = [((29., 24.), (29., 24.)), ((5., 5.), (5., 5.))];
    let html = [((23., 20.), (29., 24.)), ((5., 5.), (11., 9.))];
    let body = [((3., 0.), (29., 24.)), ((5., 5.), (31., 29.))];
    let root = [((0., 0.), (29., 24.)), ((5., 5.), (34., 29.))];
    let mut wrong = Vec::new();
    for (css, held) in [
        ("", free),
        ("html { backdrop-filter: blur(2px) }", free),
        ("html { backdrop-filter: blur(2px) } body { margin: 0 } #root { margin: 0 }", [((6., 4.), (6., 4.)), ((5., 5.), (5., 5.))]),
        ("html { backdrop-filter: blur(2px) } body { margin: 22px 0 0 20px } #root { margin: 0 }", [((26., 26.), (26., 26.)), ((5., 5.), (5., 5.))]),
        ("html { filter: blur(2px) }", free),
        ("html { transform: translateX(0) }", html),
        ("html { transform: translateX(0); backdrop-filter: blur(2px) }", html),
        ("body { backdrop-filter: blur(2px) }", body),
        ("body { filter: blur(2px) }", body),
        ("body { transform: translateX(0) }", body),
        ("#root { backdrop-filter: blur(2px) }", root),
        ("#root { filter: blur(2px) }", root),
        ("#root { transform: translateX(0) }", root),
    ] {
        for (position, (inset, (offset, place))) in ["absolute", "fixed"].into_iter().flat_map(|p| ["", "left: 5px; top: 5px"].into_iter().zip(held).map(move |at| (p, at))) {
            unsafe {
                let kid = format!("width: 30px; height: 20px; position: {position}; {inset}");
                let mut doc = page(&format!("html {{ margin: 4px 0 0 6px }} body {{ margin: 20px }} #root {{ margin: 3px }} {css}"), &[&kid]);
                doc.commit(WINDOW.0, WINDOW.1);
                let node = *(&(*doc.root).children).last().unwrap();
                let (said, at) = (doc.offset_box(node).offset, bounding_client_rect(node));
                // In Chromium `html` is then the `offsetParent` of a fixed box. Here it has none, and counts from the window.
                let from_window = held == html && position == "fixed";
                let (is, wanted) = (((said.x, said.y), (at.x, at.y)), (if from_window { place } else { offset }, place));
                if is != wanted {
                    wrong.push(format!("{css} {position} {inset}: offset and place {is:?}, not {wanted:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A page from right to left whose content ends between two pixels. What is drawn, the range and `scrollLeft` agree. In
/// Chromium each of these scrolls by 100 with one, two and three device pixels to a CSS pixel, and the child is at `left`
/// before. Here a part of a CSS pixel counts too, as far as it is whole device pixels.
#[test]
fn a_page_from_right_to_left_starts_at_a_whole_pixel() {
    for (kid, left) in [
        ("width: 380.375px; height: 50px; flex-shrink: 0", -100.375),
        ("width: 380.5px; height: 50px; flex-shrink: 0", -100.5),
        ("width: 380.625px; height: 50px; flex-shrink: 0", -100.625),
        ("position: absolute; left: -100.375px; width: 100px; height: 50px", -100.375),
        ("width: 360px; height: 50px; flex-shrink: 0; transform: translateX(-20.375px)", -100.375),
    ] {
        for dpr in [1., 2., 3.] {
            unsafe {
                let mut doc = page("html { direction: rtl } body { margin: 0 }", &[kid]);
                doc.dpr = dpr;
                doc.commit(WINDOW.0, WINDOW.1);
                let (case, root) = (format!("{kid}, {dpr}"), doc.root);
                let range = (-left * dpr).floor() / dpr;
                let near = |a: f32, b: f32| (a - b).abs() < 1e-3;
                assert!((100. ..101.).contains(&range), "SETUP: {case}");
                assert!(near(doc.page_extent().width, WINDOW.0 + range), "{case}: {:?}", doc.page_extent());
                assert!(near(doc.node_scroll_metrics(root).1.0, range), "{case}: {:?}", doc.node_scroll_metrics(root));
                assert!(near((*root).scroll_x, range), "{case}: starts at {}", (*root).scroll_x);
                let sent = doc.host.calls.iter().rev().find_map(|call| match call {
                    HostCall::SetScrollTo { x, .. } => Some(*x),
                    _ => None,
                });
                assert!(sent.is_some_and(|x| near(x, range)), "{case}: the host is at {sent:?}");
                let child = *(&(*root).children).last().unwrap();
                let pixel = |x: f32| (x * dpr - (x * dpr).round()).abs() < 1e-2;
                assert!(pixel((*root).scroll_x), "{case}: between two pixels");
                assert!(near(bounding_client_rect(child).x, left), "{case}: child at {}", bounding_client_rect(child).x);
                let scroll_left = |doc: &MockDoc, offset| doc.scroll_from_start(root, (offset, 0.)).0;
                assert_eq!(scroll_left(&doc, (*root).scroll_x), 0., "{case}");
                assert!(near(scroll_left(&doc, 0.), -range), "{case}: {}", scroll_left(&doc, 0.));
                doc.scroll_to(root, -999., 0., false);
                assert_eq!((*root).scroll_x, 0., "{case}");
                assert!(near(bounding_client_rect(child).x, left + range), "{case}: at the end");
            }
        }
    }
    // A width of whole device pixels is a third or so of a CSS pixel, and the sum of the places can miss it. The same in Chromium.
    for (dpr, pixels) in [(2.625, [57., 61., 101.]), (2.75, [13., 26., 52.]), (3.5, [31., 62., 117.])] {
        for range in pixels {
            unsafe {
                let kid = format!("width: {}px; height: 50px; flex-shrink: 0", WINDOW.0 + range / dpr);
                let mut doc = page("html { direction: rtl } body { margin: 0 }", &[&kid]);
                doc.dpr = dpr;
                doc.commit(WINDOW.0, WINDOW.1);
                assert!(((*doc.root).scroll_x * dpr - range).abs() < 1e-2, "{range} device pixels at {dpr}: {}", (*doc.root).scroll_x * dpr);
            }
        }
    }
    // What does not reach over a whole pixel does not scroll.
    unsafe {
        let mut doc = page("html { direction: rtl } body { margin: 0 }", &["width: 280.625px; height: 50px; flex-shrink: 0"]);
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!((doc.page_extent().width, (*doc.root).scroll_x), (WINDOW.0, 0.));
    }
}

/// `overflow-x: hidden` on `html` holds the window for a finger, and not a `body` that scrolls sideways by itself. In Chromium
/// a wheel over `body` moves it then.
#[test]
fn a_finger_moves_a_body_that_scrolls_in_an_html_that_does_not() {
    for (css, width, moves) in [
        ("html { overflow: hidden auto } body { overflow: auto }", 600., true),
        ("html { overflow: hidden auto } body { overflow: auto hidden }", 600., true),
        ("html { overflow: hidden auto } body { overflow: hidden auto }", WINDOW.0, false),
        ("html { overflow: hidden auto }", 600., false),
        ("body { overflow: hidden auto }", 600., false),
        ("html { overflow: auto } body { overflow: auto }", 600., true),
    ] {
        unsafe {
            let mut doc = page(&format!("body {{ margin: 0; height: 100px }} {css}"), &["width: 600px; height: 50px; flex-shrink: 0"]);
            doc.commit(WINDOW.0, WINDOW.1);
            let extent = doc.page_extent();
            assert_eq!((extent.width.max(WINDOW.0), extent.scrolls_sideways && extent.width > WINDOW.0), (width, moves), "{css}");
        }
    }
}

/// How far each page scrolls to the right and down, beside Chromium.
unsafe fn compare(cases: &[(&str, &str, f32, f32)]) {
    let mut wrong = vec![];
    for &(css, kid, right, down) in cases {
        let mut doc = page(&format!("body {{ margin: 0 }} {css}"), &[kid]);
        doc.commit(WINDOW.0, WINDOW.1);
        let extent = doc.page_extent();
        let got = ((extent.width - WINDOW.0).max(0.), (extent.height - WINDOW.1).max(0.));
        if got != (right, down) {
            wrong.push(format!("{css} | {kid}: Chromium {right} {down}, core {got:?}"));
        }
    }
    assert!(wrong.is_empty(), "{} pages differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// How far the page scrolls down.
unsafe fn scrolled(doc: &mut MockDoc) -> f32 {
    let root = doc.root;
    doc.scroll_to(root, 0., 9999., false);
    let at = (*root).scroll_y;
    doc.scroll_to(root, 0., 0., false);
    at
}

/// The margin below the last box goes through the end of a box that is as high as its content, and not through that of one that
/// a `min-height` makes higher. A part of a height that comes from the content is none (CSS 2.2 §10.7).
#[test]
fn a_margin_stays_in_a_box_that_its_least_height_makes_higher() {
    const HIGH: &str = "width: 50px; height: 140px; flex-shrink: 0; margin-bottom: 35px";
    const LOW: &str = "width: 50px; height: 20px; flex-shrink: 0; margin-bottom: 35px";
    let css = |body: &str, root: &str| format!("html {{ overflow: auto; height: 100% }} body {{ overflow: auto; {body} }} #root {{ display: block; {root} }}");
    for (body, root, down) in [
        ("height: 160px", "min-height: 100%", 0.),
        ("height: 160px", "min-height: 50%", 15.),
        ("height: 160px", "min-height: 0%", 15.),
        ("height: 160px", "min-height: 160px", 0.),
        ("height: 160px", "min-height: 60px", 15.),
        ("height: 100%", "min-height: 100%", 0.),
        ("height: 100%", "min-height: 50%", 15.),
        ("min-height: 160px", "min-height: 100%", 15.),
        ("max-height: 160px", "min-height: 100%", 15.),
        ("max-height: 160px", "min-height: 160px", 0.),
        ("min-height: 100px; max-height: 160px", "min-height: 100%", 15.),
    ] {
        let css = css(body, root);
        unsafe { compare(&[(&css, HIGH, 0., down), (&css, LOW, 0., 0.)]) };
    }
    for (root, low, high) in [
        ("min-height: 150px; padding-top: 20px", 10., 10.),
        ("min-height: 150px; padding-top: 20px; box-sizing: border-box", 0., 35.),
        ("min-height: 100px; padding-top: 20px", 0., 35.),
    ] {
        let css = css("height: 160px", root);
        unsafe { compare(&[(&css, LOW, 0., low), (&css, HIGH, 0., high)]) };
    }
}

/// The margins of an empty `#root` are one, unless a `min-height` holds them apart. A part of a height that comes from the
/// content is none, also when `body` names one: `height: 100%` in an `html` without a height.
#[test]
fn the_margins_of_an_empty_root_are_one() {
    const NOTHING: &str = "position: absolute; top: 0; left: 0; width: 1px; height: 1px";
    for (page, root, down) in [
        ("html { display: flex; overflow: auto } body { height: 100%; overflow: auto }", "min-height: 100%", 0.),
        ("html { display: flex; overflow: auto } body { height: 100%; overflow: auto }", "min-height: 50%", 0.),
        ("html { display: flex; overflow: auto } body { height: 100%; overflow: auto }", "min-height: 20px", 0.),
        ("html { overflow: auto } body { height: 100%; overflow: auto }", "min-height: 100%", 0.),
        ("html { overflow: auto } body { height: 100%; overflow: auto }", "min-height: 20px", 0.),
        ("html { overflow: auto; height: 100% } body { overflow: auto; height: 100px }", "min-height: 100%", 60.),
        ("html { overflow: auto; height: 100% } body { overflow: auto; height: 100px }", "min-height: 50%", 10.),
        ("html { overflow: auto; height: 100% } body { overflow: auto; height: 100px }", "", 0.),
    ] {
        let css = format!("{page} #root {{ display: block; {root}; margin: 30px 0 }}");
        unsafe { compare(&[(&css, NOTHING, 0., down)]) };
    }
}

/// `top` moves what `html` paints, but the page also reaches to where `html` would end without it (CSS Overflow 3 §2.2).
#[test]
fn a_page_also_reaches_to_where_html_ends_before_it_moves_up() {
    const HIGH: &str = "width: 50px; height: 300px; flex-shrink: 0";
    const LOW: &str = "width: 50px; height: 100px; flex-shrink: 0";
    unsafe {
        compare(&[
            ("html { position: relative; top: -13px }", HIGH, 0., 140.),
            ("html { position: relative; top: -13px }", "width: 50px; height: 165px; flex-shrink: 0", 0., 5.),
            ("html { position: relative; top: -13px }", LOW, 0., 0.),
            ("html { position: relative; bottom: 13px }", HIGH, 0., 140.),
            ("html { position: relative; top: 13px }", HIGH, 0., 153.),
            ("html { position: relative; top: -10% }", HIGH, 0., 140.),
            ("html { position: relative; top: -400px }", HIGH, 0., 140.),
            ("html { position: relative; top: -13px; margin: 5px 0 7px }", HIGH, 0., 152.),
            ("html { position: relative; top: -13px; height: 0 }", HIGH, 0., 127.),
            ("html { position: relative; top: -13px } body { overflow: auto; height: 200px }", HIGH, 0., 127.),
        ]);
    }
}

/// A box that is turned draws what lies above it beside or below it. Each page also with the transform that comes later,
/// without a layout.
#[test]
fn what_lies_above_a_turned_box_is_a_part_of_the_page() {
    const PLACED: &str = "position: absolute; top: -300px; left: 5px; width: 20px; height: 30px";
    const FLOWS: &str = "margin-top: -300px; width: 20px; height: 30px; flex-shrink: 0";
    for (transform, right, down) in [
        ("rotate(90deg)", 70., 0.),
        ("rotate(-90deg)", 0., 0.),
        ("rotate(180deg)", 0., 180.),
        ("scaleY(-1)", 0., 180.),
        ("scaleX(-1)", 0., 0.),
        ("skewX(45deg)", 0., 0.),
    ] {
        for kid in [PLACED, FLOWS] {
            const OUTER: &str = "width: 60px; height: 40px; flex-shrink: 0; position: relative";
            unsafe {
                compare(&[("", &format!("{OUTER}; transform: {transform} > {kid}"), right, down)]);
                let css = format!("body {{ margin: 0 }} .state {{ transform: translateX(0) }} .state:hover {{ transform: {transform} }}");
                let mut doc = page(&css, &[&format!("{OUTER} > {kid}")]);
                let outer = (&(*doc.root).children)[0];
                doc.set_class_list(outer, "state");
                doc.commit(WINDOW.0, WINDOW.1);
                let runs = doc.layout_runs;
                doc.input.set_hover(outer);
                doc.commit(WINDOW.0, WINDOW.1);
                assert_eq!(doc.layout_runs, runs, "SETUP: {transform}, {kid}: the transform runs no layout");
                let root = doc.root;
                doc.scroll_to(root, 9999., 9999., false);
                assert_eq!(((*root).scroll_x, (*root).scroll_y), (right, down), "{transform}, {kid}, later");
            }
        }
    }
}

/// Words count also where their text has no width or no height.
#[test]
fn the_words_of_a_text_without_an_area_are_a_part_of_the_page() {
    for (size, down) in [
        ("width: 100px; height: 0", 140.),
        ("width: 100px; height: 0; overflow: hidden", 0.),
        ("width: 100px; height: 0; position: absolute; top: 0; left: 0", 140.),
        ("width: 100px; height: 0; position: absolute; top: -300px; left: 0", 0.),
    ] {
        unsafe {
            let mut doc = page("html, body { margin: 0 }", &[]);
            let text = doc.create_node(Tag::Text);
            doc.set_attr(text, "style", Some(&format!("font-family: Times; font-size: 16px; line-height: 20px; flex-shrink: 0; {size}")));
            doc.insert_node(doc.root, text, null_mut());
            write(&mut doc, text, 15);
            assert_eq!(scrolled(&mut doc), down, "{size}");
        }
    }
}

/// The layout also counts a box without a width, and the page does not. So where the page ends decides whether the words of a
/// text need a layout. A `body` that scrolls by itself has an end of its own.
#[test]
fn a_text_makes_the_page_longer_beside_a_box_without_a_width() {
    unsafe {
        for (css, range) in [
            ("html, body { margin: 0 }", 40.),
            ("html { overflow: auto } body { margin: 0; overflow: auto; height: 130px }", 70.),
            ("html { overflow: auto } body { margin: 0; overflow: auto; height: 130px } .o { transform: translateX(0) }", 70.),
        ] {
            let mut doc = page(css, &["height: 100px; flex-shrink: 0", "width: 0; height: 180px; flex-shrink: 0; margin-bottom: -180px"]);
            let first = (&(*doc.root).children)[0];
            doc.set_class_list(first, "o");
            let text = doc.create_node(Tag::Text);
            doc.set_attr(text, "style", Some("font-family: Times; font-size: 16px; line-height: 20px; width: 100px; height: 20px; flex-shrink: 0"));
            doc.insert_node(doc.root, text, null_mut());
            write(&mut doc, text, 1);
            assert_eq!(scrolled(&mut doc), 0., "SETUP: {css}");
            assert_eq!(write(&mut doc, text, 5), 1, "{css}: the words need a layout");
            assert_eq!(scrolled(&mut doc), range, "{css}");
        }
    }
}

/// An animation of a box in one with `display: contents` is over: the page ends where the box lies then. A box with
/// `display: contents` neither moves nor cuts what is in it (CSS Display 3 §2.5), also in a new document.
#[test]
fn the_end_of_an_animation_in_a_box_without_a_box_moves_the_end_of_the_page() {
    unsafe {
        for more in ["", "; transform: scale(0.1)", "; transform: translateY(-200px)", "; overflow: hidden"] {
            for is_new in [false, true] {
                let css = "html, body { margin: 0 } @keyframes low { from, to { transform: translateY(300px) } } .low { animation: low 100ms linear }";
                let mut doc = page(css, &[]);
                let (outer, inner) = (doc.create_node(Tag::View), doc.create_node(Tag::View));
                doc.set_attr(outer, "style", Some(&format!("display: contents{more}")));
                doc.set_attr(inner, "style", Some("width: 20px; height: 20px; flex-shrink: 0"));
                doc.insert_node(doc.root, outer, null_mut());
                doc.insert_node(outer, inner, null_mut());
                if !is_new {
                    doc.commit(WINDOW.0, WINDOW.1);
                }
                doc.set_class_list(inner, "low");
                doc.commit(WINDOW.0, WINDOW.1);
                doc.tick_motion_and_flush(0.);
                doc.tick_motion_and_flush(50.);
                assert_eq!(scrolled(&mut doc), 160., "SETUP: {more}, new {is_new}");
                doc.tick_motion_and_flush(100.);
                doc.tick_motion_and_flush(200.);
                assert_eq!(scrolled(&mut doc), 0., "{more}, new {is_new}");
            }
        }
    }
}

/// A box with an animation of `transform` holds the placed boxes in it, and no longer when the animation is over. A box that is
/// placed after that hangs on the window. Chromium: 155.
#[test]
fn a_box_that_is_placed_after_an_animation_hangs_on_the_window() {
    unsafe {
        let css = "html, body { margin: 0 } @keyframes go { from, to { transform: translateY(0) } } .go { animation: go 100ms linear }";
        let mut doc = page(css, &["width: 200px; height: 50px > width: 100px; height: 20px"]);
        let outer = (&(*doc.root).children)[0];
        let inner = (&(*outer).children)[0];
        doc.set_class_list(outer, "go");
        doc.commit(WINDOW.0, WINDOW.1);
        for now in [0., 50., 100., 200.] {
            doc.tick_motion_and_flush(now);
        }
        doc.set_attr(inner, "style", Some("position: absolute; top: 5px; right: 25px; width: 100px; height: 20px"));
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(bounding_client_rect(inner).x, 155.);
        // While one runs it holds them again.
        doc.set_class_list(outer, "");
        doc.commit(WINDOW.0, WINDOW.1);
        doc.set_class_list(outer, "go");
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(bounding_client_rect(inner).x, 75.);
    }
}

/// Each box lies where it does in a new document, whatever changed on the three boxes of the page, one change after another.
#[test]
fn a_box_goes_with_each_change_of_the_page_around_it() {
    const KIDS: [&str; 3] = [
        "width: 50px; height: 20px; flex-shrink: 0",
        "position: absolute; top: 3px; left: 4px; width: 20px; height: 20px",
        "position: fixed; top: 5px; left: 6px; width: 20px; height: 20px",
    ];
    unsafe {
        let places = |doc: &MockDoc| (&(*doc.root).children).iter().filter(|&&n| (*n).kind == Tag::View).map(|&n| bounding_client_rect(n)).collect::<Vec<_>>();
        let mut doc = page("", &KIDS);
        for css in [
            "",
            "html { direction: rtl }",
            "html { direction: rtl } body { width: 200px }",
            "body { margin: 20px 7px }",
            "#root { border: 3px solid red; padding: 2em }",
            "html { font-size: 30px } #root { padding: 1rem 2em }",
            "body { position: relative; overflow: clip; margin: 11px }",
            "html { overflow: auto } body { overflow: auto; height: 100px; margin: 9px }",
            "html { overflow: hidden } body { overflow: hidden; margin: 9px }",
            "body { transform: translateX(0); margin: 5px }",
            "body { margin: 5px }",
            "#root { display: contents } body { padding: 6px }",
            "body { display: contents } #root { padding: 8px; position: relative }",
            "html { position: fixed; top: 10px; left: 12px }",
            "html { height: 100% } body { display: flex; height: 100% } #root { align-self: center }",
            "",
        ] {
            for (window, scale) in [(WINDOW, 1.), ((300., 120.), 2.625), (WINDOW, 1.)] {
                doc.replace_stylesheet(css);
                doc.set_environment(false, scale, false, "en");
                doc.commit(window.0, window.1);
                let mut new = mock_doc();
                new.set_environment(false, scale, false, "en");
                new.load_stylesheet(css);
                for kid in KIDS {
                    let node = new.create_node(Tag::View);
                    new.set_attr(node, "style", Some(kid));
                    new.insert_node(new.root, node, null_mut());
                }
                new.commit(window.0, window.1);
                assert_eq!(places(&doc), places(&new), "{css}, {window:?}, {scale}");
            }
        }
    }
}

/// A limit. A page that is scrolled keeps its place when the middle or the end of an animation draws its content further up, and
/// is still there when the content is back. Chromium cuts the offset to the range of each frame, so there it ends at 0. When the
/// first frame already does this, both end at 0.
#[test]
fn a_page_keeps_its_place_while_an_animation_draws_its_end_higher() {
    for (up, place) in [("50%", 40.), ("to", 40.), ("from", 0.), ("from, to", 0.)] {
        unsafe {
            let css = format!("html, body {{ margin: 0 }} @keyframes up {{ {up} {{ transform: translateY(-100px) }} }} .up:hover {{ animation: up 100ms linear }}");
            let mut doc = page(&css, &["position: absolute; top: 0; left: 0; width: 20px; height: 250px"]);
            let (root, kid) = (doc.root, (&(*doc.root).children)[0]);
            doc.set_class_list(kid, "up");
            doc.commit(WINDOW.0, WINDOW.1);
            doc.scroll_to(root, 0., 40., false);
            doc.input.set_hover(kid);
            doc.commit(WINDOW.0, WINDOW.1);
            for now in [0., 25., 50., 75., 99., 100., 200.] {
                doc.tick_motion_and_flush(now);
            }
            assert_eq!((*root).scroll_y, place, "{up}");
        }
    }
}

/// A limit. The page keeps its offset when a box above goes away, so its content moves up. Chromium keeps the content where it is
/// (`overflow-anchor`), and ends at 10.
#[test]
fn a_page_keeps_its_offset_when_a_box_above_goes_away() {
    unsafe {
        let mut doc = page("html, body { margin: 0 }", &["height: 30px; flex-shrink: 0", "height: 400px; flex-shrink: 0"]);
        let (root, first) = (doc.root, (&(*doc.root).children)[0]);
        doc.commit(WINDOW.0, WINDOW.1);
        doc.scroll_to(root, 0., 40., false);
        doc.remove_node(root, first);
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!((*root).scroll_y, 40.);
    }
}

/// A limit. A host has one scroll view for the page and a `body` that scrolls by itself. When only `html` scrolls from then on,
/// what one saw stays. In Chromium the offset of `body` is lost, and the page is at 0.
#[test]
fn a_page_keeps_its_place_when_body_scrolls_no_longer_by_itself() {
    unsafe {
        let mut doc = page("html { overflow: auto } body { margin: 0; overflow: auto; height: 100px }", &["height: 400px; flex-shrink: 0"]);
        let root = doc.root;
        doc.commit(WINDOW.0, WINDOW.1);
        doc.scroll_to(root, 0., 40., false);
        doc.replace_stylesheet("html { overflow: auto } body { margin: 0 }");
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!((*root).scroll_y, 40.);
    }
}

/// A box of the page that places another one counts as one with it, also without a height. Chromium's values.
#[test]
fn a_box_of_the_page_without_a_height_counts_with_the_one_that_it_places() {
    const LEFT: &str = "position: absolute; top: 95px; left: -255px; width: 183px; height: 369px";
    const FLOW: &str = "margin-left: -255px; width: 183px; height: 369px; flex-shrink: 0";
    const BODY: &str = "body { height: 90dvh; position: absolute; top: 36px }";
    let cases: [(&str, &str, &str, f32, f32); 17] = [
        ("html { transform: translateX(0) }", BODY, LEFT, 0., 340.),
        ("html { transform: translateX(0) }", BODY, FLOW, 0., 245.),
        ("html { transform: translateX(0) }", "body { height: 0; position: absolute; top: 36px }", LEFT, 0., 340.),
        ("html { transform: translateX(0) }", "body { height: 90dvh; position: fixed; top: 36px }", LEFT, 0., 340.),
        ("html { transform: translateX(0) }", "#root { position: absolute; top: 5px }", FLOW, 0., 214.),
        ("html { position: relative }", BODY, LEFT, 0., 340.),
        ("html { position: absolute; width: 50px }", BODY, LEFT, 0., 340.),
        ("body { position: relative }", "#root { position: absolute; top: 5px }", FLOW, 0., 214.),
        ("body { position: relative; width: 0 }", "#root { position: absolute; top: 5px }", FLOW, 0., 214.),
        // A `body` that cuts shows nothing of what it places.
        ("html { display: flex; overflow: auto }", "body { height: 100%; position: relative; left: 33px; overflow: clip } #root { position: absolute }", "width: 134px; height: 132px", 0., 0.),
        // The window places them.
        ("", BODY, LEFT, 0., 0.),
        ("html { position: relative }", "body { height: 90dvh; position: fixed; top: 36px }", LEFT, 0., 0.),
        // This `html` has no width either.
        ("html { position: absolute }", BODY, LEFT, 0., 0.),
        // One that shows nothing takes nothing with it.
        ("html { position: absolute; width: 600px }", "body { position: absolute }", "", 0., 0.),
        ("html { position: absolute; width: 600px }", "body { position: absolute }", "height: 200px; width: 20px; flex-shrink: 0", 320., 40.),
        ("body { position: absolute; width: 50px; left: 300px; top: 30px }", "#root { position: absolute; top: 5px; left: -300px }", "", 0., 0.),
        ("body { position: absolute; width: 50px; left: 300px; top: 30px }", "#root { position: absolute; top: 5px; left: -300px }", "height: 200px; width: 20px", 70., 75.),
    ];
    unsafe {
        for (html, body, kid, x, y) in cases {
            let css = format!("body {{ margin: 0 }} {html} {body}");
            let mut doc = page(&css, if kid.is_empty() { &[] } else { std::slice::from_ref(&kid) });
            doc.commit(WINDOW.0, WINDOW.1);
            let extent = doc.page_extent();
            assert_eq!(((extent.width - 280.).max(0.), (extent.height - 160.).max(0.)), (x, y), "{html} {body} {kid}");
        }
    }
}

/// `body` gives its `overflow` to the window and still is no smaller and no larger in a flex `html` than a box that scrolls
/// (CSS Flexbox 1 §4.5). The end of a box at its lower right corner, in Chromium.
#[test]
fn a_body_that_gave_its_overflow_away_gets_as_small_in_a_flex_html() {
    const ROW: &str = "html { display: flex }";
    const COLUMN: &str = "html { display: flex; flex-direction: column; height: 100px }";
    const WIDE: &str = "width: 600px; height: 50px; flex-shrink: 0";
    const TALL: &str = "width: 50px; height: 400px; flex-shrink: 0";
    for (html, body, kid, end) in [
        (ROW, "overflow: auto", WIDE, (280., 50.)),
        (ROW, "overflow: hidden", WIDE, (280., 50.)),
        (ROW, "overflow: scroll", WIDE, (280., 50.)),
        (ROW, "overflow: clip", WIDE, (600., 50.)),
        (ROW, "overflow: visible", WIDE, (600., 50.)),
        (ROW, "overflow: auto; min-width: 400px", WIDE, (400., 50.)),
        ("html { display: flex; overflow: auto }", "overflow: clip", WIDE, (600., 50.)),
        (COLUMN, "overflow: auto", TALL, (280., 100.)),
        (COLUMN, "overflow: hidden", TALL, (280., 100.)),
        (COLUMN, "overflow: clip", TALL, (280., 400.)),
        (COLUMN, "overflow: visible", TALL, (280., 400.)),
    ] {
        unsafe {
            let css = format!("{html} body {{ margin: 0; position: relative; {body} }}");
            let mut doc = page(&css, &[kid, "position: absolute; bottom: 0; right: 0; width: 10px; height: 10px"]);
            doc.commit(WINDOW.0, WINDOW.1);
            let corner = bounding_client_rect((&(*doc.root).children)[1]);
            assert_eq!((corner.x + corner.w, corner.y + corner.h), end, "{html} {body}");
        }
    }
}
