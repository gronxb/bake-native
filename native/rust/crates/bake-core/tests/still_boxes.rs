//! A box that keeps its place in the page while its parent moves has the same bits for JavaScript, and nobody hears
//! of it. At scales such as 2.625 a length in CSS pixels has no exact `f32`, so a sum of them could differ.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, style_keys::HANDLER_LAYOUT, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const SCALES: [f32; 7] = [1., 1.5, 2., 2.625, 2.75, 3., 3.5];

unsafe fn page(scale: f32) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.dpr = scale;
    doc.load_stylesheet("body { margin: 0 }");
    doc
}

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// Commits. What JavaScript reads as the place of `node`, and whether the core noted a change of it.
unsafe fn commit(doc: &mut MockDoc, node: *mut Node) -> ([f32; 4], bool) {
    let before = doc.layout_changes();
    doc.commit(400., 800.);
    let r = doc.node_rect(node);
    ([r.x, r.y, r.w, r.h], doc.layout_changes() != before)
}

/// Repeatable numbers below `n`.
struct Numbers(u64);
impl Numbers {
    fn below(&mut self, n: u64) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((self.0 >> 33) % n) as f64
    }
}

#[test]
fn a_box_that_stays_in_the_page_has_the_same_bits_while_its_parent_moves() {
    let mut wrong = Vec::new();
    for scale in SCALES {
        for tenths in [true, false] {
            // A tenth of a CSS pixel, or a whole device pixel.
            let step = if tenths { 0.1 } else { 1. / f64::from(scale) };
            for case in [
                "fixed",
                "absolute",
                "in a scaled page",
                "in a scrolled page",
                "centred",
            ] {
                unsafe {
                    let mut numbers = Numbers(7);
                    let mut doc = page(scale);
                    let root = doc.root;
                    let outer = match case {
                        // From the corner: the page gets higher with the box above, so its middle moves.
                        "in a scaled page" => "transform: scale(1.25); transform-origin: 0 0",
                        "in a scrolled page" => "height: 300px; overflow: scroll",
                        _ => "",
                    };
                    let outer = add(
                        &mut doc,
                        root,
                        &format!("position: relative; width: 400px; {outer}"),
                    );
                    let above = add(&mut doc, outer, "height: 10px; flex-shrink: 0");
                    let parent = add(&mut doc, outer, "height: 50px; flex-shrink: 0");
                    if case == "in a scrolled page" {
                        add(&mut doc, outer, "height: 5000px; flex-shrink: 0");
                        doc.commit(400., 800.);
                        doc.set_scroll_offset(outer, 0., 37.3);
                    }
                    let (mut commits, mut noted, mut read) = (0, 0, 0);
                    let mut first = None;
                    for _ in 0..12 {
                        let top = numbers.below(5000) * step;
                        let place = match case {
                            "centred" => "align-self: center".to_owned(),
                            "fixed" => format!("position: fixed; left: 7px; top: {top}px"),
                            _ => format!("position: absolute; left: 7px; top: {top}px"),
                        };
                        let still = add(
                            &mut doc,
                            parent,
                            &format!("width: 20px; height: 20px; {place}"),
                        );
                        doc.set_handlers(still, HANDLER_LAYOUT);
                        let (mut last, _) = commit(&mut doc, still);
                        for _ in 0..25 {
                            if case == "centred" {
                                let width = 20. + numbers.below(1000) * step;
                                // Even device units let both nested centers divide exactly.
                                let units = f64::from(scale) * 64.;
                                let width = f64::from(((width * units) as f32 as i32) & !1) / units;
                                let style = format!(
                                    "height: 50px; flex-shrink: 0; align-self: center; width: {width}px"
                                );
                                doc.set_attr(parent, "style", Some(&style));
                            } else {
                                let height = 1. + numbers.below(9000) * step;
                                doc.set_attr(
                                    above,
                                    "style",
                                    Some(&format!("height: {height}px; flex-shrink: 0")),
                                );
                            }
                            let (now, note) = commit(&mut doc, still);
                            for (a, b) in now.iter().zip(last) {
                                assert!(
                                    (a - b).abs() < 0.01,
                                    "{case} at {scale}: it moved, {last:?} to {now:?}"
                                );
                            }
                            commits += 1;
                            noted += usize::from(note);
                            read += usize::from(now != last);
                            if now != last {
                                first.get_or_insert((last, now));
                            }
                            last = now;
                        }
                        doc.remove_node(parent, still);
                    }
                    if noted + read > 0 {
                        wrong.push(format!(
                            "{case} at {scale}, steps of {step:.3} px: of {commits} commits {noted} noted, {read} with other bits, first {first:?}"
                        ));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// Nothing is taken for noise: the smallest step of the layout, 1/64 device pixel, is a new place.
#[test]
fn the_smallest_step_of_the_layout_is_noted_and_read() {
    for scale in SCALES {
        for position in ["fixed", "absolute"] {
            unsafe {
                let mut doc = page(scale);
                let root = doc.root;
                add(&mut doc, root, "height: 33.3px; flex-shrink: 0");
                let parent = add(&mut doc, root, "height: 50px; flex-shrink: 0");
                let node = add(&mut doc, parent, "");
                doc.set_handlers(node, HANDLER_LAYOUT);
                let mut last = f32::MIN;
                for units in 20_000..20_050 {
                    let top = f64::from(units) / 64. / f64::from(scale);
                    let style = format!(
                        "position: {position}; top: {top}px; left: 0; width: 20px; height: 20px"
                    );
                    doc.set_attr(node, "style", Some(&style));
                    let (now, note) = commit(&mut doc, node);
                    assert!(
                        note && now[1] > last,
                        "{position} at {scale}, unit {units}: {last} to {}",
                        now[1]
                    );
                    last = now[1];
                }
            }
        }
    }
}

/// Chromium truncates the two centered offsets independently. With an odd number of
/// units in the parent, the child can really move by one unit and must report it.
#[test]
fn nested_centers_report_exactly_the_moves_observed_in_chromium() {
    let mut off_center = 0;
    for scale in SCALES {
        let units = f64::from(scale) * 64.;
        for step in [0.1, 1. / f64::from(scale)] {
            unsafe {
                let mut numbers = Numbers(7);
                let mut doc = page(scale);
                let root = doc.root;
                let outer = add(&mut doc, root, "position: relative; width: 400px");
                add(&mut doc, outer, "height: 10px; flex-shrink: 0");
                let parent = add(&mut doc, outer, "height: 50px; flex-shrink: 0");
                let mut expected = 190.;
                for _ in 0..12 {
                    numbers.below(5000); // Same sequence as the stationary control.
                    let child = add(&mut doc, parent, "width: 20px; height: 20px; align-self: center");
                    doc.set_handlers(child, HANDLER_LAYOUT);
                    assert_eq!(commit(&mut doc, child).0, [expected, 10., 20., 20.]);
                    for _ in 0..25 {
                        let width = 20. + numbers.below(1000) * step;
                        let style = format!("height: 50px; flex-shrink: 0; align-self: center; width: {width}px");
                        doc.set_attr(parent, "style", Some(&style));
                        let middle = (width * units) as f32 as i32;
                        let x = ((400. * units) as i32 - middle) / 2 + (middle - (20. * units) as i32) / 2;
                        let next = x as f32 / units as f32;
                        let (rect, noted) = commit(&mut doc, child);
                        assert_eq!(rect, [next, 10., 20., 20.], "width {width} at {scale}");
                        assert_eq!(noted, next != expected, "width {width} at {scale}");
                        off_center += usize::from(next != 190.);
                        expected = next;
                    }
                    doc.remove_node(parent, child);
                }
            }
        }
    }
    // Chromium measurement across the original 4,200 widths and seven device scales.
    assert_eq!(off_center, 787);
}
