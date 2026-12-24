//! Probe, not for main. A box stays where it is in the page while its parent moves. How often does the core note a
//! change, and how often is the box that JS reads (`localRect` = `node_rect`) another one, bit for bit?
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style_keys::HANDLER_LAYOUT, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

#[test]
fn noise() {
    for scale in [1f32, 2., 2.625, 3., 3.5] {
        for lengths in ["whole px", "tenths of a px", "whole device px"] {
            for position in ["fixed", "absolute"] {
                unsafe {
                    let mut seed = 7u64;
                    let mut random = move |n: u64| {
                        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                        (seed >> 33) % n
                    };
                    let length = |n: u64| match lengths {
                        "whole px" => n as f64,
                        "tenths of a px" => n as f64 + (n % 10) as f64 / 10.,
                        _ => n as f64 / f64::from(scale),
                    };
                    let mut doc = mock_doc();
                    doc.dpr = scale;
                    doc.load_stylesheet("body { margin: 0 }");
                    let root = doc.root;
                    let above = add(&mut doc, root, "height: 10px; flex-shrink: 0");
                    let parent = add(&mut doc, root, "height: 50px; flex-shrink: 0; position: static");
                    let (mut commits, mut noted, mut reach, mut other) = (0, 0, 0, 0);
                    let mut examples = Vec::new();
                    for _ in 0..40 {
                        let top = length(random(700));
                        let style = format!("position: {position}; top: {top}px; left: 0; width: 20px; height: 20px");
                        let watched = add(&mut doc, parent, &style);
                        doc.set_handlers(watched, HANDLER_LAYOUT);
                        doc.commit(400., 800.);
                        let mut last = doc.node_rect(watched);
                        for _ in 0..50 {
                            let height = length(1 + random(2000));
                            doc.set_attr(above, "style", Some(&format!("height: {height}px; flex-shrink: 0")));
                            let before = doc.layout_changes();
                            doc.commit(400., 800.);
                            let note = doc.layout_changes() != before;
                            let now = doc.node_rect(watched);
                            let differs = (now.x, now.y, now.w, now.h) != (last.x, last.y, last.w, last.h);
                            assert!((now.y - last.y).abs() < 0.01, "the box really moved: {now:?} {last:?}");
                            commits += 1;
                            noted += usize::from(note);
                            reach += usize::from(note && differs);
                            other += usize::from(!note && differs);
                            if differs && examples.len() < 2 {
                                examples.push(format!("top {top} above {height}: y {:?} then {:?}", last.y, now.y));
                            }
                            last = now;
                        }
                        doc.remove_node(parent, watched);
                    }
                    println!("NOISE {scale} | {lengths} | {position} | commits {commits} | noted {noted} | noted and JS differs {reach} | not noted but JS differs {other} | {examples:?}");
                }
            }
        }
    }
}
