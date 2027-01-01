//! The columns of a grid for contents that differ from those of its boxes.
use super::{DeviceGrid, Dimension, LayoutNodeId, Leaves, LengthPercentageAuto, Size, Style, TaffyLayout, TaffyTree, compute_tree};
use crate::node::Node;
use std::collections::HashMap;
use taffy::{AvailableSpace, Position, Rect};

/// The grids that the passes of one commit have laid out. Within a commit the pixel ratio and the environment of the layout
/// stay, so an answer depends on nothing but what a `Known` holds.
pub(crate) type KnownGrids = HashMap<LayoutNodeId, Known>;

/// A grid that was laid out, with all that its columns came from: its style and those of its items, which are in `tree`,
/// the contents of the items and the room.
pub(crate) struct Known {
    tree: TaffyTree<*mut Node>,
    root: LayoutNodeId,
    boxes: Vec<LayoutNodeId>,
    contents: Vec<(f32, f32)>,
    room: AvailableSpace,
}

impl TaffyLayout {
    /// Lays out a copy of `grid` in `room` whose items hold contents of these widths: each has a narrowest and a widest one.
    /// Gives the width of its content box and those of the items, in CSS pixels. The boxes of the page stay as they are.
    /// A grid that is in `known` with the same contents, styles and room is not laid out again.
    pub(crate) fn grid_widths(
        &self,
        grid: LayoutNodeId,
        items: &[(LayoutNodeId, f32, f32)],
        room: AvailableSpace,
        known: &mut KnownGrids,
    ) -> Option<(f32, Vec<f32>)> {
        let contents: Vec<_> = items.iter().map(|&(_, narrow, whole)| (self.grid.measured(narrow), self.grid.measured(whole))).collect();
        let (room, width) = match room {
            AvailableSpace::Definite(room) => {
                let room = self.grid.device(room);
                (AvailableSpace::Definite(room), Dimension::length(room))
            }
            room => (room, Dimension::auto()),
        };
        let any = Size { width: LengthPercentageAuto::auto(), height: LengthPercentageAuto::auto() };
        let style = Style {
            position: Position::Relative,
            size: Size { width, height: Dimension::auto() },
            min_size: any,
            max_size: any,
            margin: Rect::zero(),
            padding: Rect::zero(),
            border: Rect::zero(),
            ..self.tree.style(grid).ok()?.clone()
        };
        if let Some(known) = known.get(&grid) && self.is_known(known, &style, items, &contents, room) {
            let widths = known.widths(self.grid);
            debug_assert_eq!(widths, self.lay_out_grid(style, items, contents, room)?.widths(self.grid), "a grid that was laid out before");
            return widths;
        }
        let now = self.lay_out_grid(style, items, contents, room)?;
        let widths = now.widths(self.grid);
        known.insert(grid, now);
        widths
    }

    fn is_known(&self, known: &Known, style: &Style, items: &[(LayoutNodeId, f32, f32)], contents: &[(f32, f32)], room: AvailableSpace) -> bool {
        let same = |a: LayoutNodeId, b: LayoutNodeId| matches!((known.tree.style(a), self.tree.style(b)), (Ok(a), Ok(b)) if a == b);
        known.room == room
            && known.contents == contents
            && known.tree.style(known.root).is_ok_and(|before| before == style)
            && known.boxes.iter().zip(items).all(|(&a, &(b, ..))| same(a, b))
    }

    fn lay_out_grid(&self, style: Style, items: &[(LayoutNodeId, f32, f32)], contents: Vec<(f32, f32)>, room: AvailableSpace) -> Option<Known> {
        let mut tree = TaffyTree::with_capacity(items.len() + 1);
        tree.disable_rounding();
        let mut boxes = Vec::with_capacity(items.len());
        for (i, &(id, ..)) in items.iter().enumerate() {
            boxes.push(tree.new_leaf_with_context(self.tree.style(id).ok()?.clone(), std::ptr::without_provenance_mut(i)).ok()?);
        }
        let root = tree.new_with_children(style, &boxes).ok()?;
        compute_tree(&mut tree, &self.env, self.grid, root, Size { width: room, height: AvailableSpace::MaxContent }, Leaves::Widths(&contents));
        Some(Known { tree, root, boxes, contents, room })
    }
}

impl Known {
    fn widths(&self, grid: DeviceGrid) -> Option<(f32, Vec<f32>)> {
        let content = |id| {
            let l = self.tree.layout(id).ok()?;
            let sides = l.padding.left + l.padding.right + l.border.left + l.border.right;
            Some(grid.css((l.size.width - sides).max(0.)))
        };
        Some((content(self.root)?, self.boxes.iter().map(|&id| content(id)).collect::<Option<_>>()?))
    }
}

/// The size of a box that holds this content. Nobody asks for its height.
pub(super) fn leaf_size(content: Option<&(f32, f32)>, known: Size<Option<f32>>, room: Size<AvailableSpace>) -> Size<f32> {
    let (narrow, whole) = content.copied().unwrap_or_default();
    let width = match room.width {
        AvailableSpace::MinContent => narrow,
        AvailableSpace::MaxContent => whole,
        AvailableSpace::Definite(room) => whole.min(room.max(narrow)),
    };
    Size { width: known.width.unwrap_or(width), height: known.height.unwrap_or(0.) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use taffy::{Display, LengthPercentage};

    #[test]
    fn a_grid_is_laid_out_again_when_anything_that_its_columns_come_from_is_another() {
        let mut layout = TaffyLayout::new();
        let grid = layout.tree.new_leaf(Style { display: Display::Grid, ..Default::default() }).unwrap();
        let [a, b] = [(); 2].map(|()| layout.tree.new_leaf(Style::default()).unwrap());
        let (mut items, mut room) = (vec![(a, 20., 80.), (b, 0., 0.)], AvailableSpace::Definite(200.));
        let mut known = KnownGrids::new();
        // Whether a grid of this kind is known already, and its widths. They are those of a grid that nobody knows.
        let mut ask = |layout: &TaffyLayout, items: &[_], room| {
            let was = known.remove(&grid);
            let fresh = layout.grid_widths(grid, items, room, &mut known).unwrap();
            let style = known[&grid].tree.style(known[&grid].root).unwrap().clone();
            let contents = known[&grid].contents.clone();
            let same = was.as_ref().is_some_and(|was| layout.is_known(was, &style, items, &contents, room));
            if let Some(was) = was {
                known.insert(grid, was);
            }
            assert_eq!(layout.grid_widths(grid, items, room, &mut known).unwrap(), fresh);
            (same, fresh)
        };
        let gap = LengthPercentage::length(10.);
        let first = ask(&layout, &items, room);
        assert_eq!(first, (false, (200., vec![200., 200.])));
        assert_eq!(ask(&layout, &items, room), (true, first.1.clone()), "nothing changed");
        room = AvailableSpace::Definite(150.);
        assert_eq!(ask(&layout, &items, room), (false, (150., vec![150., 150.])), "the room");
        room = AvailableSpace::MaxContent;
        assert_eq!(ask(&layout, &items, room), (false, (80., vec![80., 80.])), "a room without an end");
        items[0].2 = 90.;
        assert_eq!(ask(&layout, &items, room), (false, (90., vec![90., 90.])), "the widest content");
        room = AvailableSpace::MinContent;
        assert_eq!(ask(&layout, &items, room), (false, (20., vec![20., 20.])), "a narrow room");
        items[0].1 = 30.;
        assert_eq!(ask(&layout, &items, room), (false, (30., vec![30., 30.])), "the narrowest content");
        layout.tree.set_style(b, Style { padding: Rect::length(20.), ..Default::default() }).unwrap();
        assert_eq!(ask(&layout, &items, room), (false, (40., vec![40., 0.])), "the style of an item");
        layout.tree.set_style(grid, Style { display: Display::Flex, gap: Size { width: gap, height: gap }, ..Default::default() }).unwrap();
        assert_eq!(ask(&layout, &items, room), (false, (80., vec![30., 0.])), "the style of the grid");
        items.pop();
        assert_eq!(ask(&layout, &items, room), (false, (30., vec![30.])), "an item that went");
        assert!(ask(&layout, &items, room).0);
        // A grid that is laid out again is put in the place of the one before.
        let kept = known[&grid].boxes.as_ptr();
        layout.grid_widths(grid, &items, room, &mut known).unwrap();
        assert_eq!(known[&grid].boxes.as_ptr(), kept, "a known grid is not laid out again");
    }
}
