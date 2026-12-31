//! Three `flex: 1` columns whose equal share is a fraction of a 1/64 device pixel. While nothing in the row changes, no
//! box in it gets other bits, wherever the row goes, and a row that got a new width is quiet from then on.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::style_keys::{HANDLER_LAYOUT, HANDLER_PARENT_LAYOUT};
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const SCALES: [f32; 3] = [2.625, 3., 3.5];

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn restyle(doc: &mut MockDoc, node: *mut Node, style: &str) {
    doc.set_attr(node, "style", Some(style));
}

/// A page with content above a row of three columns. Each column holds a box in the flow, a fixed and an absolute one.
struct Page {
    doc: Box<MockDoc>,
    above: *mut Node,
    row: *mut Node,
    below: *mut Node,
    columns: [*mut Node; 3],
    /// Observed for their place inside the parent: the columns and the boxes in the flow.
    in_parent: Vec<*mut Node>,
    /// Observed for their place in the page: the fixed and the absolute boxes.
    in_page: Vec<*mut Node>,
}

fn row_style(width: f64) -> String {
    format!(
        "flex-direction: row; align-self: center; gap: 8px; height: 90px; flex-shrink: 0; width: {width}px"
    )
}

unsafe fn page(scale: f32) -> Page {
    let mut doc = mock_doc();
    doc.dpr = scale;
    doc.load_stylesheet("body { margin: 0 }");
    let root = doc.root;
    let outer = add(&mut doc, root, "position: relative; width: 400px");
    let above = add(&mut doc, outer, "height: 10px; flex-shrink: 0");
    let row = add(&mut doc, outer, &row_style(391.1));
    let below = add(&mut doc, outer, "height: 10px; flex-shrink: 0");
    let (mut in_parent, mut in_page) = (vec![], vec![]);
    let columns = [0, 1, 2].map(|_| {
        let column = add(&mut doc, row, "flex: 1; padding: 4.3px");
        in_parent.push(column);
        in_parent.push(add(
            &mut doc,
            column,
            "align-self: center; width: 20px; height: 20px",
        ));
        for position in ["fixed", "absolute"] {
            let style = format!(
                "position: {position}; left: 7.3px; top: 33.3px; width: 20px; height: 20px"
            );
            in_page.push(add(&mut doc, column, &style));
        }
        column
    });
    for &node in &in_parent {
        doc.set_handlers(node, HANDLER_PARENT_LAYOUT);
    }
    for &node in &in_page {
        doc.set_handlers(node, HANDLER_LAYOUT);
    }
    Page {
        doc,
        above,
        row,
        below,
        columns,
        in_parent,
        in_page,
    }
}

impl Page {
    /// Commits. How many changes the core noted, and what JavaScript reads for each observed box.
    unsafe fn commit(&mut self) -> (u64, Vec<[u32; 4]>) {
        let before = u64::from(self.doc.layout_changes());
        self.doc.commit(400., 800.);
        let mut boxes = vec![];
        for &node in &self.in_parent {
            boxes.push(self.doc.node_layout_frame(node));
            // Its place in the page moves down with the row, but not to a side.
            let rect = self.doc.node_rect(node);
            boxes.push(bake_core::style::Frame { y: 0., ..rect });
        }
        boxes.extend(self.in_page.iter().map(|&node| self.doc.node_rect(node)));
        let bits = boxes
            .iter()
            .map(|b| [b.x, b.y, b.w, b.h].map(f32::to_bits))
            .collect();
        (u64::from(self.doc.layout_changes()) - before, bits)
    }

    unsafe fn assert_indivisible_row(&self, scale: f32) {
        let width = f64::from(self.doc.node_layout_frame(self.row).w);
        let units = (width - 16.) * f64::from(scale) * 64. / 3.;
        assert!(
            (units - units.round()).abs() > 0.1,
            "{units} units at {scale}: this test needs a part of a unit"
        );
        // Chromium assigns the remaining unit to the middle column at each tested scale.
        let expected = match scale {
            2.625 => [21005., 21006., 21005.],
            3. => [24006., 24007., 24006.],
            3.5 => [28007., 28008., 28007.],
            _ => unreachable!(),
        };
        for (column, target) in self.columns.into_iter().zip(expected) {
            let actual = f64::from(self.doc.node_layout_frame(column).w) * f64::from(scale) * 64.;
            assert!((actual - target).abs() < 0.003, "{actual} vs {target} at {scale}");
        }
    }
}

/// Changes that the core noted, and commits after which JavaScript reads other bits.
#[test]
fn the_columns_of_a_row_that_moves_down_have_no_change() {
    for scale in SCALES {
        for step in [0.1, 1. / f64::from(scale)] {
            unsafe {
                let mut page = page(scale);
                let (_, first) = page.commit();
                page.assert_indivisible_row(scale);
                let start = page.doc.node_rect(page.row).y;
                let (mut noted, mut read, mut moved) = (0, 0, 0);
                for i in 1..=500_u32 {
                    let height = 11. + f64::from(i * 7919 % 9001) * step;
                    restyle(
                        &mut page.doc,
                        page.above,
                        &format!("height: {height}px; flex-shrink: 0"),
                    );
                    let (changes, boxes) = page.commit();
                    noted += changes;
                    read += u32::from(boxes != first);
                    moved += u32::from(page.doc.node_rect(page.row).y > start);
                }
                assert_eq!(
                    (noted, read, moved),
                    (0, 0, 500),
                    "noted, read, moved at {scale}, steps of {step} px"
                );
            }
        }
    }
}

#[test]
fn a_page_that_stands_still_has_no_change_however_often_it_is_laid_out() {
    for scale in SCALES {
        unsafe {
            let mut page = page(scale);
            let (_, first) = page.commit();
            page.assert_indivisible_row(scale);
            let (mut noted, mut read) = (0, 0);
            let runs = page.doc.layout_runs;
            for i in 0..300 {
                match i % 3 {
                    // Nothing new at all.
                    0 => {}
                    // Only a color.
                    1 => restyle(
                        &mut page.doc,
                        page.above,
                        &format!(
                            "height: 10px; flex-shrink: 0; background: rgb({}, 0, 0)",
                            i % 200
                        ),
                    ),
                    // A new layout that moves nothing above it.
                    _ => restyle(
                        &mut page.doc,
                        page.below,
                        &format!("height: {}px; flex-shrink: 0", 11 + i),
                    ),
                }
                let (changes, boxes) = page.commit();
                noted += changes;
                read += u32::from(boxes != first);
            }
            assert!(page.doc.layout_runs - runs >= 100, "it was laid out again");
            assert_eq!((noted, read), (0, 0), "noted, read at {scale}");
        }
    }
}

/// The row whose boxes can get other last bits with a new width (#1103). It ends with the last width.
#[test]
fn a_centred_row_is_quiet_after_its_last_new_width() {
    for scale in SCALES {
        unsafe {
            let mut page = page(scale);
            for i in 1..=60_u32 {
                restyle(
                    &mut page.doc,
                    page.row,
                    &row_style(120. + f64::from(i * 73 % 200) + f64::from(i % 10) / 10.),
                );
                let (changes, last) = page.commit();
                assert!(changes > 0, "a new width is noted");
                // The app answers with commits of its own, as after `setState` in `onLayout`.
                for answer in 0..5 {
                    restyle(
                        &mut page.doc,
                        page.below,
                        &format!("height: {}px; flex-shrink: 0", 11 + answer),
                    );
                    assert_eq!(
                        page.commit(),
                        (0, last.clone()),
                        "width {i} at {scale}, answer {answer}"
                    );
                }
            }
        }
    }
}
