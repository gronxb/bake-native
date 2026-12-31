//! A box that is as wide as its text has no room to spare: a host that breaks lines itself keeps a line up to 1/64
//! device px wider than its box, and no more. So the frame and the insets that the host gets have to lead back to the
//! whole width, wherever the box is. `LabelInItsOwnBoxTest` has the way from there to the drawn line on Android.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{doc::HostFontMetrics, node::Node, tags::Tag};
use bake_host::MockViewId;
use std::{cell::Cell, ptr::null_mut};
use support::{MockDoc, mock_doc};

const SIZE: f32 = 10.7;

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// The width that the host has for the lines of `node`, in 1/64 device px.
unsafe fn content_units(doc: &MockDoc, node: *mut Node) -> f64 {
    let view = &doc.host.views[&MockViewId((*node).view as usize)];
    let scale = f64::from(doc.dpr);
    let frame = view.frame.expect("the text has a frame");
    // Android rounds both edges to whole pixels.
    let [left, right] = [frame.x, frame.x + frame.w].map(|x| (x * doc.dpr).round());
    let [_, inset_right, _, inset_left] = view.text_runs.as_ref().expect("the text was sent").insets;
    (f64::from(right - left) - (f64::from(inset_left) + f64::from(inset_right)) * scale) * 64.0
}

#[test]
fn a_box_of_its_own_text_has_the_whole_width_wherever_it_is() {
    let mut wrong = vec![];
    let mut seen = 0;
    for scale in [1.0, 1.25, 2.0, 2.625, 3.0] {
        for place in [0, 1_000, 16_000, 100_000, 1_000_000] {
            for (width, gap) in [("3000px", "0.333333px"), ("33.3333%", "0.7px")] {
                unsafe {
                    let mut doc = mock_doc();
                    doc.dpr = scale;
                    doc.load_stylesheet("body { margin: 0 }");
                    let root = doc.root;
                    let far = add(&mut doc, root, Tag::View, &format!(
                        "position: absolute; left: {place}px; top: {place}px; width: 9000px; padding: 0.333333px"
                    ));
                    let row = add(&mut doc, far, Tag::View, &format!(
                        "flex-direction: row; align-items: flex-start; width: {width}; gap: {gap}"
                    ));
                    let labels: Vec<_> = (0..40).map(|i| {
                        let padding = ["0", "0 0.333333px", "0 0.7px 0 8px", "0 8.1px"][i % 4];
                        let node = add(&mut doc, row, Tag::Text, &format!(
                            "display: block; flex-shrink: 0; font-size: {SIZE}px; padding: {padding}"
                        ));
                        let text = format!("{} ok", "x".repeat(1 + i % 13));
                        doc.set_text(node, &text);
                        (node, text.len())
                    }).collect();
                    doc.commit(400., 900.);
                    for (node, letters) in labels {
                        // The mock host has 0.6 of the size for each letter.
                        let text = letters as f64 * f64::from(SIZE) * 0.6 * f64::from(scale) * 64.0;
                        let room = content_units(&doc, node);
                        seen += 1;
                        if room < text - 0.1 || room > text + 1.1 {
                            wrong.push((scale, place, width, letters, room, text));
                        }
                    }
                }
            }
        }
    }
    assert_eq!(seen, 2000);
    assert!(wrong.is_empty(), "{} of {seen} (scale, place, row, letters, room, text): {:?}", wrong.len(), &wrong[..wrong.len().min(8)]);
}

/// The size of a line in [`host_of_exact_widths`].
const LINE: f32 = 20.0;

/// A host whose texts are as wide as their font size, and half of it for each of their two words. It breaks a line that is
/// wider than its room by the smallest number, as iOS does when it measures, so a box that lost any of its width shows.
unsafe fn host_of_exact_widths(doc: &mut MockDoc) {
    doc.styled_measure = Some(|_, _, _, natural, _, _, _, room, _, _| {
        Some(if natural <= room { (natural, LINE) } else { (room, 2.0 * LINE) })
    });
}

/// A box that takes its width from the text gives the host that width back, and the text stays on one line in it. With
/// `letter-spacing` the core adds to the host's width, so there the host is told, and in a paragraph of several styles too.
#[test]
fn a_text_in_a_box_of_its_own_width_is_whole_at_any_width() {
    const LETTERS: f32 = 5.0;
    const SPACING: f32 = 0.7;
    let mut seed = 11_u32;
    let mut below = |end: f64| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (f64::from(seed >> 8) / f64::from(1 << 24) * end).floor()
    };
    let mut wrong = vec![];
    let mut seen = 0;
    for scale in [1.0_f32, 2.0, 2.625, 3.0] {
        for kind in ["plain", "spaced", "paragraph"] {
            unsafe {
                let mut doc = mock_doc();
                doc.dpr = scale;
                doc.load_stylesheet("body { margin: 0 }");
                if kind != "paragraph" {
                    host_of_exact_widths(&mut doc);
                }
                let root = doc.root;
                let page = add(&mut doc, root, Tag::View, "position: absolute; left: 0; top: 0; width: 9000px");
                let per_px = 64.0 * f64::from(scale);
                let texts: Vec<_> = (0..1000).map(|_| {
                    let units = 640.0 + below(990.0 * per_px);
                    let left = below(4000.0 * per_px) / per_px;
                    let width = (units / per_px) as f32;
                    // Five letters of 0.6 of the size, by the mock host.
                    let size = if kind == "paragraph" { width / LETTERS / 0.6 } else { width };
                    let spacing = if kind == "spaced" { SPACING } else { 0.0 };
                    let node = add(&mut doc, page, Tag::Text, &format!(
                        "display: block; position: absolute; left: {left}px; top: 0; font-family: Exact; \
                         font-size: {size}px; line-height: normal; letter-spacing: {spacing}px"
                    ));
                    if kind == "paragraph" {
                        for (part, color) in [("ab ", "red"), ("cd", "blue")] {
                            let run = add(&mut doc, node, Tag::Text, &format!("display: inline; color: {color}"));
                            doc.set_text(run, part);
                        }
                    } else {
                        doc.set_text(node, "ab cd");
                    }
                    (node, width + spacing * LETTERS)
                }).collect();
                doc.commit(400., 900.);
                for (node, text) in texts {
                    let text = f64::from(text) * per_px;
                    let room = content_units(&doc, node);
                    let told = doc.host.views[&MockViewId((*node).view as usize)].text_runs.as_ref().unwrap().unbroken;
                    let lines = ((*node).applied.frame.unwrap().h / LINE).round();
                    seen += 1;
                    let right = match kind {
                        // The host has measured these letters, so it is not told. It has the text's width, on the grid.
                        "plain" => !told && (room - text).abs() < 0.1 && lines == 1.0,
                        "spaced" => told && room > text - 0.1 && room < text + 1.1,
                        // Each of the two parts is rounded up by itself.
                        _ => told && room > text - 0.1 && room < text + 2.1,
                    };
                    if !right {
                        wrong.push((kind, scale, text, room, told, lines));
                    }
                }
            }
        }
    }
    assert_eq!(seen, 12_000);
    assert!(
        wrong.is_empty(),
        "{} of {seen} (kind, scale, text, room, told, lines): {:?}", wrong.len(), &wrong[..wrong.len().min(8)]
    );
}

thread_local!(static KEPT: Cell<f32> = const { Cell::new(0.0) });

/// A word that is one layout unit wider than its box stays on its line, as in Chromium. A host that keeps such a line
/// (Android) measures one line and draws the text itself. One that breaks it (iOS) would cut the word, so there the core
/// has the line. With `letter-spacing` the core adds up the line, by the same rule for each host.
#[test]
fn a_word_one_unit_wider_than_its_box_has_one_line() {
    const WORD: &str = "word";
    const SIZE: f32 = 40.0;
    let mut wrong = vec![];
    for scale in [1.0_f32, 2.0, 3.0] {
        let unit = 1.0 / 64.0 / scale;
        for (host, kept) in [("keeps", unit * 1.01), ("breaks", 0.0)] {
            for spacing in [0.0, 2.0] {
                for units in [0.0, 1.0] {
                    let pieces = if host == "breaks" && spacing == 0.0 && units == 1.0 { WORD } else { "" };
                    unsafe {
                        KEPT.set(kept);
                        let mut doc = mock_doc();
                        doc.dpr = scale;
                        doc.load_stylesheet("body { margin: 0 }");
                        // Each text is as wide as its font size.
                        doc.styled_measure = Some(|_, _, _, size, _, _, _, room, _, _| {
                            Some(if size <= room + KEPT.get() { (size.min(room), LINE) } else { (room, 2.0 * LINE) })
                        });
                        doc.styled_font_metrics = Some(|_, _, _, _, _| {
                            Some(HostFontMetrics { ascent: 15.0, descent: 5.0, normal_line_height: LINE, ..Default::default() })
                        });
                        let width = SIZE + spacing * WORD.len() as f32 - units * unit;
                        let root = doc.root;
                        let node = add(&mut doc, root, Tag::Text, &format!(
                            "display: block; width: {width}px; font-family: Exact; font-size: {SIZE}px; \
                             line-height: normal; letter-spacing: {spacing}px"
                        ));
                        doc.set_text(node, WORD);
                        doc.commit(400.0, 900.0);
                        let height = (*node).applied.frame.unwrap().h;
                        let drawn: String = (*node).text_fragments().iter().map(|f| f.text.as_str()).collect();
                        if height != LINE || drawn != pieces {
                            wrong.push((scale, host, spacing, units, height, drawn));
                        }
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "(scale, host, spacing, units too wide, height, the core's pieces): {wrong:?}");
}
