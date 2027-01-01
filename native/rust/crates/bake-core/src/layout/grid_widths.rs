//! The columns of a grid for contents that differ from those of its boxes.
use super::{Dimension, LayoutNodeId, Leaves, LengthPercentageAuto, Size, Style, TaffyLayout, TaffyTree, compute_tree};
use crate::node::Node;
use std::collections::HashMap;
use std::rc::Rc;
use taffy::{AlignItems, AvailableSpace, Display, GridAutoFlow, GridPlacement, GridTemplateComponent, Position, Rect, RepetitionCount};

/// The grids that the passes of one commit have laid out. Within a commit the pixel ratio and the environment of the layout
/// stay, so an answer depends on nothing but what a `Known` holds.
pub(crate) struct KnownGrids {
    grids: HashMap<LayoutNodeId, Known>,
    /// The styles of the grid that came last. Most grids of a list have the same, and then they share them.
    styles: Rc<[Style]>,
    /// The tree that each grid is laid out in, empty between two of them.
    tree: TaffyTree<*mut Node>,
}

/// All that the columns of a grid come from, and the columns.
struct Known {
    /// The style of the grid, and those of its items.
    styles: Rc<[Style]>,
    contents: Vec<(f32, f32)>,
    room: AvailableSpace,
    widths: (f32, Vec<f32>),
}

impl KnownGrids {
    pub(crate) fn new() -> Self {
        let mut tree = TaffyTree::with_capacity(0);
        tree.disable_rounding();
        Self { grids: HashMap::new(), styles: Rc::new([]), tree }
    }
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
            ..self.tree.style(self.child_box(grid)).ok()?.clone()
        };
        if let Some(before) = known.grids.get(&grid) && before.room == room && before.contents == contents && self.are_styles(&before.styles, &style, items) {
            let widths = before.widths.clone();
            debug_assert_eq!(Some(&widths), self.lay_out_grid(&mut known.tree, &before.styles, &contents, room).as_ref(), "a grid that was laid out before");
            return Some(widths);
        }
        if !self.are_styles(&known.styles, &style, items) {
            let items = items.iter().map(|&(id, ..)| self.tree.style(id).ok().cloned());
            known.styles = std::iter::once(Some(style)).chain(items).collect::<Option<_>>()?;
        }
        let styles = known.styles.clone();
        let widths = self.lay_out_grid(&mut known.tree, &styles, &contents, room)?;
        known.grids.insert(grid, Known { styles, contents, room, widths: widths.clone() });
        Some(widths)
    }

    /// Whether `styles` are those of a grid with this style and of its items.
    fn are_styles(&self, styles: &[Style], grid: &Style, items: &[(LayoutNodeId, f32, f32)]) -> bool {
        let Some((first, others)) = styles.split_first() else { return false };
        others.len() == items.len() && first == grid && others.iter().zip(items).all(|(style, &(id, ..))| self.tree.style(id).is_ok_and(|now| now == style))
    }

    fn lay_out_grid(&self, tree: &mut TaffyTree<*mut Node>, styles: &[Style], contents: &[(f32, f32)], room: AvailableSpace) -> Option<(f32, Vec<f32>)> {
        tree.clear();
        let (style, items) = styles.split_first()?;
        let boxes = items.iter().enumerate().map(|(i, item)| tree.new_leaf_with_context(item.clone(), std::ptr::without_provenance_mut(i)));
        let boxes = boxes.collect::<Result<Vec<_>, _>>().ok()?;
        let root = tree.new_with_children(style.clone(), &boxes).ok()?;
        compute_tree(tree, &self.env, self.grid, root, Size { width: room, height: AvailableSpace::MaxContent }, Leaves::Widths(contents));
        let content = |id| {
            let l = tree.layout(id).ok()?;
            let sides = l.padding.left + l.padding.right + l.border.left + l.border.right;
            Some(self.grid.css((l.size.width - sides).max(0.)))
        };
        Some((content(root)?, boxes.iter().map(|&id| content(id)).collect::<Option<_>>()?))
    }

    /// Whether no content counts for the width of a column of `grid`: each has a size or is `minmax(0, 1fr)`, and no item
    /// makes a column of its own.
    pub(crate) fn has_columns_without_content(&self, grid: LayoutNodeId, items: impl Iterator<Item = LayoutNodeId>) -> bool {
        let Ok(style) = self.tree.style(self.child_box(grid)) else { return false };
        let mut columns = 0;
        for column in &style.grid_template_columns {
            let (tracks, times) = match column {
                GridTemplateComponent::Single(track) => (std::slice::from_ref(track), 1),
                GridTemplateComponent::Repeat(repeat) => match repeat.count {
                    RepetitionCount::Count(times) => (&repeat.tracks[..], usize::from(times)),
                    RepetitionCount::AutoFill | RepetitionCount::AutoFit => return false,
                },
            };
            if tracks.iter().any(|track| track.min.is_intrinsic() || track.max.is_intrinsic()) {
                return false;
            }
            columns += tracks.len() * times;
        }
        let in_rows = matches!(style.grid_auto_flow, GridAutoFlow::Row | GridAutoFlow::RowDense);
        let fits = |place: &GridPlacement<String>| match place {
            GridPlacement::Auto => true,
            GridPlacement::Span(span) => usize::from(*span) <= columns,
            _ => false,
        };
        style.display == Display::Grid
            && in_rows
            && columns > 0
            && items.into_iter().all(|id| self.tree.style(id).is_ok_and(|item| fits(&item.grid_column.start) && fits(&item.grid_column.end)))
    }

    /// Whether the item `id` of `grid` is as wide as its column, whatever is in it.
    pub(crate) fn fills_its_column(&self, grid: LayoutNodeId, id: LayoutNodeId) -> bool {
        let (Ok(grid), Ok(item)) = (self.tree.style(self.child_box(grid)), self.tree.style(id)) else { return false };
        let stretches = |align: AlignItems| align == AlignItems::NORMAL || align == AlignItems::STRETCH;
        stretches(item.justify_self.unwrap_or(grid.justify_items))
            && item.size.width.is_auto()
            && item.aspect_ratio.is_none()
            && !item.margin.left.is_auto()
            && !item.margin.right.is_auto()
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
    use taffy::LengthPercentage;

    #[test]
    fn a_grid_is_laid_out_again_when_anything_that_its_columns_come_from_is_another() {
        let mut layout = TaffyLayout::new();
        let grid = layout.tree.new_leaf(Style { display: Display::Grid, ..Default::default() }).unwrap();
        let [a, b] = [(); 2].map(|()| layout.tree.new_leaf(Style::default()).unwrap());
        let (mut items, mut room) = (vec![(a, 20., 80.), (b, 0., 0.)], AvailableSpace::Definite(200.));
        let mut known = KnownGrids::new();
        // Whether the grid is known already, and its widths. They are those of a grid that nobody knows.
        let mut ask = |layout: &TaffyLayout, items: &[_], room| {
            let before = known.grids.get(&grid).map(|known| known.contents.as_ptr());
            let widths = layout.grid_widths(grid, items, room, &mut known).unwrap();
            assert_eq!(widths, layout.grid_widths(grid, items, room, &mut KnownGrids::new()).unwrap());
            (before == Some(known.grids[&grid].contents.as_ptr()), widths)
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
    }

    #[test]
    fn grids_with_the_same_styles_share_them() {
        let mut layout = TaffyLayout::new();
        let wide = Style { padding: Rect::length(20.), ..Default::default() };
        let mut known = KnownGrids::new();
        let mut of = |item: &Style| {
            let grid = layout.tree.new_leaf(Style { display: Display::Grid, ..Default::default() }).unwrap();
            let item = layout.tree.new_leaf(item.clone()).unwrap();
            layout.grid_widths(grid, &[(item, 20., 80.)], AvailableSpace::Definite(200.), &mut known).unwrap();
            known.grids[&grid].styles.clone()
        };
        let [one, two, three] = [&Style::default(), &Style::default(), &wide].map(&mut of);
        assert!(Rc::ptr_eq(&one, &two) && !Rc::ptr_eq(&two, &three));
    }
}
