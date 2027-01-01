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
        if rooms.grids.insert(around) {
            let room = self.room_in(around, rooms);
            if let Some((_, items)) = self.grid_widths(around, AvailableSpace::Definite(room), rooms) {
                rooms.items.extend(items);
            }
        }
        rooms.items.get(&(n as *const Node)).copied()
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

/// The boxes that a flex or grid container places. A blank text is none.
pub(super) unsafe fn items_of(n: &Node) -> Vec<&Node> {
    let mut items = Vec::new();
    for &child in &n.children {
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
