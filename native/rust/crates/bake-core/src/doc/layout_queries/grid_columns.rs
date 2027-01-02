//! How wide the items of a grid or a row are around a container (CSS Grid 1 §11, CSS Flexbox 1 §9.7).
//!
//! An item is as wide as its column and not as the grid. A column is not narrower than the longest word in it, so it has a
//! width also in a grid without one. The items of a row grow and shrink together. The layout finds the widths, from contents
//! that leave out what is in a container.
use super::container_room::{Rooms, sized_by_the_layout};
use super::offsets::is_out_of_flow;
use super::query_container::{is_container, is_row, part_size};
use crate::doc::restyle::has_items;
use super::*;
use taffy::AvailableSpace;

impl DocCore {
    /// The content box of the item `n` of the grid or the row `around`. `None` when `around` is none, or when its layout has
    /// the width.
    pub(super) unsafe fn width_as_item(&mut self, n: &Node, around: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
        if is_row(around) && has_items(around.computed.display) {
            return if self.layout_has_the_row(around, rooms) { None } else { self.width_of_item(n, around, rooms) };
        }
        if around.computed.display != DISPLAY_GRID {
            return None;
        }
        if self.layout.fills_its_column(around.layout_id, n.layout_id) && self.layout_has_the_columns(around, rooms) {
            return None;
        }
        self.width_of_item(n, around, rooms)
    }

    unsafe fn width_of_item(&mut self, n: &Node, around: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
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

    /// Whether the layout gave the items of the row `n` the widths that they have without what is in the containers. A flex
    /// `<Text>` has its items below each other in the layout.
    unsafe fn layout_has_the_row(&mut self, n: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> bool {
        if let Some(&has) = rooms.laid_out_grids.get(&(n as *const Node)) {
            return has;
        }
        let holds_no_container = |item: &Node| is_text_run(item) || !is_container(item) && item.children.iter().all(|&child| is_text_run(&*child));
        let has = !n.kind.is_text_host()
            && (self.room_in(n, rooms) - self.laid_out(n).0).abs() <= 0.01
            && items_of(n).into_iter().all(|item| holds_no_container(item) || self.layout.is_flexed_without_content(item.layout_id));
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
        let by_item = |items: Vec<&Node>, (width, widths): (f32, Vec<f32>)| (width, items.into_iter().map(|item| item as *const Node).zip(widths).collect());
        if let Some((known, texts)) = self.layout.known_widths(n.layout_id, room) {
            let known = known.clone();
            let asked = self.text_widths.reuse(texts);
            debug_assert_eq!(Some(&known), self.widths_without_contents(n, &items, room, rooms).as_ref(), "widths that were known");
            self.text_widths.asked = asked;
            return Some(by_item(items, known));
        }
        #[cfg(test)]
        {
            *self.layout.widths_found() += 1;
        }
        let asked = self.text_widths.asked;
        let widths = self.widths_without_contents(n, &items, room, rooms)?;
        self.layout.keep_widths(n.layout_id, room, widths.clone(), self.text_widths.asked - asked);
        Some(by_item(items, widths))
    }

    unsafe fn widths_without_contents(&mut self, n: &Node, items: &[&Node], room: AvailableSpace, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<(f32, Vec<f32>)> {
        if items.iter().any(|item| sized_by_the_layout(item)) {
            return None;
        }
        let row = is_row(n);
        // The longest word of an item counts only where the item is narrower than its whole text. Most are not.
        let mut contents = Vec::with_capacity(items.len());
        let in_lines = row && n.computed.flex_wrap != 0;
        if let AvailableSpace::Definite(room_width) = room && !in_lines {
            let mut whole = Vec::with_capacity(items.len());
            for item in items {
                if is_container(item) {
                    self.layout.leave_out(item.layout_id);
                }
                let (content, least) = if is_container(item) || !row && matches!(item.computed.width, Dim::Point(_)) {
                    (0., 0.)
                } else if row && item.computed.width != Dim::Auto {
                    (0., part_size(&item.computed, room_width, Some(0.), None).0)
                } else {
                    let content = self.content_width(item, false, rooms)?;
                    (content, content)
                };
                contents.push((item.layout_id, 0., content));
                whole.push(least);
            }
            let widths = self.layout.lay_out_items(n.layout_id, &contents, room, row)?;
            // In a row a word also counts for nothing when its item is squeezed and not narrower than the word. A widest
            // width can stop an item at an earlier step, and the others then get another share.
            let squeezes = row && items.iter().all(|item| item.computed.max_width == Dim::Auto);
            let mut no_word_counts = true;
            for ((item, width), whole) in items.iter().zip(&widths.1).zip(&whole) {
                no_word_counts = width + 0.01 >= *whole || squeezes && width + 0.01 >= self.content_width(item, true, rooms)?;
                if !no_word_counts {
                    break;
                }
            }
            if no_word_counts {
                #[cfg(debug_assertions)]
                {
                    let now = self.text_widths.asked;
                    let all = self.widths_with_words(n, items, room, rooms)?;
                    self.text_widths.asked = now;
                    assert!(widths.1.iter().zip(&all.1).all(|(a, b)| (a - b).abs() <= 0.02), "no word is wider than its item: {widths:?}, {all:?}");
                }
                return Some(widths);
            }
        }
        self.widths_with_words(n, items, room, rooms)
    }

    unsafe fn widths_with_words(&mut self, n: &Node, items: &[&Node], room: AvailableSpace, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<(f32, Vec<f32>)> {
        let row = is_row(n);
        let mut contents = Vec::with_capacity(items.len());
        for item in items {
            if is_container(item) {
                self.layout.leave_out(item.layout_id);
            }
            let empty = is_container(item) || !row && matches!(item.computed.width, Dim::Point(_));
            let (narrow, whole) = if empty {
                (0., 0.)
            } else {
                (self.content_width(item, true, rooms)?, self.content_width(item, false, rooms)?)
            };
            contents.push((item.layout_id, narrow, whole));
        }
        self.layout.lay_out_items(n.layout_id, &contents, room, row)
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
                        let mut rooms = Rooms::new(host);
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

    /// The same for rows: the item beside the container, the container, and what the layout can tell.
    #[test]
    fn widths_in_a_row_that_no_content_changes_are_taken_from_the_layout() {
        let containers = [
            ("width: 200px; min-width: 0", true),
            ("width: 200px; min-width: 120px", true),
            ("flex: 1; min-width: 0", true),
            ("flex-basis: 50%; overflow: hidden", true),
            ("width: 40%; min-width: 10px; flex-grow: 1", true),
            ("width: 200px", false),
            ("flex: 1", false),
            ("min-width: 0", false),
            ("overflow: hidden", false),
        ];
        let rows = [(Tag::View, "flex-direction: row; width: 100px", true), (Tag::View, "flex-direction: row; flex-wrap: wrap; gap: 9px; padding: 3px", true), (Tag::Text, "width: 100px", false)];
        let mut taken = 0;
        for (style, fixed) in containers {
            for (kind, row_style, usual) in rows {
                // The container is an item, or in one.
                for inside in [false, true] {
                    unsafe {
                        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                        doc.set_stylesheet("page", &format!(".row {{ display: flex; {row_style} }} .i {{ display: block; {style} }} .b {{ display: block }} .c {{ container-type: inline-size }} @container (min-width: 1px) {{ .p {{ color: red }} }}"));
                        let root = doc.root;
                        let mut add = |parent, tag, class: &str, text: &str| {
                            let node = doc.create_node(tag);
                            doc.set_class_list(node, class);
                            if !text.is_empty() {
                                doc.set_text(node, text);
                            }
                            doc.insert_node(parent, node, null_mut());
                            node
                        };
                        let row = add(root, kind, "row", "");
                        add(row, Tag::Text, "b", "beside");
                        let item = add(row, Tag::View, if inside { "i" } else { "i c" }, "");
                        let container = if inside { add(item, Tag::View, "c", "") } else { item };
                        add(container, Tag::Text, "p", "some words in it");
                        doc.commit(320., 480.);
                        let Doc::<MockHostConfig> { core, host, .. } = &mut *doc;
                        let mut rooms = Rooms::new(host);
                        let case = format!("{style:?} in {kind:?} {row_style:?}, inside {inside}");
                        let by_layout = core.layout_has_the_row(&*row, &mut rooms);
                        assert_eq!(by_layout, fixed && usual, "{case}");
                        if by_layout {
                            let room = core.room_in(&*row, &mut rooms);
                            let (_, widths) = core.grid_widths(&*row, AvailableSpace::Definite(room), &mut rooms).unwrap();
                            let fresh = widths.iter().find(|(n, _)| std::ptr::eq(*n, item)).unwrap().1;
                            let laid_out = core.laid_out(&*item).0;
                            assert!((fresh - laid_out).abs() <= 0.05, "{case}: {laid_out} by the layout, {fresh} without the contents");
                            taken += 1;
                        }
                    }
                }
            }
        }
        assert_eq!(taken, 5 * 2 * 2);
    }
}
