//! The `offset*` and `client*` members of an element and its `offsetParent` (CSSOM View §6 and §7), from the last layout.
//! Nothing is kept for them: a read adds up the places that the layout has.
use super::*;
use crate::events::sticky_offset_for_node;
use crate::node::list_slot_offset;
use crate::place::OffsetSum;

/// In CSS pixels with the fractions of the layout. JavaScript rounds them.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OffsetBox {
    /// `offsetParent`, null when there is none.
    pub parent: *mut Node,
    /// `offsetLeft`, `offsetTop`, `offsetWidth` and `offsetHeight`.
    pub offset: Frame,
    /// `clientLeft`, `clientTop`, `clientWidth` and `clientHeight`.
    pub client: Frame,
}

impl OffsetBox {
    const NONE: Self = Self {
        parent: std::ptr::null_mut(),
        offset: Frame { x: 0., y: 0., w: 0., h: 0. },
        client: Frame { x: 0., y: 0., w: 0., h: 0. },
    };
}

impl DocCore {
    /// All zeros for what has no box. The offsets leave transforms and scrolling out, but not the way of a sticky box.
    ///
    /// # Safety
    /// `node` must be a live node of this document.
    pub unsafe fn offset_box(&self, node: *const Node) -> OffsetBox {
        let n = &*node;
        if matches!(n.computed.display, DISPLAY_NONE | DISPLAY_CONTENTS) {
            return OffsetBox::NONE;
        }
        let frame = n.applied.frame.unwrap_or_default();
        let client = client_box(n, frame);
        if n.is_root {
            return OffsetBox { client, offset: frame, ..OffsetBox::NONE };
        }
        let is_fixed = n.computed.position == POSITION_FIXED;
        // Any other box counts from what would hold an absolutely positioned one.
        let holder = containing_block_of(node, if is_fixed { POSITION_FIXED } else { POSITION_ABSOLUTE });
        // A layer above the page counts from the window, and so does a fixed box that only the page holds.
        let in_window = n.element_state.contains(bake_css::ElementState::MODAL);
        let parent = if in_window || holder.is_null() || is_fixed && (*holder).is_root { std::ptr::null_mut() } else { holder };

        let mut sum = OffsetSum::new(node);
        let (mut x, mut y) = sticky_offset_for_node(node);
        let (mut cur, mut adds) = (node, true);
        while !(*cur).is_root {
            if adds {
                let (place, shift, slot) = (sum.add(cur), self.css_shift_in_parent(cur), list_slot_offset(cur));
                x += place.0 + slot.0 - shift.0;
                y += place.1 + slot.1 - shift.1;
            }
            cur = (*cur).parent;
            if cur.is_null() || (*cur).computed.display == DISPLAY_NONE {
                return OffsetBox::NONE;
            }
            adds &= !in_window && !std::ptr::eq(cur, parent);
        }
        let (dx, dy) = sum.take();
        // The offsets count from the padding edge, but in the page from its own corner, as in the `<body>` of a browser.
        let (left, top) = if parent.is_null() || (*parent).is_root {
            (0., 0.)
        } else {
            let [top, _, _, left] = borders(&*parent);
            (left, top)
        };
        OffsetBox { parent, offset: Frame { x: x + dx - left, y: y + dy - top, ..frame }, client }
    }

    /// `shift_in_parent` in CSS pixels, for a box with a place in its parent.
    unsafe fn css_shift_in_parent(&self, node: *const Node) -> (f32, f32) {
        if crate::place::offset(node).is_none() {
            return (0., 0.);
        }
        let (x, y) = self.shift_in_parent(node);
        let grid = self.layout.grid();
        (grid.exact(x) as f32, grid.exact(y) as f32)
    }
}

/// A ring has the widths of a border, but takes no room.
fn borders(n: &Node) -> [f32; 4] {
    let c = &n.computed;
    if c.border_is_ring {
        return [0.; 4];
    }
    [c.border_width_top, c.border_width_right, c.border_width_bottom, c.border_width_left]
}

fn client_box(n: &Node, frame: Frame) -> Frame {
    // A piece of a line has no client box. Only a paragraph leaves its boxes without a place.
    if !n.applied.place.is_some() && !matches!(n.computed.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX) {
        return Frame::default();
    }
    let [top, right, bottom, left] = borders(n);
    Frame { x: left, y: top, w: (frame.w - left - right).max(0.), h: (frame.h - top - bottom).max(0.) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style_keys::UNIT_POINT;
    use bake_host::MockHostConfig;

    unsafe fn child(doc: &mut Doc<MockHostConfig>, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
        let node = doc.create_node(tag);
        doc.set_class_list(node, class);
        doc.insert_node(parent, node, std::ptr::null_mut());
        node
    }

    fn doc_with(css: &str) -> Box<Doc<MockHostConfig>> {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        unsafe { doc.load_stylesheet(css) };
        doc
    }

    /// Chromium 159.0.8154.6 gives an inline box zeros for its client members, and an inline block its own.
    #[test]
    fn a_piece_of_a_line_has_no_client_box() {
        let mut doc = doc_with(
            ".p { position: relative; margin: 5px; border: 2px solid red; padding: 3px; }
             .span { border: 3px solid red; padding: 0 4px; } .chip { display: inline-block; }",
        );
        unsafe {
            let root = doc.root;
            let p = child(&mut doc, root, Tag::Text, "p");
            let span = child(&mut doc, p, Tag::Text, "span");
            let chip = child(&mut doc, p, Tag::Text, "span chip");
            doc.set_text(span, "ab");
            doc.set_text(chip, "cd");
            doc.commit(300., 200.);
            let (span, chip) = (doc.offset_box(span), doc.offset_box(chip));
            assert_eq!((span.parent, span.offset.x, span.client), (p, 3., Frame::default()));
            assert_eq!((chip.parent, chip.client.x, chip.client.y), (p, 3., 3.));
            assert_eq!((chip.client.w, chip.client.h), (chip.offset.w - 6., chip.offset.h - 6.));
        }
    }

    /// A box that no screen shows, and one that left the tree.
    #[test]
    fn what_has_no_box_gives_zeros() {
        let mut doc = doc_with(".box { width: 20px; height: 10px; border: 1px solid red; } .none { display: none; }");
        unsafe {
            let root = doc.root;
            let none = child(&mut doc, root, Tag::View, "box none");
            let inside = child(&mut doc, none, Tag::View, "box");
            let apart = doc.create_node(Tag::View);
            doc.set_class_list(apart, "box");
            doc.commit(300., 200.);
            for node in [none, inside, apart] {
                assert_eq!(doc.offset_box(node), OffsetBox::NONE);
            }
        }
    }

    /// A row of a List counts from the start of its content, wherever the list is.
    #[test]
    fn the_rows_of_a_list_lie_one_after_another() {
        let mut doc = doc_with(".list { position: relative; width: 100px; height: 60px; } .cell { height: 8px; }");
        unsafe {
            let root = doc.root;
            let list = child(&mut doc, root, Tag::List, "list");
            doc.set_style(list, StyleKey::ListItemCount, 10., UNIT_POINT);
            doc.set_style(list, StyleKey::ListItemHeight, 40., UNIT_POINT);
            let rows = [0; 3].map(|_| child(&mut doc, list, Tag::View, ""));
            let cell = child(&mut doc, rows[2], Tag::View, "cell");
            doc.commit(300., 200.);
            let tops = rows.map(|row| doc.offset_box(row).offset.y);
            assert_eq!(tops, [0., 40., 80.]);
            assert_eq!((doc.offset_box(cell).parent, doc.offset_box(cell).offset.y), (list, 80.));
        }
    }
}
