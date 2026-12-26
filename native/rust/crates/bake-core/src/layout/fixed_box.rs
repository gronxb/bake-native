//! What a new content does to a leaf whose size does not come from its content: nothing, unless it runs out of the box
//! by another amount than the content of the last layout. That amount is in the scroll range of every box around it
//! (CSS Overflow 3 §2.2).
use super::*;
use crate::style::{Dim, StyleComputed};
use taffy::style::{CoreStyle, FlexDirection, Overflow};

/// What the size of a box takes from its text, see [`TaffyLayout::shrunk`].
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) enum Shrunk {
    #[default]
    No,
    /// In a row: the longest word.
    ByWord,
    /// In a column: the height of the lines, and nothing else.
    ByHeight,
}

/// What the last layout says about the content of a leaf.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Room {
    /// See [`TaffyLayout::room_inside`].
    pub(crate) height: f32,
    /// The height of the content.
    pub(crate) content: f32,
    pub(crate) hides_overflow: bool,
    /// Whether the content was ASCII.
    pub(crate) ascii: bool,
    /// An ASCII text with fewer letters ends inside, however it breaks. 0 when only its lines can tell.
    pub(crate) letters: u32,
    pub(crate) shrunk: Shrunk,
}

/// The rooms that somebody asked for since the last change of the tree. A price ticker asks for the same ones in every
/// update, and the way through the tree costs more than the rest of such an update.
#[derive(Default)]
pub(crate) struct Rooms {
    /// Grows with each change of the tree, whatever it is: a layout, a style, a content or a place in the tree.
    changes: u64,
    /// By the index in a `LayoutNodeId`, with the whole id and `changes + 1` at that time. 0: nothing kept.
    kept: Vec<(u64, u64, Room)>,
    #[cfg(test)]
    pub(crate) asked: usize,
}

impl Rooms {
    pub(super) fn forget(&mut self) {
        self.changes += 1;
    }
}

/// The low half of a `LayoutNodeId` is the index of its slot, the high half tells the nodes in that slot apart.
fn slot(id: LayoutNodeId) -> usize {
    u64::from(id) as u32 as usize
}

impl TaffyLayout {
    pub(crate) fn kept_room(&self, id: LayoutNodeId) -> Option<Room> {
        let &(of, at, room) = self.rooms.kept.get(slot(id))?;
        (of == u64::from(id) && at == self.rooms.changes + 1).then_some(room)
    }

    /// Keeps the room until the tree changes. The next layout measures the content in any case, as nobody says which
    /// new content did not need one.
    pub(crate) fn keep_room(&mut self, id: LayoutNodeId, room: Room) {
        #[cfg(test)]
        {
            self.rooms.asked += 1;
        }
        let _ = self.tree.mark_dirty(id);
        let slot = slot(id);
        if self.rooms.kept.len() <= slot {
            self.rooms.kept.resize(slot + 1, Default::default());
        }
        self.rooms.kept[slot] = (id.into(), self.rooms.changes + 1, room);
    }

    /// The width that the last layout measured the content of `id` at, with the same bits.
    pub(crate) fn leaf_width(&self, id: LayoutNodeId) -> f32 {
        self.tree.layout(id).map_or(0.0, |l| {
            let left = l.padding.left + l.border.left;
            let right = l.padding.right + l.border.right + l.scrollbar_size.width;
            self.grid.css((l.size.width - (left + right)).max(0.0))
        })
    }

    /// The height that the last layout left for the content of `id`.
    pub(crate) fn leaf_height(&self, id: LayoutNodeId) -> f32 {
        self.tree.layout(id).map_or(0.0, |l| {
            let bottom = l.padding.bottom + l.border.bottom + l.scrollbar_size.height;
            self.grid.css((l.size.height - (l.padding.top + l.border.top) - bottom).max(0.0))
        })
    }

    pub(crate) fn has_no_size(&self, id: LayoutNodeId) -> bool {
        self.tree.layout(id).is_ok_and(|l| l.size.width == 0.0 && l.size.height == 0.0)
    }

    /// The height of the content of `id` in the last layout.
    pub(crate) fn leaf_content_height(&self, id: LayoutNodeId) -> f32 {
        self.tree.layout(id).map_or(0.0, |l| {
            let end = if self.scrolls(id) { l.padding.bottom } else { 0.0 };
            self.grid.css((l.scrollable_overflow_rect.bottom() - l.padding.top - end).max(0.0))
        })
    }

    /// Whether the content of `id` ended below its box in the last layout.
    pub(crate) fn ends_below(&self, id: LayoutNodeId) -> bool {
        self.tree.layout(id).is_ok_and(|l| {
            let height = l.size.height - l.border.top - l.border.bottom - l.scrollbar_size.height;
            l.scrollable_overflow_rect.bottom() > height.max(0.0) + NOISE
        })
    }

    /// Whether the box is a scroll container (CSS Overflow 3 §3.1).
    pub(crate) fn scrolls(&self, id: LayoutNodeId) -> bool {
        self.tree.style(id).is_ok_and(|style| {
            let overflow = style.overflow();
            overflow.x.is_scroll_container() || overflow.y.is_scroll_container()
        })
    }

    /// Whether a flex container made the box smaller than its style says, but not smaller than its longest word, or than
    /// its lines in a column (CSS Flexbox §4.5): then its size depends on its words.
    pub(crate) fn shrunk(&self, id: LayoutNodeId, css: &StyleComputed) -> Shrunk {
        let Some(outer) = self.tree.parent(id) else { return Shrunk::No };
        let (Ok(l), Ok(style)) = (self.tree.layout(id), self.tree.style(id)) else { return Shrunk::No };
        let (Ok(o), Ok(around)) = (self.tree.layout(outer), self.tree.style(outer)) else { return Shrunk::No };
        // The automatic minimum of a scroll container is 0.
        if around.display != Display::Flex || style.position.is_out_of_flow() || self.scrolls(id) || style.flex_shrink <= 0.0 {
            return Shrunk::No;
        }
        let row = matches!(around.flex_direction, FlexDirection::Row | FlexDirection::RowReverse);
        let sides = |l: &taffy::Layout| {
            if row {
                l.padding.left + l.padding.right + l.border.left + l.border.right
            } else {
                l.padding.top + l.padding.bottom + l.border.top + l.border.bottom
            }
        };
        let (used, room, min, declared, max) = if row {
            (l.size.width, o.size.width, style.min_size.width, css.width, css.max_width)
        } else {
            (l.size.height, o.size.height, style.min_size.height, css.height, css.max_height)
        };
        let length = |size: Dim| match size {
            Dim::Point(size) => self.grid.cut(size),
            Dim::Percent(part) => (room - sides(o)) * part / 100.0,
            _ => f32::INFINITY,
        };
        // A box at its maximum is not shrunk.
        let declared = length(declared).min(length(max));
        let own = if style.box_sizing == taffy::BoxSizing::ContentBox { sides(l) } else { 0.0 };
        match min.is_auto() && used + NOISE < declared + own {
            false => Shrunk::No,
            true if row => Shrunk::ByWord,
            true => Shrunk::ByHeight,
        }
    }

    /// Whether content of the height `h` is as high as that of the last layout.
    pub(crate) fn is_as_high(&self, id: LayoutNodeId, h: f32) -> bool {
        (self.grid.css(self.grid.measured(h)) - self.leaf_content_height(id)).abs() <= NOISE
    }

    /// Whether nothing that runs out of the box can be scrolled to: it is hidden on both axes.
    pub(crate) fn hides_overflow(&self, id: LayoutNodeId) -> bool {
        let hides = |overflow| matches!(overflow, Overflow::Hidden | Overflow::Clip);
        self.tree.style(id).is_ok_and(|style| hides(style.overflow().x) && hides(style.overflow().y))
    }

    /// How high the content of `id` can get, no wider than its box, before a scroll range can change: up to the end of
    /// the next box around it that scrolls, or of what that box holds without it. Below 0 when any content has to be
    /// measured.
    pub(crate) fn room_inside(&self, id: LayoutNodeId) -> f32 {
        let room = self.device_room(id).map_or(-1.0, |room| self.grid.css(room));
        // The old content has to end inside too.
        if self.leaf_content_height(id) <= room { room } else { -1.0 }
    }

    fn device_room(&self, id: LayoutNodeId) -> Option<f32> {
        let own = self.tree.layout(id).ok()?;
        // What runs out of a box that scrolls itself is its own range.
        if self.scrolls(id) || own.size.height <= 0.0 {
            return None;
        }
        let content = own.scrollable_overflow_rect;
        let width = own.size.width - own.border.left - own.border.right - own.scrollbar_size.width;
        let out_beside = content.right() > width.max(0.0) + NOISE || content.left() < -NOISE;
        // The old content has to end inside too, also a word that is wider than its box.
        if out_beside && !self.ends_beside(id, own.border.left + content.right()) {
            return None;
        }
        Some(self.room_around(id, !self.ends_below(id), false)? - (own.border.top + own.padding.top))
    }

    /// How far it is from the top of the box of `id`, or from its left side when `beside`, to the end of the next box around it
    /// that scrolls, or of what that box holds without it. `fitted`: whether the old content did not run out that way.
    /// `None` for a box that is placed: what runs out of it belongs to its containing block, which is not always the next box.
    fn room_around(&self, id: LayoutNodeId, fitted: bool, beside: bool) -> Option<f32> {
        let (mut start, mut inner) = (0.0, id);
        loop {
            if self.tree.style(inner).is_ok_and(|style| style.position.is_out_of_flow()) {
                return None;
            }
            let outer = self.tree.parent(inner)?;
            let (l, m) = (self.tree.layout(outer).ok()?, self.tree.layout(inner).ok()?);
            start += if beside { m.location.x } else { m.location.y };
            let is_page = self.tree.parent(outer).is_none();
            if is_page || self.scrolls(outer) {
                let (held, border, own_end) = if beside {
                    let end = l.size.width - l.border.left - l.border.right - l.scrollbar_size.width;
                    (l.scrollable_overflow_rect.right(), l.border.left, end)
                } else {
                    let end = l.size.height - l.border.top - l.border.bottom - l.scrollbar_size.height;
                    (l.scrollable_overflow_rect.bottom(), l.border.top, end)
                };
                // When the old content ran out, what the box holds can end where that one did.
                let held = if fitted { held } else { 0.0 };
                // What a scroll box holds never ends before its own end, and a page with a height of its own counts only
                // what ends below the window. A page as high as its content ends with all that runs out of it, see
                // [`Self::page_end`]. The boxes that hang on the window are not in what the window holds.
                let grows = is_page && !beside && !self.page_fills(outer);
                return Some(if grows { held } else { held.max(own_end) } - (start - border));
            }
            inner = outer;
        }
    }

    /// Whether nobody can scroll to content of `id` that ends `end` from the left side of its box, in device px, nor to
    /// the old one. From right to left it would end on the other side: then nobody looks, and a layout tells.
    fn ends_beside(&self, id: LayoutNodeId, end: f32) -> bool {
        let (Ok(l), Ok(style)) = (self.tree.layout(id), self.tree.style(id)) else { return false };
        let old = l.scrollable_overflow_rect;
        let room = |fitted| self.room_around(id, fitted, true).unwrap_or(-1.0);
        let fitted = old.right() <= l.size.width - l.border.left - l.border.right - l.scrollbar_size.width + NOISE;
        !style.direction().is_rtl() && old.left() >= -NOISE && end.max(l.border.left + old.right()) <= room(fitted)
    }

    /// Whether content of the size `(w, h)`, measured at [`Self::leaf_width`], ends inside `room`, the answer of
    /// [`Self::room_inside`], and is no wider than the box of `id` or ends inside to the side too. The answer looks at the
    /// old content.
    pub(crate) fn ends_in_room(&self, id: LayoutNodeId, (w, h): (f32, f32), room: f32) -> bool {
        let sides = || self.tree.layout(id).map_or(f32::INFINITY, |l| l.border.left + l.padding.left);
        self.grid.css(self.grid.measured(h)) <= room
            && (w <= self.leaf_width(id) || self.ends_beside(id, sides() + self.grid.measured(w)))
    }

    /// Whether content of the size `(w, h)`, measured at [`Self::leaf_width`], runs out of the box of `id` just as far
    /// as the content of the last layout. Two contents that fit do.
    pub(crate) fn runs_out_alike(&self, id: LayoutNodeId, (w, h): (f32, f32)) -> bool {
        let (Ok(l), Ok(style)) = (self.tree.layout(id), self.tree.style(id)) else { return false };
        // The end padding of a scroll container is a part of what it scrolls.
        let scrolls = self.scrolls(id);
        let end = |start: f32, size: f32, padding: f32| start + size + if scrolls { padding } else { 0.0 };
        let (before, after) = if style.direction().is_rtl() {
            (l.padding.right, l.padding.left)
        } else {
            (l.padding.left, l.padding.right)
        };
        // A text that fills its line has the width it got.
        let width = if w == self.leaf_width(id) {
            l.size.width - (l.padding.left + l.border.left) - (l.padding.right + l.border.right + l.scrollbar_size.width)
        } else {
            self.grid.measured(w)
        };
        let room_w = l.size.width - l.border.left - l.border.right - l.scrollbar_size.width;
        let room_h = l.size.height - l.border.top - l.border.bottom - l.scrollbar_size.height;
        let old = l.scrollable_overflow_rect;
        let alike = |new: f32, old: f32, room: f32| {
            let out = |end: f32| (end - room.max(0.0)).max(0.0);
            (out(new) - out(old)).abs() <= NOISE
        };
        // From right to left it runs out to the left, below 0.
        alike(end(before, width, after), old.right() - old.left().min(0.0), room_w)
            && alike(end(l.padding.top, self.grid.measured(h), l.padding.bottom), old.bottom(), room_h)
    }
}

/// Device pixels: far below one unit of layout (1/64), and above what the sums of `f32` lose.
const NOISE: f32 = 1.0 / 1024.0;

#[cfg(test)]
mod tests {
    use super::*;
    use taffy::prelude::{LengthPercentage, Rect};
    use taffy::{geometry::Point, style::Direction};

    /// A box of 100 x 20 with 5 px of padding on each side, whose content was `old` in the last layout.
    fn laid_out(old: (f32, f32), overflow: Overflow, direction: Direction) -> (TaffyLayout, LayoutNodeId) {
        let mut layout = TaffyLayout::new();
        let side = LengthPercentage::length(5.);
        let style = Style {
            size: Size { width: Dimension::length(100.), height: Dimension::length(20.) },
            padding: Rect { left: side, right: side, top: LengthPercentage::length(0.), bottom: LengthPercentage::length(0.) },
            overflow: Point { x: overflow, y: overflow },
            box_sizing: taffy::BoxSizing::BorderBox,
            direction,
            ..Style::default()
        };
        let id = layout.tree.new_leaf_with_context(style, std::ptr::null_mut()).unwrap();
        let space = Size { width: AvailableSpace::MaxContent, height: AvailableSpace::MaxContent };
        let _ = layout.tree.compute_layout_with_measure(id, space, |inputs, _, _, style| {
            taffy::compute_leaf_layout(inputs, style, taffy::resolve_length_percentage_calc, |_, _| Size {
                width: old.0,
                height: old.1,
            })
        });
        (layout, id)
    }

    #[test]
    fn only_what_runs_out_counts() {
        for direction in [Direction::Ltr, Direction::Rtl] {
            for overflow in [Overflow::Visible, Overflow::Hidden] {
                let (layout, id) = laid_out((30., 20.), overflow, direction);
                assert_eq!(layout.leaf_width(id), 90.);
                for (new, alike) in [
                    ((90., 20.), true),
                    ((0., 0.), true),
                    ((90., 21.), false),
                    ((101., 20.), false),
                ] {
                    assert_eq!(layout.runs_out_alike(id, new), alike, "{direction:?} {overflow:?} {new:?}");
                }
                let (layout, id) = laid_out((120., 60.), overflow, direction);
                for (new, alike) in [((120., 60.), true), ((120., 40.), false), ((110., 60.), false), ((10., 10.), false)] {
                    assert_eq!(layout.runs_out_alike(id, new), alike, "{direction:?} {overflow:?} {new:?} after a larger one");
                }
            }
        }
    }

    /// One change for each way. A room that stays is a scroll range that nobody corrects.
    #[test]
    fn each_change_of_the_tree_takes_every_kept_room_away() {
        type Change = fn(&mut TaffyLayout, LayoutNodeId, LayoutNodeId);
        let changes: [(&str, Change); 6] = [
            ("a layout", |layout, root, _| layout.compute(root, 100., 100., |_, _| (0., 0.))),
            ("a style", |layout, _, text| {
                let style = crate::style::StyleComputed::resolve(
                    crate::tags::Tag::Text, &Default::default(), Default::default(), 100., 100., 16.,
                );
                layout.set_style(text, &style, None, false, false, 100., 100.);
            }),
            ("a font", |layout, _, text| layout.mark_dirty(text)),
            ("a move", |layout, root, _| layout.set_children(root, &[])),
            ("a layer", |layout, _, text| layout.detach_from_parent(text)),
            ("a removed node", |layout, _, text| layout.remove(text)),
        ];
        for (name, change) in changes {
            let mut layout = TaffyLayout::new();
            let [root, text, other] = [(); 3].map(|()| layout.create(std::ptr::null_mut()));
            layout.set_children(root, &[text, other]);
            layout.compute(root, 100., 100., |_, _| (0., 0.));
            assert_eq!(layout.kept_room(text), None, "nothing asked");
            let room = Room { height: 7., ..Room::default() };
            layout.keep_room(text, room);
            layout.keep_room(other, Room::default());
            assert_eq!(layout.kept_room(text), Some(room), "another text that asks takes nothing away");
            assert_eq!(layout.kept_room(root), None, "a node that did not ask");
            change(&mut layout, root, text);
            assert_eq!((layout.kept_room(text), layout.kept_room(other)), (None, None), "{name}");
        }
    }

    #[test]
    fn a_new_node_in_the_slot_of_a_removed_one_has_no_room() {
        let mut layout = TaffyLayout::new();
        let old = layout.create(std::ptr::null_mut());
        layout.remove(old);
        let new = layout.create(std::ptr::null_mut());
        assert_eq!(slot(old), slot(new), "SETUP: the same slot");
        layout.keep_room(new, Room::default());
        assert_eq!((layout.kept_room(old), layout.kept_room(new)), (None, Some(Room::default())));
    }
}
