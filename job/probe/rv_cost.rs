//! rv_cost <case> <times> [css file]: commits of a page, for the instruction count. The same program at both commits.
#![allow(unsafe_op_in_unsafe_fn)]
#[path = "../tests/support/mod.rs"]
mod support;
use bake_core::{node::Node, style::Transform2D, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = "body { margin: 0 } .b { width: 100px; height: 20px; background: blue } .o5 { opacity: .5 } .press:active { opacity: .5 } .hov:hover { opacity: .5 } .bg:hover { background: red } .calm { color: red } .t { transition: opacity 1000000ms linear } .rel { position: relative } .pad { padding-top: 1px }";
unsafe fn div(d: &mut MockDoc, p: *mut Node, c: &str) -> *mut Node { let n = d.create_node(Tag::View); if !c.is_empty() { d.set_class_list(n, c); } d.insert_node(p, n, null_mut()); n }
/// 10 sections of 25 rows, each row two plain wrappers and a box.
unsafe fn page(css: &str, class: &str, wrap: &str) -> (Box<MockDoc>, Vec<*mut Node>, *mut Node) {
    let mut d = mock_doc(); d.load_stylesheet(css); let root = d.root; let mut boxes = vec![]; let top = div(&mut d, root, "");
    for _ in 0..std::env::var("RV_SECTIONS").map_or(10, |v| v.parse().unwrap()) { let s = div(&mut d, top, ""); for _ in 0..std::env::var("RV_ROWS").map_or(25, |v| v.parse().unwrap()) { let w = div(&mut d, s, wrap); let w = div(&mut d, w, wrap); boxes.push(div(&mut d, w, class)); } }
    d.commit(400., 800.); d.host.calls.clear(); (d, boxes, top)
}
fn main() { unsafe {
    let a: Vec<String> = std::env::args().collect(); let n = a[2].parse::<usize>().unwrap();
    let css = a.get(3).map_or(CSS.to_string(), |f| format!("{}{CSS}", std::fs::read_to_string(f).unwrap()));
    let (case, kind) = a[1].split_once('-').unwrap();
    let (class, wrap) = match kind { "plain" => ("b", ""), "layer" => ("b o5", ""), "rel" => ("b rel", ""), "kept" => ("b o5", "press"), "hov" => ("b hov", ""), _ => panic!() };
    let (mut d, boxes, top) = page(&css, class, wrap);
    for i in 0..n {
        d.host.calls.clear();
        match case {
            "mount" => { std::hint::black_box(page(&css, class, wrap)); }
            "class" => { let b = boxes[i % boxes.len()]; d.set_class_list(b, if i / boxes.len() % 2 == 0 { "b calm" } else { class }); d.commit(400., 800.); }
            "layout" => { d.commit(400. + (i % 2) as f32, 800.); }
            "sheet" => { d.replace_stylesheet(&format!("{css}.x{i}{{color:red}}")); d.commit(400., 800.); }
            "hover" => { d.input.set_hover(if i % 2 == 0 { boxes[i % boxes.len()] } else { null_mut() }); d.commit(400., 800.); }
            "section" => { let s = (&(*top).children)[i % 10]; d.set_class_list(s, if i / 10 % 2 == 0 { "pad" } else { "" }); d.commit(400., 800.); }
            "tick" => { d.set_transform_direct(top, Transform2D { tx: i as f32 + 1., ..Transform2D::IDENTITY }); d.commit(400., 800.); }
            "fade" => { if i == 0 { d.set_class_list(top, "t"); d.commit(400., 800.); d.set_class_list(top, "t o5"); d.commit(400., 800.); d.tick_motion_and_flush(0.); } d.tick_motion_and_flush(i as f64 + 1.); }
            _ => panic!(),
        }
    }
} }
