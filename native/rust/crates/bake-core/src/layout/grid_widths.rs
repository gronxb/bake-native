//! The widths in a grid or a row for contents that differ from those of its boxes.
use super::fixed_box::slot;
use super::{Dimension, LayoutNodeId, Leaves, LengthPercentageAuto, Size, Style, TaffyLayout, TaffyTree, compute_tree};
use crate::node::Node;
use bake_services::fast_hash::FastMap;
use taffy::{AlignItems, AvailableSpace, Display, FlexDirection, GridAutoFlow, GridPlacement, GridTemplateComponent, Position, Rect, RepetitionCount};

/// The grids and rows that were laid out without what is in the containers. Each stays until something changes that
/// counts for its widths: what is in a container does not.
pub(super) struct KnownWidths {
    known: FastMap<LayoutNodeId, Known>,
    /// By slot: whether the widths in this box are `KNOWN`, and whether it is a container whose content was `LEFT_OUT`.
    marks: Vec<u8>,
    /// The tree that each is laid out in, and its boxes: first the grid or row, then the items. They stay for the next one.
    tree: TaffyTree<*mut Node>,
    boxes: Vec<LayoutNodeId>,
    /// How often nothing was known.
    #[cfg(test)]
    found: usize,
}

const KNOWN: u8 = 1;
const LEFT_OUT: u8 = 2;

/// A longer row gives the memory of its boxes back when the next one comes.
const KEPT_BOXES: usize = 64;

struct Known {
    room: AvailableSpace,
    widths: (f32, Vec<f32>),
    /// How many widths of texts they come from.
    texts: usize,
}

impl Default for KnownWidths {
    fn default() -> Self {
        let mut tree = TaffyTree::with_capacity(0);
        tree.disable_rounding();
        Self {
            known: FastMap::default(),
            marks: Vec::new(),
            tree,
            boxes: Vec::new(),
            #[cfg(test)]
            found: 0,
        }
    }
}

impl KnownWidths {
    fn mark(&mut self, id: LayoutNodeId, mark: u8) {
        let slot = slot(id);
        if self.marks.len() <= slot {
            self.marks.resize(slot + 1, 0);
        }
        self.marks[slot] |= mark;
    }

    fn marks(&self, id: LayoutNodeId) -> u8 {
        self.marks.get(slot(id)).copied().unwrap_or(0)
    }

    fn take(&mut self, id: LayoutNodeId, mark: u8) {
        if let Some(marks) = self.marks.get_mut(slot(id)) {
            *marks &= !mark;
        }
    }

    /// The box went, and another one can get its slot.
    pub(super) fn remove(&mut self, id: LayoutNodeId) {
        if self.marks(id) & KNOWN != 0 {
            self.known.remove(&id);
        }
        self.take(id, KNOWN | LEFT_OUT);
    }
}

impl TaffyLayout {
    /// The widths that `lay_out_items` found for `id` in this `room`, and the number of texts they come from.
    pub(crate) fn known_widths(&self, id: LayoutNodeId, room: AvailableSpace) -> Option<(&(f32, Vec<f32>), usize)> {
        self.widths.known.get(&self.child_box(id)).filter(|known| known.room == room).map(|known| (&known.widths, known.texts))
    }

    pub(crate) fn knows_widths_of(&self, id: LayoutNodeId) -> bool {
        self.widths.known.contains_key(&self.child_box(id))
    }

    pub(super) fn knows_widths(&self) -> bool {
        !self.widths.known.is_empty()
    }

    /// Whether what is in the box `id` counts for widths that are known.
    pub(crate) fn counts_for_widths(&self, id: LayoutNodeId) -> bool {
        let mut at = Some(id);
        while let Some(id) = at.filter(|_| !self.widths.known.is_empty()) {
            let marks = self.widths.marks(id);
            if marks != 0 {
                return marks & KNOWN != 0;
            }
            at = self.tree.parent(id);
        }
        false
    }

    /// Something changed in the box `id`, or its `own` style did. Gives whether it is in another box.
    pub(crate) fn forget_widths_around(&mut self, id: LayoutNodeId, mut own: bool) -> bool {
        let inside = self.tree.parent(id).is_some();
        let mut at = Some(id);
        while let Some(id) = at.filter(|_| !self.widths.known.is_empty()) {
            let marks = self.widths.marks(id);
            if marks & KNOWN != 0 {
                self.widths.known.remove(&id);
                self.widths.take(id, KNOWN);
            }
            if marks & LEFT_OUT != 0 {
                if !own {
                    break;
                }
                self.widths.take(id, LEFT_OUT);
            }
            own = false;
            at = self.tree.parent(id);
        }
        inside
    }

    /// The box is no longer on the page.
    pub(crate) fn forget_widths_of(&mut self, id: LayoutNodeId) {
        self.widths.remove(id);
    }

    /// What is in the container `id` was not counted.
    pub(crate) fn leave_out(&mut self, id: LayoutNodeId) {
        self.widths.mark(id, LEFT_OUT);
    }

    #[cfg(test)]
    pub(crate) fn widths_found(&mut self) -> &mut usize {
        &mut self.widths.found
    }

    /// The fonts, the pixel ratio or what else the contents are measured with are others.
    pub(crate) fn forget_widths(&mut self) {
        self.widths.known.clear();
        self.widths.marks.clear();
    }

    /// Lays out a copy of the grid or row `id` in `room` whose items hold contents of these widths: each has a narrowest and
    /// a widest one. A `row` has its items beside each other, also when the layout of the page has them below each other.
    /// Gives the width of its content box and those of the items, in CSS pixels. The boxes of the page stay as they are.
    pub(crate) fn lay_out_items(&mut self, id: LayoutNodeId, items: &[(LayoutNodeId, f32, f32)], room: AvailableSpace, row: bool) -> Option<(f32, Vec<f32>)> {
        let contents: Vec<_> = items.iter().map(|&(_, narrow, whole)| (self.grid.measured(narrow), self.grid.measured(whole))).collect();
        let (space, width) = match room {
            AvailableSpace::Definite(room) => {
                let room = self.grid.device(room);
                (AvailableSpace::Definite(room), Dimension::length(room))
            }
            room => (room, Dimension::auto()),
        };
        let any = Size { width: LengthPercentageAuto::auto(), height: LengthPercentageAuto::auto() };
        let like = self.tree.style(self.child_box(id)).ok()?;
        let style = Style {
            position: Position::Relative,
            flex_direction: if row { FlexDirection::Row } else { like.flex_direction },
            size: Size { width, height: Dimension::auto() },
            min_size: any,
            max_size: any,
            margin: Rect::zero(),
            padding: Rect::zero(),
            border: Rect::zero(),
            ..like.clone()
        };
        let KnownWidths { tree, boxes, .. } = &mut self.widths;
        if boxes.len() > KEPT_BOXES {
            tree.clear();
            boxes.clear();
        }
        // The context of an item is its place in `contents`. The box of the grid or row is no leaf.
        while boxes.len() <= items.len() {
            boxes.push(tree.new_leaf_with_context(Style::default(), std::ptr::without_provenance_mut(boxes.len().wrapping_sub(1))).ok()?);
        }
        let (root, boxes) = (boxes[0], &boxes[1..=items.len()]);
        for (&copy, &(id, ..)) in boxes.iter().zip(items) {
            tree.set_style(copy, self.tree.style(id).ok()?.clone()).ok()?;
        }
        tree.set_style(root, style).ok()?;
        tree.set_children(root, boxes).ok()?;
        compute_tree(tree, &self.env, self.grid, root, Size { width: space, height: AvailableSpace::MaxContent }, Leaves::Widths(&contents));
        let content = |id| {
            let l = tree.layout(id).ok()?;
            let sides = l.padding.left + l.padding.right + l.border.left + l.border.right;
            Some(self.grid.css((l.size.width - sides).max(0.)))
        };
        let widths = (content(root)?, boxes.iter().map(|&id| content(id)).collect::<Option<Vec<_>>>()?);
        Some(widths)
    }

    /// The widths of `id` in this `room` stay known. They come from so many `texts`.
    pub(crate) fn keep_widths(&mut self, id: LayoutNodeId, room: AvailableSpace, widths: (f32, Vec<f32>), texts: usize) {
        let id = self.child_box(id);
        self.widths.mark(id, KNOWN);
        self.widths.known.insert(id, Known { room, widths, texts });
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

    /// Whether no content counts for the width of the item `id` of a row: it has a width to start from, and a limit to shrink to.
    pub(crate) fn is_flexed_without_content(&self, id: LayoutNodeId) -> bool {
        self.tree.style(id).is_ok_and(|item| {
            (!item.flex_basis.is_auto() || !item.size.width.is_auto()) && (!item.min_size.width.is_auto() || item.overflow.x.is_scroll_container())
        })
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
    use crate::{layout::LayoutEngine, style::StyleComputed};

    #[test]
    fn widths_are_known_until_something_in_the_box_changes() {
        let mut layout = TaffyLayout::new();
        let [page, grid, a, b, inside] = [(); 5].map(|()| layout.create(std::ptr::null_mut()));
        layout.tree.set_style(grid, Style { display: Display::Grid, ..Default::default() }).unwrap();
        layout.set_children(page, &[grid]);
        layout.set_children(grid, &[a, b]);
        layout.set_children(b, &[inside]);
        let room = AvailableSpace::Definite(200.);
        let lay_out = |layout: &mut TaffyLayout| layout.compute(page, 320., 480., |_, _| (0., 0.));
        lay_out(&mut layout);
        let first = layout.lay_out_items(grid, &[(a, 20., 80.), (b, 0., 0.)], room, false).unwrap();
        layout.keep_widths(grid, room, first.clone(), 3);
        assert_eq!(first, (200., vec![200., 200.]));
        assert_eq!(layout.known_widths(grid, room), Some((&first, 3)));
        assert_eq!(layout.known_widths(grid, AvailableSpace::Definite(150.)), None, "another room");
        assert_eq!(layout.known_widths(grid, AvailableSpace::MaxContent), None, "a room without an end");
        assert_eq!(layout.known_widths(a, room), None, "another box");
        lay_out(&mut layout);
        layout.mark_dirty(page);
        lay_out(&mut layout);
        assert!(layout.knows_widths_of(grid), "nothing in the grid changed");
        let other = Style { padding: Rect::length(20.), ..Default::default() };
        let computed = StyleComputed::resolve(crate::tags::Tag::View, &Default::default(), Default::default(), 320., 480., 16.);
        let restyle = |layout: &mut TaffyLayout, id| layout.set_style(id, &computed, None, false, false, 320., 480.);
        layout.tree.set_style(inside, other).unwrap();
        // What is in `b` was left out, and `b` itself was not.
        let changes: [(&str, bool, &dyn Fn(&mut TaffyLayout)); 8] = [
            ("the style of the grid", true, &|layout| restyle(layout, grid)),
            ("the style of an item", true, &|layout| restyle(layout, a)),
            ("the text of an item", true, &|layout| layout.mark_dirty(a)),
            ("the style of a container", true, &|layout| restyle(layout, b)),
            ("the style of a box in a container", false, &|layout| restyle(layout, inside)),
            ("the text of a box in a container", false, &|layout| layout.mark_dirty(inside)),
            ("the boxes in a container", false, &|layout| layout.set_children(b, &[])),
            ("an item that went", true, &|layout| layout.set_children(grid, &[b])),
        ];
        for (name, counts, change) in changes {
            layout.keep_widths(grid, room, first.clone(), 3);
            layout.leave_out(b);
            assert!(layout.counts_for_widths(a) && !layout.counts_for_widths(inside) && !layout.counts_for_widths(page), "SETUP {name}");
            change(&mut layout);
            assert_eq!(layout.knows_widths_of(grid), !counts, "{name}");
            layout.set_children(b, &[inside]);
            layout.set_children(grid, &[a, b]);
        }
        // An item whose node is freed leaves the grid before the grid gets its new children.
        let freed = layout.create(std::ptr::null_mut());
        layout.set_children(grid, &[a, b, freed]);
        layout.keep_widths(grid, room, first.clone(), 3);
        layout.remove(freed);
        layout.set_children(grid, &[a, b]);
        assert!(!layout.knows_widths_of(grid), "an item that is freed");
        layout.keep_widths(grid, room, first.clone(), 3);
        layout.set_children(page, &[]);
        layout.remove(grid);
        assert!(layout.widths.known.is_empty(), "the grid went");
        let next = layout.create(std::ptr::null_mut());
        assert_eq!((slot(next), layout.widths.marks(next)), (slot(grid), 0), "the next box in the slot of the grid");
    }
}
