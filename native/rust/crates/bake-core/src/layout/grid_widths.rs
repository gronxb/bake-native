//! The columns of a grid for contents that differ from those of its boxes.
use super::{Dimension, LayoutNodeId, Leaves, LengthPercentageAuto, Size, Style, TaffyLayout, TaffyTree, compute_tree};
use taffy::{AvailableSpace, Position, Rect};

impl TaffyLayout {
    /// Lays out a copy of `grid` in `room` whose items hold contents of these widths: each has a narrowest and a widest one.
    /// Gives the width of its content box and those of the items, in CSS pixels. The boxes of the page stay as they are.
    pub(crate) fn grid_widths(&self, grid: LayoutNodeId, items: &[(LayoutNodeId, f32, f32)], room: AvailableSpace) -> Option<(f32, Vec<f32>)> {
        let mut tree = TaffyTree::new();
        tree.disable_rounding();
        let mut boxes = Vec::with_capacity(items.len());
        let mut contents = Vec::with_capacity(items.len());
        for (i, &(id, narrow, whole)) in items.iter().enumerate() {
            contents.push((self.grid.measured(narrow), self.grid.measured(whole)));
            boxes.push(tree.new_leaf_with_context(self.tree.style(id).ok()?.clone(), std::ptr::without_provenance_mut(i)).ok()?);
        }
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
        let root = tree.new_with_children(style, &boxes).ok()?;
        compute_tree(&mut tree, &self.env, self.grid, root, Size { width: room, height: AvailableSpace::MaxContent }, Leaves::Widths(&contents));
        let content = |id| {
            let l = tree.layout(id).ok()?;
            let sides = l.padding.left + l.padding.right + l.border.left + l.border.right;
            Some(self.grid.css((l.size.width - sides).max(0.)))
        };
        Some((content(root)?, boxes.into_iter().map(content).collect::<Option<_>>()?))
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
