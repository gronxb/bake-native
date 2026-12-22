//! CSS 2.2 §10.6 and §10.8. The FixtureMono advances and content area are
//! independent of the engine, as in the Chromium layout differential.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/mono.rs"]
mod mono;
mod support;

use bake_core::{node::Node, style::Frame, tags::Tag};
use support::{MockDoc, mock_doc};

unsafe fn span(doc: &mut MockDoc, parent: *mut Node, class: &str, text: &str) -> *mut Node {
    let node = doc.create_node(Tag::Text);
    doc.set_class_list(node, class);
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

unsafe fn paragraph(css: &str) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    mono::install(&mut doc);
    doc.load_stylesheet(&format!(
        ".line {{ display:block; font: 16px/24px FixtureMono; width:300px }} {css}"
    ));
    let root = doc.root;
    let line = span(&mut doc, root, "line", "");
    (doc, line)
}

fn matches(f: Frame, expected: [f32; 4]) -> bool {
    [f.x, f.y, f.w, f.h]
        .into_iter()
        .zip(expected)
        .all(|(v, e)| (v - e).abs() <= 0.5)
}

#[test]
fn every_decorated_run_advances_by_the_margin_box_and_reports_the_border_box() {
    for display in ["inline", "inline-block", "inline-flex"] {
        for (padding, border) in [(0, 2), (3, 0), (5, 1)] {
            unsafe {
                let (mut doc, line) = paragraph(&format!(
                    ".label {{ display:{display}; margin:3px 6px 5px 4px; padding:{padding}px; border:{border}px solid }}"
                ));
                span(&mut doc, line, "lead", "A");
                let label = span(&mut doc, line, "label", "box");
                let tail = span(&mut doc, line, "tail", "B");
                doc.commit(400., 300.);
                let edge = (padding + border) as f32;
                let width = 28.8125 + edge * 2.;
                let (top, height, line_height, text_y) = if display == "inline" {
                    (1. - edge, 21. + edge * 2., 24., 1.)
                } else {
                    (3., 24. + edge * 2., 32. + edge * 2., 4. + edge)
                };
                let f = (*label).applied.frame.unwrap();
                let expected = [13.609375, top, width, height];
                assert!(matches(f, expected), "{display} {f:?} vs {expected:?}");
                // Calibration: the same glyphs with their padding and border stripped.
                assert!(!matches(Frame { w: 28.8125, ..f }, expected));
                assert!(matches(
                    (*tail).applied.frame.unwrap(),
                    [19.609375 + width, text_y, 9.609375, 21.]
                ));
                assert_eq!((*line).applied.frame.unwrap().h, line_height);
                let paint = (*line).text_fragments();
                let run = paint.iter().find(|r| r.text == "box").unwrap();
                assert_eq!(run.run, 1);
                assert!(matches(run.frame, [13.609375 + edge, text_y, 28.8125, 21.]));
                assert_eq!(run.baseline, text_y + 16.);
                assert_eq!(paint.iter().find(|r| r.text == "B").unwrap().run, 2);
            }
        }
    }
}

#[test]
fn nested_badge_after_forced_break_offsets_descendants_and_paint_once() {
    unsafe {
        let (mut doc, line) = paragraph(
            ".line { white-space:pre-wrap } .outer { display:inline-flex; padding:3px 5px; margin:2px 4px }
             .inner { display:inline-block; padding:2px 3px; border:1px solid }
             .raised { position:relative; bottom:4px; left:2px }",
        );
        span(&mut doc, line, "lead", "A\nB");
        let outer = span(&mut doc, line, "outer", "");
        let prefix = span(&mut doc, outer, "prefix", "C ");
        doc.set_attr(prefix, "data-bake-text", Some("1"));
        let inner = span(&mut doc, outer, "inner", "");
        let raised = span(&mut doc, inner, "raised", "D");
        span(&mut doc, line, "tail", "E");
        doc.commit(400., 300.);
        for _ in 0..2 {
            let f = (*outer).applied.frame.unwrap();
            assert!(matches(f, [13.609375, 26., 46.8125, 36.]), "{f:?}");
            let i = (*inner).applied.frame.unwrap();
            assert!(matches(i, [24.203125, 3., 17.609375, 30.]), "{i:?}");
            assert!(matches((*raised).applied.frame.unwrap(), [6., 0., 9.609375, 21.]));
            let paint = (*line).text_fragments();
            let next_line = paint.iter().find(|r| r.text == "B").unwrap();
            assert!(matches(next_line.frame, [0., 33., 9.609375, 21.]), "{:?}", next_line.frame);
            let d = paint.iter().find(|r| r.text == "D").unwrap();
            assert!(matches(d.frame, [43.8125, 29., 9.609375, 21.]), "{:?}", d.frame);
            assert_eq!(d.baseline, 45.);
            assert_eq!(d.run, 2);
            doc.commit(420., 300.);
        }
    }
}

#[test]
fn clipped_empty_inline_uses_bottom_baseline_and_relative_position_does_not_advance_text() {
    unsafe {
        let (mut doc, line) = paragraph(
            ".dot { display:inline-block; width:12px; height:10px; padding:1px; border:1px solid;
                    position:relative; bottom:3px; overflow:hidden; box-sizing:content-box }",
        );
        span(&mut doc, line, "lead", "A");
        let dot = span(&mut doc, line, "dot", "");
        let tail = span(&mut doc, line, "tail", "B");
        doc.commit(400., 300.);
        let f = (*dot).applied.frame.unwrap();
        assert!(matches(f, [9.609375, 0., 16., 14.]), "{f:?}");
        assert!(matches((*tail).applied.frame.unwrap(), [25.609375, 1., 9.609375, 21.]));
    }
}
