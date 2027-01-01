//! Keeps the boxes in the window that the page does not move ([`crate::layout::PageHolds`]), as a sticky box that sticks
//! from the start. A host moves it with the scroll offset, and nothing crosses to it while the page scrolls.
use super::*;
use crate::layout::PlacedFrom;
use crate::sticky::StickyConstraint;

/// Further than any page goes.
const FAR: f32 = 1e9;

/// `constraint` with a hold of the box `flow` in the axes `held`. `start_x`: where the content of a page that begins at its
/// right end begins, and the width of the window. `at`: how far `constraint` moves the box at the start of the page, which it keeps.
/// One that `bottom` has moved up keeps its own rule: that holds it too, until it is back at its place.
fn hold(
    constraint: Option<StickyConstraint>,
    flow: Frame,
    held: (bool, bool),
    start_x: Option<(f32, f32)>,
    at: (f32, f32),
) -> Option<StickyConstraint> {
    let held = (held.0 && if start_x.is_some() { at.0 <= 0. } else { at.0 >= 0. }, held.1 && at.1 >= 0.);
    if held == (false, false) {
        return constraint;
    }
    let mut hold = constraint.unwrap_or_default();
    (hold.flow_x, hold.flow_y, hold.flow_w, hold.flow_h) = (flow.x, flow.y, flow.w, flow.h);
    if held.0 {
        (hold.limit_x, hold.limit_w) = (-FAR, 2. * FAR);
        hold.edge_mask &= !(2 | 8);
        if let Some((start, window)) = start_x {
            hold.edge_mask |= 2;
            hold.inset_right = start + window - flow.w - flow.x - at.0;
        } else {
            hold.edge_mask |= 8;
            hold.inset_left = flow.x + at.0;
        }
    }
    if held.1 {
        (hold.limit_y, hold.limit_h) = (-FAR, 2. * FAR);
        hold.edge_mask = hold.edge_mask & !(1 | 4) | 1;
        hold.inset_top = flow.y + at.1;
    }
    Some(hold)
}

impl DocCore {
    /// In which axes `node` stays in the window while the page scrolls. A box that the window itself places does in both
    /// without this.
    pub(super) unsafe fn held_on_page(&self, node: *const Node) -> (bool, bool) {
        let Some(holds) = self.page_holds else { return (false, false) };
        if (*node).is_root || self.overlays.is_open(node.cast_mut()) {
            return (false, false);
        }
        if let Some(i) = (*node).page_box() {
            return holds.page_box(i);
        }
        let position = (*node).computed.position;
        let from = match position {
            POSITION_ABSOLUTE => PlacedFrom::Absolute,
            POSITION_FIXED if !has_fixed_cb_ancestor(node) => return (false, false),
            POSITION_FIXED => PlacedFrom::Fixed,
            _ => PlacedFrom::Flow,
        };
        let block = if from == PlacedFrom::Flow { (*node).parent } else { containing_block_of(node, position) };
        if block.is_null() || !(*block).is_root { (false, false) } else { holds.placed(from) }
    }

    /// What the host gets for `node`, with `own` from its own style and its box in the content that scrolls.
    pub(super) unsafe fn hold_on_page(&self, node: *const Node, own: Option<StickyConstraint>, flow: Frame) -> Option<StickyConstraint> {
        let held = self.held_on_page(node);
        if held == (false, false) {
            return own;
        }
        let start = self.start_x();
        let at = own.map_or((0., 0.), |own| own.offset_for_scroll(start.unwrap_or(0.), 0., self.viewport_w, self.viewport_h));
        hold(own, flow, held, start.map(|start| (start, self.viewport_w)), at)
    }

    /// Where the content of a page that reads from right to left begins.
    unsafe fn start_x(&self) -> Option<f32> {
        self.reads_from_right().then(|| self.layout.grid().exact(self.page_start()) as f32)
    }

    /// How far a sticky box lies from its place, without the scrolling that a hold of the page undoes.
    pub(super) unsafe fn sticky_way(&self, node: *const Node) -> (f32, f32) {
        let ((mut x, mut y), held) = (crate::events::sticky_offset_for_node(node), self.held_on_page(node));
        if held == (false, false) {
            return (x, y);
        }
        let (root, is_sticky) = (&*self.root, (*node).computed.position == POSITION_STICKY);
        if held.0 {
            x = if is_sticky { x - root.scroll_x + self.start_x().unwrap_or(0.) } else { 0. };
        }
        if held.1 {
            y = if is_sticky { y - root.scroll_y } else { 0. };
        }
        (x, y)
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Call when the boxes and transforms of a commit are final. `html` or `body` can have come to scroll in it, or stopped.
    pub(super) unsafe fn settle_page_holds(&mut self, stats: &mut CommitStats) {
        let holds = self.page_holds_now();
        if std::mem::replace(&mut self.page_holds, holds) != holds {
            self.apply_page_again(stats);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOX: Frame = Frame { x: 30., y: 40., w: 50., h: 60. };

    /// How far a box moves in the content at each offset of the page, and so stays in the window.
    fn ways(held: (bool, bool), start_x: Option<(f32, f32)>, own: Option<StickyConstraint>) -> [(f32, f32); 3] {
        let at = own.map_or((0., 0.), |own| own.offset_for_scroll(0., 0., 280., 160.));
        let hold = hold(own, BOX, held, start_x, at).unwrap_or_default();
        [(0., 0.), (25., 70.), (100., 900.)].map(|(x, y)| hold.offset_for_scroll(x, y, 280., 160.))
    }

    #[test]
    fn a_held_box_goes_with_the_offset_in_its_axes_only() {
        assert_eq!(ways((true, true), None, None), [(0., 0.), (25., 70.), (100., 900.)]);
        assert_eq!(ways((true, false), None, None), [(0., 0.), (25., 0.), (100., 0.)]);
        assert_eq!(ways((false, true), None, None), [(0., 0.), (0., 70.), (0., 900.)]);
        assert_eq!(hold(None, BOX, (false, false), None, (0., 0.)), None);
    }

    #[test]
    fn a_page_from_right_to_left_holds_from_its_right_end() {
        assert_eq!(ways((true, false), Some((100., 280.)), None), [(-100., 0.), (-75., 0.), (0., 0.)]);
    }

    /// A sticky box keeps its own edges in the other axis.
    #[test]
    fn a_hold_leaves_the_other_axis_to_the_style() {
        let own = StickyConstraint { edge_mask: 1 | 2, inset_top: 10., limit_h: 400., limit_w: 200., ..Default::default() };
        assert_eq!(ways((true, false), None, Some(own)), [(0., 0.), (25., 40.), (100., 300.)]);
    }

    /// A sticky box that is held stays where its own edges have put it.
    #[test]
    fn a_held_sticky_box_keeps_its_way_from_the_start() {
        let sticky = |edge_mask, inset| StickyConstraint {
            edge_mask, inset_top: inset, inset_bottom: inset, inset_left: inset, inset_right: inset,
            flow_x: BOX.x, flow_y: BOX.y, flow_w: BOX.w, flow_h: BOX.h, limit_x: -400., limit_y: -400., limit_w: 900., limit_h: 900.,
        };
        assert_eq!(ways((true, true), None, Some(sticky(1 | 8, 55.))), [(25., 15.), (50., 85.), (125., 915.)]);
        // `bottom` puts it 30 px higher, where it stays until the page has scrolled so far.
        assert_eq!(ways((false, true), None, Some(sticky(4, 90.)))[0], (0., -30.));
        assert_eq!(sticky(4, 90.).offset_for_scroll(0., 20., 280., 160.), (0., -10.));
    }
}
