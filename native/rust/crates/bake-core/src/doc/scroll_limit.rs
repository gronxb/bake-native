//! After a layout the offset of a scroll view and of the page lies between 0 and content minus box (CSSOM View §4.5).
//! Only a layout or a `clip` that changes this limit can move it, and only an offset that was inside before. One that was
//! outside belongs to the overscroll of the host, which ends it by itself as long as its scroll view is on the screen.
use super::*;
use crate::node::start_of;

/// A scroll view that a commit moved, until the host hears of it.
#[derive(Clone, Copy)]
pub(super) struct ScrollMove {
    node: *mut Node,
    /// Its host has to go to another offset.
    moves_host: bool,
    /// `scrollLeft` or `scrollTop` is another one. Content that starts at its right or lower end can move the host and
    /// leave these, or the other way round.
    app_reads_another: bool,
}

/// The offset after the limit of one axis went from `old` to `new`, see `Node::scroll_limit`. The way from the start of
/// the content stays. A host rounds its offset to device pixels, so up to `pixel` past the old end still counts as it.
fn limited(offset: f32, old: f32, new: f32, pixel: f32) -> f32 {
    // The other end is the start now, and a finger that held the content past an end does not hold it there.
    if new < 0. && old >= 0. || new > 0. && old < 0. {
        return start_of(new);
    }
    let was_inside = (0.0..=old.abs() + pixel).contains(&offset);
    if !was_inside && start_of(new) == start_of(old) {
        return offset;
    }
    // When the start moves, the host has to hear of it. No host goes past an end for that, so the overscroll is over.
    let way = offset - start_of(old);
    start_of(new) + way.max(new.min(0.)).min(new.max(0.))
}

impl<H: NativeHostConfig> Doc<H> {
    /// Call when the children of the scroll view have the boxes of the last layout. `layout_ran`: in this commit. `new_view`:
    /// its host view is one of this commit.
    pub(super) unsafe fn limit_scroll(&mut self, node: *mut Node, layout_ran: bool, new_view: bool) {
        #[cfg(test)]
        {
            self.limits_asked += 1;
        }
        let new = if (*node).is_root {
            // The hosts scroll the page over this extent.
            let PageExtent { width, height, .. } = self.page_extent();
            self.transform_run = next_run(self.transform_run);
            if height != self.page_height && !(*node).view.is_null() {
                self.page_height = height;
                self.host.set_page_height(H::view_from_raw((*node).view), height);
            }
            let sideways = (width - self.viewport_w).max(0.);
            (if self.starts_at_end(node).0 { -sideways } else { sideways }, (height - self.viewport_h).max(0.))
        } else {
            self.scroll_end(node, self.node_scroll_metrics(node).1)
        };
        self.starts_at_an_end.note((*node).is_root, new);
        let from = ((*node).scroll_x, (*node).scroll_y);
        let read = self.scroll_from_start(node, from);
        let old = std::mem::replace(&mut (*node).scroll_limit, new);
        self.tell_scroll_range(node, (!new_view).then_some(old));
        if new == old {
            return;
        }
        let start_moved = (start_of(new.0) != start_of(old.0), start_of(new.1) != start_of(old.1));
        // Without a layout each place inside the box stays, and `note_layout_box` counts a box that moved in the page.
        if layout_ran && (start_moved.0 || start_moved.1) {
            self.note_moved_start();
        }
        let pixel = 1.0 / self.dpr;
        let mut to = (limited(from.0, old.0, new.0, pixel), limited(from.1, old.1, new.1, pixel));
        if to != from {
            // A command names both axes, and each host makes another place of one that is past an end.
            to = (to.0.clamp(0., new.0.abs()), to.1.clamp(0., new.1.abs()));
            self.set_scroll_offset(node, to.0, to.1);
        }
        // The tolerance is for the subtraction of another start.
        let another = |to: f32, read: f32, start_moved| (to - read).abs() > if start_moved { 1e-3 } else { 0. };
        let reads = self.scroll_from_start(node, to);
        let app_reads_another = another(reads.0, read.0, start_moved.0) || another(reads.1, read.1, start_moved.1);
        self.note_scroll_move(node, to != from, app_reads_another);
    }

    /// Call when the scroll view of `node` leaves the screen or the host releases it: nothing ends its overscroll then.
    pub(super) unsafe fn end_overscroll(&mut self, node: *mut Node) {
        let n = &*node;
        let to = (n.scroll_x.clamp(0., n.scroll_limit.0.abs()), n.scroll_y.clamp(0., n.scroll_limit.1.abs()));
        if to == (n.scroll_x, n.scroll_y) || n.effective_view_kind() == VIEW_KIND_LIST {
            return;
        }
        if n.applied.view_kind == Some(VIEW_KIND_SCROLL) && !n.view.is_null() {
            self.move_scroll(node, to.0, to.1);
        } else {
            self.set_scroll_offset(node, to.0, to.1);
        }
    }

    /// Tells the host the range of a scroll view inside the page, unless it is as many device pixels as `known`.
    pub(super) unsafe fn tell_scroll_range(&mut self, node: *mut Node, known: Option<(f32, f32)>) {
        let range = (*node).scroll_limit;
        let pixels = |(x, y): (f32, f32)| ((x.abs() * self.dpr).round(), (y.abs() * self.dpr).round());
        // Before its first layout nobody knows the range.
        let changed = range.1.is_finite() && known.is_none_or(|known| pixels(known) != pixels(range));
        if changed && !(*node).is_root && !(*node).view.is_null() {
            self.host.set_scroll_range(H::view_from_raw((*node).view), range.0.abs(), range.1.abs());
        }
    }

    /// For a commit without a layout that visits `node`: whether it has another limit, and whether what is inside needs its
    /// place again. `clip` that came or went does this. The boxes of the last layout stay right, and the content may start
    /// at another end. `did_scroll`: the host view was a scroll view until now, where sticky boxes count from its corner.
    /// A gap: when `clip` goes from the x axis of a right-to-left box, the host is sent to the start again. The hosts of iOS and
    /// Android report this as a `scroll` event, and a browser sends none.
    pub(super) unsafe fn clip_moves(&self, node: *const Node, did_scroll: bool) -> (bool, bool) {
        let scrolls = (*node).effective_view_kind() == VIEW_KIND_SCROLL;
        if !scrolls {
            return (false, did_scroll);
        }
        let (old, new) = ((*node).scroll_limit, self.scroll_end(node, self.node_scroll_metrics(node).1));
        let start = |limit: (f32, f32)| (start_of(limit.0), start_of(limit.1));
        (new != old, !did_scroll || start(new) != start(old))
    }

    /// Call at the end of a commit, and before an animated scroll in it. The host gets each scroll view that moved since the
    /// last call once, at its offset of now, in the order in which they moved. An app hears of them in this order.
    pub(super) unsafe fn tell_scroll_moves(&mut self) {
        for i in 0..self.scroll_moves.len() {
            let ScrollMove { node, moves_host, app_reads_another } = self.scroll_moves[i];
            if (*node).view.is_null() {
                continue;
            }
            let view = H::view_from_raw((*node).view);
            if moves_host && app_reads_another {
                self.tell_scroll(node, false);
            } else if moves_host {
                self.host.restore_scroll(view, (*node).scroll_x, (*node).scroll_y);
            }
            // The host of a list limits its offset by the rows, and knows by itself whether it moved.
            if app_reads_another && (*node).effective_view_kind() != VIEW_KIND_LIST {
                self.host.scroll_offset_changed(view);
            }
        }
        self.scroll_moves.clear();
    }
}

impl DocCore {
    /// Moves a scroll view inside a commit, to another place for the app too. `tell_scroll_moves` tells the host.
    pub(super) unsafe fn move_scroll(&mut self, node: *mut Node, x: f32, y: f32) {
        self.set_scroll_offset(node, x, y);
        self.note_scroll_move(node, true, true);
    }

    fn note_scroll_move(&mut self, node: *mut Node, moves_host: bool, app_reads_another: bool) {
        match self.scroll_moves.iter().position(|known| known.node == node) {
            // The app hears of scrolls in their order. What moved only the host was none, so this one is the first.
            Some(i) if app_reads_another && !self.scroll_moves[i].app_reads_another => {
                let known = self.scroll_moves.remove(i);
                self.scroll_moves.push(ScrollMove { node, moves_host: known.moves_host || moves_host, app_reads_another });
            }
            Some(i) => self.scroll_moves[i].moves_host |= moves_host,
            None if moves_host || app_reads_another => {
                self.scroll_moves.push(ScrollMove { node, moves_host, app_reads_another });
            }
            None => {}
        }
    }

    /// Whether the host of `node` gets its offset from `tell_scroll_moves`.
    pub(super) fn will_move_host(&self, node: *mut Node) -> bool {
        self.scroll_moves.iter().any(|known| known.node == node && known.moves_host)
    }
}

#[cfg(test)]
mod tests {
    use super::{Doc, Tag, limited};
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;

    /// A commit without a layout asks for the limit of a scroll view again only when `clip` changed it.
    #[test]
    fn a_commit_that_changes_no_limit_asks_for_none() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.load_stylesheet(
                ".box { overflow: auto hidden; width: 100px; height: 100px } .box:active { background-color: red } .box:hover { overflow: auto clip }",
            );
            let scroll = doc.create_node(Tag::View);
            doc.set_class_list(scroll, "box");
            doc.insert_node(doc.root, scroll, null_mut());
            let content = doc.create_node(Tag::View);
            doc.set_attr(content, "style", Some("width: 300px; height: 300px; flex-shrink: 0"));
            doc.insert_node(scroll, content, null_mut());
            doc.commit(390., 844.);
            // A new class runs a layout, and a state does not.
            for (is_red, clips, asks) in [(true, false, 0), (true, true, 1), (false, true, 0), (false, false, 1)] {
                let (asked, runs) = (doc.limits_asked, doc.layout_runs);
                doc.input.set_active(if is_red { scroll } else { null_mut() });
                doc.input.set_hover(if clips { scroll } else { null_mut() });
                doc.commit(390., 844.);
                assert_eq!((doc.limits_asked - asked, doc.layout_runs - runs), (asks, 0), "red {is_red}, clips {clips}");
            }
        }
    }

    /// The page asks for its end again only when a transform starts or ends at that end or past it.
    #[test]
    fn a_transform_inside_the_page_asks_for_no_end() {
        unsafe {
            // The window is 390 x 844. `size`: of the content beside the box of 50 x 50.
            for (direction, size, to, asks) in [
                ("ltr", "width: 20px; height: 20px", "20px, 200px", 0),
                ("ltr", "width: 20px; height: 20px", "20px, 900px", 1),
                ("ltr", "width: 20px; height: 20px", "400px, 0", 1),
                ("ltr", "width: 20px; height: 2000px", "20px, 1500px", 0),
                ("ltr", "width: 800px; height: 20px", "600px, 0", 0),
                ("ltr", "width: 800px; height: 20px", "760px, 0", 1),
                ("rtl", "width: 20px; height: 20px", "-20px, 200px", 0),
                ("rtl", "width: 20px; height: 20px", "-400px, 0", 1),
                ("rtl", "width: 800px; height: 20px", "-600px, 0", 0),
            ] {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.load_stylesheet(&format!(
                    "html {{ direction: {direction} }} body {{ margin: 0 }} .box {{ width: 50px; height: 50px; flex-shrink: 0; transform: translateX(0) }}
                     .box:hover {{ transform: translate({to}) }}"
                ));
                let node = doc.create_node(Tag::View);
                doc.set_class_list(node, "box");
                let other = doc.create_node(Tag::View);
                doc.set_attr(other, "style", Some(&format!("{size}; flex-shrink: 0")));
                for child in [node, other] {
                    doc.insert_node(doc.root, child, null_mut());
                }
                doc.commit(390., 844.);
                let (asked, runs) = (doc.limits_asked, doc.layout_runs);
                for hovered in [node, null_mut()] {
                    doc.input.set_hover(hovered);
                    doc.commit(390., 844.);
                }
                assert_eq!((doc.limits_asked - asked, doc.layout_runs - runs), (2 * asks, 0), "{direction}, {size}, {to}");
            }
        }
    }

    /// An animation that starts and ends inside the page asks for no end, in no frame. Those that end in one frame past the
    /// end of the page ask once together.
    #[test]
    fn the_end_of_an_animation_asks_only_when_it_can_change_the_page() {
        unsafe {
            // `first`: where the boxes are without an animation. `to`: where it goes. `each`: every box ends in a frame of its own.
            // `way`: how far the page scrolls after it, as in Chromium.
            for (first, to, fill, each, asks, way) in [
                ("0", "200px", "forwards", false, 0, 0.),
                ("0", "200px", "forwards", true, 0, 0.),
                ("0", "200px", "none", true, 0, 0.),
                ("0", "1200px", "none", true, 0, 0.),
                ("0", "1200px", "forwards", false, 1, 556.),
                ("0", "1200px", "forwards", true, 4, 556.),
                // The commit that starts the animation asks with its first frame.
                ("1200px", "0", "forwards", false, 0, 0.),
            ] {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.load_stylesheet(&format!("body {{ margin: 0 }} @keyframes go {{ from {{ transform: translateY(10px) }} to {{ transform: translateY({to}) }} }}"));
                let boxes: Vec<_> = (0..4)
                    .map(|_| {
                        let node = doc.create_node(Tag::View);
                        doc.set_attr(node, "style", Some(&format!("width: 50px; height: 50px; transform: translateY({first})")));
                        doc.insert_node(doc.root, node, null_mut());
                        node
                    })
                    .collect();
                doc.commit(390., 844.);
                for (i, &node) in boxes.iter().enumerate() {
                    let time = if each { 100 * (i + 1) } else { 100 };
                    doc.set_attr(
                        node,
                        "style",
                        Some(&format!("width: 50px; height: 50px; transform: translateY({first}); animation: go {time}ms linear {fill}")),
                    );
                }
                doc.commit(390., 844.);
                doc.tick_motion_and_flush(0.);
                let (asked, runs) = (doc.limits_asked, doc.layout_runs);
                for now in 1..=10 {
                    doc.tick_motion_and_flush(f64::from(now) * 50.);
                }
                assert_eq!((doc.limits_asked - asked, doc.layout_runs - runs), (asks, 0), "{first} to {to}, {fill}, each {each}");
                assert_eq!((doc.page_extent().height - 844.).max(0.), way, "{first} to {to}, {fill}, each {each}");
            }
        }
    }

    /// Two boxes, one in the other, that move in the same commit: the page ends where the two are afterwards. `css`: of the outer
    /// one and of the inner one at rest, and with the pointer on the inner one or an animation.
    #[test]
    fn a_page_ends_where_two_moved_boxes_end_together() {
        unsafe {
            const KEYS: &str = "@keyframes up { from { transform: translateY(600px) } to { transform: translateY(0) } }";
            for (outer, inner, moved_outer, moved_inner, way) in [
                ("transform: translateY(600px)", "transform: translateY(600px)", "transform: translateY(0)", "transform: translateY(0)", 0.),
                ("transform: translateY(0)", "transform: translateY(600px)", "transform: translateY(700px)", "transform: translateY(0)", 0.),
                ("", "", "animation: up 100ms", "animation: up 100ms", 0.),
                ("", "", "animation: up 100ms", "animation: up 200ms steps(2)", 0.),
                ("", "", "animation: up 100ms forwards", "transform: translateY(600px); transition: transform 100ms", 0.),
                ("transform: translateY(0)", "transform: translateY(0)", "transform: translateY(600px)", "transform: translateY(600px)", 406.),
            ] {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.load_stylesheet(&format!(
                    "body {{ margin: 0 }} {KEYS} .o, .i {{ width: 50px; height: 50px }} .o {{ {outer} }} .i {{ {inner} }} .o:hover {{ {moved_outer} }} .i:hover {{ {moved_inner} }}"
                ));
                let (root, o, i) = (doc.root, doc.create_node(Tag::View), doc.create_node(Tag::View));
                doc.set_class_list(o, "o");
                doc.set_class_list(i, "i");
                doc.insert_node(root, o, null_mut());
                doc.insert_node(o, i, null_mut());
                doc.commit(390., 844.);
                doc.input.set_hover(i);
                doc.commit(390., 844.);
                for now in [0., 50., 100., 150., 200., 250.] {
                    doc.tick_motion_and_flush(now);
                }
                let scrolls = (*root).scroll_limit.1;
                assert_eq!(scrolls, way, "{moved_outer} | {moved_inner}");
            }
        }
    }

    #[test]
    fn only_an_offset_from_inside_moves_and_only_to_the_new_limit() {
        for old in [0., 150., 300.] {
            for new in [0., 100., 150., 400.] {
                for offset in [0., 50., 150., 300.] {
                    let expected = if offset <= old && offset > new { new } else { offset };
                    assert_eq!(limited(offset, old, new, 0.), expected, "{offset}: {old} to {new}");
                }
                for outside in [-300., -0.1, old + 1.1, old + 300.] {
                    assert_eq!(limited(outside, old, new, 1.), outside, "{outside}: {old} to {new}");
                }
            }
        }
    }

    /// Content that starts at its right end. An offset is counted from the left, so it moves with the start.
    #[test]
    fn the_way_from_the_right_end_stays() {
        for (what, offset, old, new, want) in [
            ("the first layout", 0., f32::INFINITY, -400., 400.),
            ("no overflow, then some", 0., 0., -400., 400.),
            ("growth at the start", 400., -400., -600., 600.),
            ("growth 50 from the start", 350., -400., -600., 550.),
            ("growth at the far end", 0., -400., -600., 200.),
            ("less, 50 from the start", 350., -400., -200., 150.),
            ("less than the way", 50., -400., -200., 0.),
            ("everything fits", 50., -400., 0., 0.),
            ("past the start, which moves", 430., -400., -600., 600.),
            ("past the far end", -30., -400., -600., 170.),
            ("past the far end, and everything fits", -30., -400., 0., 0.),
            ("past an end, and the start stays", 230., 200., 100., 230.),
            ("a turn to the right", 100., 400., -400., 400.),
            ("a turn of overscroll", -30., 400., -400., 400.),
            ("a turn of overscroll back", 430., -400., 400., 0.),
            ("overscroll without a range, then some", -30., 0., -400., 400.),
            ("a turn to the left", 100., -400., 400., 0.),
        ] {
            assert_eq!(limited(offset, old, new, 1.), want, "{what}");
        }
        // 133.4 is a pixel of the host, and 133.33 the start.
        assert_eq!(limited(133.4, -133.33, -200., 0.5), 200.);
    }

    #[test]
    fn the_end_of_a_host_that_rounds_to_pixels_is_no_overscroll() {
        let pixel = 1. / 2.625;
        assert_eq!(limited(394. / 2.625, 150., 50., pixel), 50.);
        assert_eq!(limited(394. / 2.625, 150., 200., pixel), 394. / 2.625);
    }
}
