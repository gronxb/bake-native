//! What the walk that places the boxes after a layout finds out for the end of the page (`page_style.rs`).
use super::*;
use crate::events::TOP_LAYER_STATES;
use crate::layout::Sides;

/// The boxes in the flow of the page, as the walk that places them after a layout finds them.
#[derive(Default)]
pub(super) struct PageFlow {
    /// Only for the question at the end of that walk.
    is_known: bool,
    /// Where the layout places them from.
    from: Option<(f32, f32)>,
    /// How far those go that only lie there.
    plain: Option<Sides>,
    others: Vec<*mut Node>,
}

impl PageFlow {
    pub(super) fn is_known(&self) -> bool {
        self.is_known
    }

    pub(super) fn plain(&self) -> Option<Sides> {
        self.plain
    }

    pub(super) fn others(&self) -> &[*mut Node] {
        &self.others
    }
}

/// Whether the page ends with the frame of `n` as far as `n` goes: no transform and nothing that runs out of it counts.
#[inline]
pub(super) fn only_lies_there(n: &Node, (f, spread): (Frame, Option<Sides>)) -> bool {
    spread.is_none()
        && f.w > 0.
        && f.h > 0.
        && !n.computed.has_transform
        && n.computed.display != DISPLAY_CONTENTS
        && !n.removed
        && !n.holds_transform
        && !n.element_state.intersects(TOP_LAYER_STATES)
}

/// The sides of the box `f`, which the layout places from `from`, in something that lies at `at`.
#[inline]
pub(super) fn sides_at(f: Frame, from: (f32, f32), at: (f32, f32)) -> Sides {
    let (left, top) = (f.x + from.0 + at.0, f.y + from.1 + at.1);
    Sides { left, right: left + f.w, down: top + f.h }
}

impl DocCore {
    /// Call for each child of the page after the layout when it has its place. Another walk over them for the end of the
    /// page would read each from memory once more.
    #[inline]
    pub(super) unsafe fn note_page_child(&mut self, c: *mut Node) {
        if matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED) || (*c).page_box().is_some() {
            return;
        }
        let placed = self.layout.placed_with_spread((*c).layout_id);
        if only_lies_there(&*c, placed) {
            let from = match self.page_flow.from {
                Some(from) => from,
                None => *self.page_flow.from.insert(self.placed_at(c)),
            };
            let sides = sides_at(placed.0, from, (0., 0.));
            self.page_flow.plain = Some(self.page_flow.plain.map_or(sides, |plain| plain.join(sides)));
        } else {
            self.page_flow.others.push(c);
        }
    }

    /// The walk over the children of the page is over. What it found answers until `forget_page_flow`.
    pub(super) unsafe fn page_flow_is_known(&mut self) {
        #[cfg(test)]
        let asked = self.boxes_asked.get();
        // Of a walk over each box of the page.
        #[cfg(debug_assertions)]
        let extent = {
            self.looks_at_all.set(true);
            let extent = self.page_extent();
            self.looks_at_all.set(false);
            extent
        };
        self.page_flow.is_known = true;
        #[cfg(debug_assertions)]
        {
            let known = self.page_extent();
            let near = |a: f32, b: f32| (a - b).abs() < 1. / 128.;
            assert!(near(extent.width, known.width) && near(extent.height, known.height), "the page found another end: {extent:?}, {known:?}");
        }
        #[cfg(test)]
        self.boxes_asked.set(asked);
    }

    pub(super) fn forget_page_flow(&mut self) {
        let mut others = std::mem::take(&mut self.page_flow.others);
        others.clear();
        self.page_flow = PageFlow { others, ..PageFlow::default() };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;

    const RULES: &str = "body { margin: 0 } .b { width: 50px; height: 100px; flex-shrink: 0 } .in { transform: translateY(10px) }
        .out { transform: translateY(900px) } .lit { opacity: 0.5; background-color: red } .b:hover { transition: all 100ms linear }
        .in:hover { transform: translateY(20px) } .out:hover { transform: translateY(1000px) } .lit:hover { opacity: 1; background-color: blue }";

    /// A page in a window of 390 x 844 with a box of 50 x 100 for each of `classes`.
    unsafe fn page(classes: &[&str]) -> (Box<Doc<MockHostConfig>>, Vec<*mut Node>) {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(RULES);
        let boxes = classes.iter().map(|class| {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, &format!("b {class}"));
            doc.insert_node(doc.root, node, null_mut());
            node
        });
        let boxes = boxes.collect();
        doc.commit(390., 844.);
        (doc, boxes)
    }

    /// The end that the host has, and the one of a walk over all boxes.
    unsafe fn ends(doc: &Doc<MockHostConfig>) -> (f32, f32) {
        (doc.page_height, doc.page_extent().height)
    }

    #[test]
    fn a_layout_asks_only_the_boxes_that_do_more_than_lie_there() {
        unsafe {
            let (mut doc, boxes) = page(&[["b"; 20].as_slice(), &["in", "out"]].concat());
            assert_eq!(ends(&doc), (3100., 3100.));
            doc.set_attr(boxes[3], "style", Some("height: 150px"));
            let asked = doc.boxes_asked.get();
            doc.commit(390., 844.);
            assert_eq!(doc.boxes_asked.get() - asked, 2);
            assert_eq!(ends(&doc), (3150., 3150.));
        }
    }

    /// The layout places only a part again, the last box gets smaller, a child goes, or nothing but a transform changes.
    #[test]
    fn the_page_ends_where_its_boxes_end_after_each_change() {
        unsafe {
            // The one before the last goes up and down later.
            let (mut doc, boxes) = page(&[["b"; 18].as_slice(), &["in", "b"]].concat());
            assert_eq!(ends(&doc), (2000., 2000.));
            let inner = doc.create_node(Tag::View);
            doc.set_attr(inner, "style", Some("height: 30px"));
            doc.insert_node(boxes[2], inner, null_mut());
            doc.commit(390., 844.);
            assert_eq!(ends(&doc), (2000., 2000.), "a part");
            doc.set_attr(inner, "style", Some("height: 1900px; flex-shrink: 0"));
            doc.commit(390., 844.);
            assert_eq!(ends(&doc), (2100., 2100.), "what runs out of a box");
            doc.set_attr(inner, "style", Some("height: 30px"));
            doc.set_attr(boxes[19], "style", Some("height: 40px"));
            doc.commit(390., 844.);
            assert_eq!(ends(&doc), (1940., 1940.), "the last box is smaller");
            doc.remove_node(doc.root, boxes[19]);
            doc.commit(390., 844.);
            assert_eq!(ends(&doc), (1910., 1910.), "a child less");
            doc.set_class_list(boxes[18], "b out");
            doc.commit(390., 844.);
            assert_eq!(ends(&doc), (2800., 2800.), "a transform");
            let runs = doc.layout_runs;
            doc.input.set_hover(boxes[18]);
            doc.commit(390., 844.);
            for now in [0., 50., 100.] {
                doc.tick_motion_and_flush(now);
            }
            assert_eq!((ends(&doc), doc.layout_runs), ((2900., 2900.), runs), "an animation");
            // One that moves while another box gets smaller.
            doc.input.set_hover(null_mut());
            doc.set_attr(boxes[0], "style", Some("height: 60px"));
            doc.commit(390., 844.);
            assert_eq!(ends(&doc), (2760., 2760.), "both");
        }
    }

    /// 100 that end in one frame look at each box of the page once together. Those that cannot change its end look at none.
    #[test]
    fn animations_that_end_together_walk_over_the_page_once() {
        unsafe {
            for (class, walks) in [("out", 1), ("in", 0), ("lit", 0)] {
                let (mut doc, boxes) = page(&[class; 100]);
                // What lies lowest decides, and no box inside the page moves it.
                if class == "in" {
                    doc.set_class_list(boxes[99], "b");
                    doc.commit(390., 844.);
                }
                for &node in &boxes {
                    doc.set_attr(node, "data-on", Some(""));
                }
                doc.load_stylesheet(&RULES.replace(":hover", "[data-on]"));
                doc.commit(390., 844.);
                let (asked, heights, runs) = (doc.boxes_asked.get(), doc.host.page_heights.len(), doc.layout_runs);
                for now in [0., 20., 50., 99.] {
                    doc.tick_motion_and_flush(now);
                    assert_eq!((doc.boxes_asked.get(), doc.host.page_heights.len()), (asked, heights), "{class}, in the middle");
                }
                doc.tick_motion_and_flush(100.);
                assert!(doc.motion.active_nodes().is_empty());
                assert_eq!(doc.boxes_asked.get() - asked, walks * 100, "{class}");
                assert_eq!(doc.host.page_heights.len() - heights, walks, "{class}");
                assert_eq!(doc.layout_runs, runs);
            }
        }
    }
}
