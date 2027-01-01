//! How wide the items of a grid are around a container (CSS Grid 1 §11).
//!
//! An item is as wide as its column and not as the grid. A column is not narrower than the longest word in it, so it has a
//! width also in a grid without one. The layout finds the columns, from widths that leave out what is in a container.
use super::container_room::Rooms;
use super::offsets::is_out_of_flow;
use super::query_container::is_container;
use super::*;
use taffy::AvailableSpace;

impl DocCore {
    /// The content box of the item `n` of the grid `around`. `None` when `around` is none, or only its layout can tell.
    pub(super) unsafe fn width_in_grid(&mut self, n: &Node, around: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
        if around.computed.display != DISPLAY_GRID {
            return None;
        }
        if self.layout.fills_its_column(around.layout_id, n.layout_id) && self.layout_has_the_columns(around, rooms) {
            return None;
        }
        if rooms.grids.insert(around) {
            let room = self.room_in(around, rooms);
            if let Some((_, items)) = self.grid_widths(around, AvailableSpace::Definite(room), rooms) {
                rooms.items.extend(items);
            }
        }
        rooms.items.get(&(n as *const Node)).copied()
    }

    /// Whether the layout gave the columns of the grid `n` the widths that they have without what is in the containers.
    unsafe fn layout_has_the_columns(&mut self, n: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> bool {
        if let Some(&has) = rooms.laid_out_grids.get(&(n as *const Node)) {
            return has;
        }
        let has = (self.room_in(n, rooms) - self.laid_out(n).0).abs() <= 0.01
            && self.layout.has_columns_without_content(n.layout_id, items_of(n).into_iter().map(|item| item.layout_id));
        rooms.laid_out_grids.insert(n, has);
        has
    }

    /// The width of a grid that is as wide as its content, with a break wherever one can be when it is `narrow`.
    pub(super) unsafe fn grid_width(&mut self, n: &Node, narrow: bool, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
        let room = if narrow { AvailableSpace::MinContent } else { AvailableSpace::MaxContent };
        self.grid_widths(n, room, rooms).map(|(width, _)| width)
    }

    unsafe fn grid_widths(&mut self, n: &Node, room: AvailableSpace, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<(f32, Vec<(*const Node, f32)>)> {
        let items = items_of(n);
        let mut contents = Vec::with_capacity(items.len());
        for item in &items {
            let empty = is_container(item) || matches!(item.computed.width, Dim::Point(_));
            let (narrow, whole) = if empty {
                (0., 0.)
            } else {
                (self.content_width(item, true, rooms)?, self.content_width(item, false, rooms)?)
            };
            contents.push((item.layout_id, narrow, whole));
        }
        let (width, widths) = self.layout.grid_widths(n.layout_id, &contents, room, rooms.known)?;
        Some((width, items.into_iter().map(|item| item as *const Node).zip(widths).collect()))
    }
}

/// The boxes that a flex or grid container places. A blank text is none, nor is what paints the sides of the page.
pub(super) unsafe fn items_of(n: &Node) -> Vec<&Node> {
    let mut items = Vec::new();
    for &child in &n.children[crate::doc::page_boxes(n)..] {
        let c = &*child;
        match c.computed.display {
            DISPLAY_NONE => {}
            _ if is_out_of_flow(c) => {}
            DISPLAY_CONTENTS => items.extend(items_of(c)),
            _ if is_text_run(c) && c.text.as_deref().is_none_or(|text| text.trim().is_empty()) => {}
            _ => items.push(c),
        }
    }
    items
}

#[cfg(test)]
mod tests {
    use super::super::container_room::Rooms;
    use super::*;
    use crate::layout::KnownGrids;
    use crate::{doc::Doc, tags::Tag};
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;

    /// For every kind of columns and of items: where the layout says the widths of the columns, they are those of a grid
    /// that is laid out without what is in the containers.
    #[test]
    fn columns_that_no_content_changes_are_taken_from_the_layout() {
        let columns = [
            ("60px 100px", true),
            ("repeat(3, minmax(0, 1fr))", true),
            ("25% minmax(20px, 2fr) 30px", true),
            ("minmax(10px, 50px) minmax(0, 1fr)", true),
            ("1fr 1fr", false),
            ("auto 60px", false),
            ("min-content 1fr", false),
            ("fit-content(50px) 60px", false),
            ("repeat(auto-fill, 60px)", false),
            ("none", false),
        ];
        let items = [
            ("", true, true),
            ("padding: 4px; margin-left: 7px; border: 2px solid", true, true),
            ("min-width: 90px", true, true),
            ("max-width: 20px", true, true),
            ("grid-column: span 2", true, true),
            ("grid-column: span 5", false, true),
            ("grid-column: 4", false, true),
            ("width: 30px", true, false),
            ("justify-self: start", true, false),
            ("margin-left: auto", true, false),
            ("aspect-ratio: 2", true, false),
        ];
        let grids = [("", true), ("column-gap: 9px; padding: 3px; width: 211px", true), ("justify-items: center", false), ("grid-auto-flow: column", false)];
        let mut taken = 0;
        for (template, sized) in columns {
            for (item, in_place, fills) in items {
                for (style, usual) in grids {
                    unsafe {
                        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                        doc.set_stylesheet("page", &format!(".grid {{ display: grid; grid-template-columns: {template}; {style} }} .c {{ container-type: inline-size }} .i {{ {item} }} @container (min-width: 1px) {{ .p {{ color: red }} }}"));
                        let [grid, text, container, part] = [Tag::View, Tag::Text, Tag::View, Tag::Text].map(|tag| doc.create_node(tag));
                        let root = doc.root;
                        for (node, class, parent) in [(grid, "grid", root), (text, "", grid), (container, "c i", grid), (part, "p", container)] {
                            doc.set_class_list(node, class);
                            doc.insert_node(parent, node, null_mut());
                        }
                        doc.set_text(text, "beside");
                        doc.set_text(part, "some words in it");
                        doc.commit(320., 480.);
                        let Doc::<MockHostConfig> { core, host, .. } = &mut *doc;
                        let mut known = KnownGrids::new();
                        let mut rooms = Rooms::new(host, &mut known);
                        let case = format!("columns {template}, item {item:?}, grid {style:?}");
                        let by_layout = core.layout_has_the_columns(&*grid, &mut rooms) && core.layout.fills_its_column((*grid).layout_id, (*container).layout_id);
                        let column_flow = style.contains("auto-flow");
                        assert_eq!(by_layout, sized && in_place && fills && usual, "{case}");
                        assert!(!(by_layout && column_flow));
                        if by_layout {
                            let room = core.room_in(&*grid, &mut rooms);
                            let (_, widths) = core.grid_widths(&*grid, AvailableSpace::Definite(room), &mut rooms).unwrap();
                            let fresh = widths.iter().find(|(n, _)| std::ptr::eq(*n, container)).unwrap().1;
                            let laid_out = core.laid_out(&*container).0;
                            assert!((fresh - laid_out).abs() <= 0.01, "{case}: {laid_out} by the layout, {fresh} without the contents");
                            taken += 1;
                        }
                    }
                }
            }
        }
        assert_eq!(taken, 4 * 5 * 2);
    }
}
