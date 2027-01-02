//! What a layout costs: CASE NODES FRAMES from the environment, read with callgrind. NODES are boxes, in groups of ten.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::HostCall;
use std::ptr::null_mut;

const SHEET: &str = "body { margin: 0 } .panel { height: 2000px; flex-shrink: 0 } .row { height: 10px; flex-shrink: 0; flex-direction: row } \
    .b { flex-grow: 1; height: 5px } .in { height: 5px; width: 50% } .block { display: block } .own { display: block; height: 20px } \
    .placed { position: absolute; top: 0; left: 0; right: 0 } .shrink { position: absolute; top: 0; left: 0 } .sized { height: 20px; display: block } \
    .g { display: grid; grid-template-columns: 1fr 1fr; flex-shrink: 0 } .e { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 2px 3px; flex-shrink: 0 } \
    .ge { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 2px 3px; position: absolute } .wide { width: 150px; height: 5px } .m { margin-top: 3px } \
    .stack { height: 400px; flex-shrink: 0 } .ratio { width: 50%; aspect-ratio: 16 / 9; min-height: 3px; max-height: 900px; flex-shrink: 0 } \
    .text { font-size: 16px; line-height: 20px } \
    .rmin { width: 50%; aspect-ratio: 16 / 9; min-height: 120px; flex-shrink: 0 } .rmax { width: 50%; aspect-ratio: 16 / 9; max-height: 20px; flex-shrink: 0 } \
    .rtall { height: 60px; aspect-ratio: 16 / 9; min-width: 150px; flex-shrink: 0 } .deep { width: 90%; aspect-ratio: 2; min-height: 60px; flex-shrink: 0 }";

/// Callgrind counts only between two of these (`--collect-atstart=no`).
#[inline(never)]
fn toggle() {
    let request: [u64; 6] = [0x4354_0002, 0, 0, 0, 0, 0];
    unsafe { std::arch::asm!("rol rdi, 3", "rol rdi, 13", "rol rdi, 61", "rol rdi, 51", "xchg rbx, rbx", inout("rax") request.as_ptr() => _, inout("rdx") 0u64 => _) };
}

unsafe fn add(doc: &mut support::MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

#[test]
fn cost() {
    let env = |name: &str| std::env::var(name).unwrap();
    let (case, nodes, frames) = (env("CASE"), env("NODES").parse::<usize>().unwrap(), env("FRAMES").parse::<usize>().unwrap());
    // "leaf": one innermost box changes in each frame. Otherwise the panel gets another width, so that all in it is laid out again.
    // "first": only the first layout of the page counts.
    let (base, first) = case.strip_suffix("-first").map_or((case.as_str(), false), |base| (base, true));
    let (kind, leaf) = base.strip_suffix("-leaf").map_or((base, false), |kind| (kind, true));
    // "bare": no box has a margin.
    let (kind, bare) = kind.strip_suffix("-bare").map_or((kind, false), |kind| (kind, true));
    unsafe {
        let mut doc = support::mock_doc();
        doc.load_stylesheet(SHEET);
        let root = doc.root;
        let panel = add(&mut doc, root, "panel");
        let mut last = panel;
        for _ in 0..nodes / 10 {
            // Every chain: nine boxes in each other and one in the innermost.
            let chain: Option<[&str; 2]> = match kind {
                "blocks" => Some(["block", "block"]),
                "blocks-own" => Some(["own", "own"]),
                "blocks-mixed" => Some(["own", "block"]),
                "blocks-shrink" => Some(["shrink sized", "own"]),
                "ratios-deep" => Some(["deep", "deep"]),
                "placed-deep" => Some(["placed sized", "placed sized"]),
                _ => None,
            };
            if let Some(classes) = chain {
                let mut at = if kind == "blocks-shrink" { add(&mut doc, panel, classes[0]) } else { add(&mut doc, panel, classes[1]) };
                for level in 0..8 {
                    at = add(&mut doc, at, if kind == "blocks-shrink" { classes[1] } else { classes[level % 2] });
                }
                last = add(&mut doc, at, if bare { "in" } else { "in m" });
                continue;
            }
            match kind {
                "texts" => {
                    let row = add(&mut doc, panel, "block");
                    for _ in 0..3 {
                        let inner = add(&mut doc, row, "own");
                        let text = doc.create_node(Tag::Text);
                        doc.set_class_list(text, "text");
                        doc.set_text(text, "one two three four five six seven");
                        doc.insert_node(inner, text, null_mut());
                        last = inner;
                    }
                }
                "empty-grids" => (0..10).for_each(|_| last = add(&mut doc, panel, "e")),
                "empty-placed" => (0..10).for_each(|_| last = add(&mut doc, panel, "ge")),
                _ => {
                    let (outer, inner) = match kind {
                        "plain" => ("row", "b"),
                        "placed" => ("row", "placed"),
                        "grids" => ("g", "in"),
                        "grids-wide" => ("g shrink", "wide"),
                        "ratios-min" => ("stack", "rmin"),
                        "ratios-max" => ("stack", "rmax"),
                        "ratios-tall" => ("stack", "rtall"),
                        "ratios-row-min" => ("row", "rmin"),
                        "ratios-grid-min" => ("g", "rmin"),
                        "ratios" => ("stack", "ratio"),
                        "ratios-row" => ("row", "ratio"),
                        "ratios-grid" => ("g", "ratio"),
                        _ => panic!("{kind}"),
                    };
                    let row = add(&mut doc, panel, outer);
                    for _ in 0..10 {
                        last = add(&mut doc, row, inner);
                        if kind == "placed" {
                            last = add(&mut doc, last, "in");
                        }
                    }
                }
            }
        }
        if first {
            toggle();
            doc.commit(280., 160.);
            toggle();
            let host = doc.host.calls.len() + doc.host.page_heights.len();
            println!("CALLS {case} {nodes}: host {host} texts 0 layouts {} page heights {}", doc.layout_runs, doc.host.page_heights.len());
            return;
        }
        doc.commit(280., 160.);
        let (from, runs) = ((doc.host.calls.len(), doc.host.page_heights.len()), doc.layout_runs);
        toggle();
        for i in 0..frames {
            let (node, style) = if leaf { (last, ["height: 6px", "height: 7px"][i % 2]) } else { (panel, ["width: 200px", "width: 240px"][i % 2]) };
            doc.set_attr(node, "style", Some(style));
            doc.commit(280., 160.);
        }
        toggle();
        let calls = &doc.host.calls[from.0..];
        let texts = calls.iter().filter(|call| matches!(call, HostCall::MeasureText { .. })).count();
        if kind == "empty-grids" {
            println!("HEIGHTS {case} {nodes}: {:?} content {}", doc.host.page_heights.iter().rev().take(4).collect::<Vec<_>>(), doc.content_height());
        }
        println!("CALLS {case} {nodes}: host {} texts {texts} layouts {} page heights {}", calls.len() + doc.host.page_heights.len() - from.1, doc.layout_runs - runs, doc.host.page_heights.len() - from.1);
    }
}
