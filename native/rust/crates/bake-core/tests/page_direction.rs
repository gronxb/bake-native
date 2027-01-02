//! Which way a page reads, beside Chromium 159.0.8154.6 in a window of 280 x 160: as `body` does if that has a box, else as
//! `html` does (CSS Writing Modes 4 §8). `html` itself is laid out the same way, and what is in `#root` as `#root` says.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn page(css: &str, style: &str) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(doc.root, node, null_mut());
    doc.commit(280., 160.);
    (doc, node)
}

/// How far the page scrolls to the left and to the right, and where the left edge of `node` is before that.
unsafe fn ways(doc: &mut MockDoc, node: *mut Node) -> [f32; 3] {
    let root = doc.root;
    let x = bounding_client_rect(node).x;
    let to = [-9999., 9999.].map(|x| {
        doc.scroll_to(root, x, 0., false);
        doc.scroll_from_start(root, ((*root).scroll_x, 0.)).0
    });
    doc.scroll_to(root, 0., 0., false);
    [to[0], to[1], x]
}

const BLOCKS: [&str; 4] = ["block", "flow-root", "contents", "inline-block"];
const RULE: [(&str, [f32; 3], [f32; 3], [f32; 3]); 4] = [
    // `body` has a box | no box in a block `html` | no box in a flex or grid `html`
    ("body { direction: rtl }", [-320., 0., -320.], [0., 0., -320.], [0., 320., 0.]),
    ("html { direction: rtl }", [-320., 0., -320.], [-320., 0., -320.], [-320., 0., -320.]),
    ("html { direction: rtl } body { direction: ltr }", [0., 320., 0.], [0., 0., 0.], [-320., 0., -320.]),
    ("", [0., 320., 0.], [0., 320., 0.], [0., 320., 0.]),
];

#[test]
fn a_page_reads_as_body_does_if_it_has_a_box_and_else_as_html_does() {
    for (css, with_box, in_block, in_flex) in RULE {
        for html in BLOCKS.into_iter().chain(["flex", "grid"]) {
            for body in ["block", "flex", "grid", "flow-root", "contents"] {
                let want = match body {
                    "contents" if BLOCKS.contains(&html) => in_block,
                    "contents" => in_flex,
                    _ => with_box,
                };
                let case = format!("{css} html {{ display: {html} }} body {{ margin: 0; display: {body} }}");
                unsafe {
                    let (mut doc, node) = page(&case, "width: 600px; height: 50px; flex-shrink: 0");
                    assert_eq!(ways(&mut doc, node), want, "{case}");
                }
            }
        }
    }
}

/// An `html` that is wider than the window lies at the end where the page starts, whatever it says itself.
#[test]
fn html_is_laid_out_the_way_the_page_reads() {
    for (css, want) in [
        ("body { direction: rtl }", [-120., 0., 260.]),
        ("html { direction: rtl }", [-120., 0., 260.]),
        ("html { direction: rtl } body { direction: ltr }", [0., 120., 0.]),
    ] {
        for display in ["block", "flex", "grid"] {
            for more in ["", "position: absolute", "position: relative; left: 0", "overflow: auto"] {
                let case = format!("{css} body {{ margin: 0 }} html {{ display: {display}; width: 400px; {more} }}");
                unsafe {
                    let (mut doc, node) = page(&case, "width: 20px; height: 50px");
                    assert_eq!(ways(&mut doc, node), want, "{case}");
                }
            }
        }
    }
}

/// The page starts at the other end at once, and goes back.
#[test]
fn a_page_that_reads_the_other_way_starts_at_the_other_end() {
    const BACK: &str = "html { direction: rtl } body { margin: 0; direction: ltr }";
    const STYLE: &str = "width: 600px; height: 50px; flex-shrink: 0";
    unsafe {
        let (mut doc, node) = page(BACK, STYLE);
        for (css, want) in [
            ("html { direction: rtl } body { margin: 0; display: contents; direction: ltr }", [0., 0., 0.]),
            ("body { margin: 0; direction: rtl }", [-320., 0., -320.]),
            (BACK, [0., 320., 0.]),
        ] {
            doc.replace_stylesheet(css);
            doc.commit(280., 160.);
            assert_eq!(ways(&mut doc, node), want, "{css}");
        }
    }
}

#[test]
fn a_body_that_scrolls_by_itself_reaches_what_lies_after_its_own_start() {
    // The box begins 300 px down. What ends before the start of `body` is no content to scroll to, also not downwards.
    for (css, way, down) in [
        ("direction: rtl", "39px", 0.),
        ("direction: rtl", "0", 249.),
        ("direction: ltr", "-39px", 0.),
        ("direction: ltr", "0", 249.),
    ] {
        let (css, style) = (
            format!("html {{ overflow: auto }} #root {{ display: contents }} body {{ margin: 0; height: 134px; overflow-y: scroll; {css} }}"),
            format!("height: 83px; width: 30px; transform: translate({way}, 300px)"),
        );
        unsafe {
            let (mut doc, _) = page(&css, &style);
            let root = doc.root;
            doc.scroll_to(root, 0., 9999., false);
            assert_eq!((*root).scroll_y, down, "{css} {style}");
        }
    }
}
