//! The `offset*` and `client*` members of an element and its `offsetParent` (CSSOM View §6 and §7), from the last layout.
//! Nothing is kept for them: a read adds up the places that the layout has.
//!
//! The layout places a box from the box that holds it, which is not always its parent in the document. So a read goes from
//! holder to holder and never over a box in between. A Modal is held by the window, and nothing above it counts.
use super::*;
use crate::events::sticky_offset_for_node;
use crate::node::list_slot_offset;
use crate::tags::{DISPLAY_INLINE, VIEW_KIND_LIST};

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
        if n.computed.display == DISPLAY_CONTENTS || !is_rendered(node) {
            return OffsetBox::NONE;
        }
        let Some(frame) = n.applied.frame else { return OffsetBox::NONE };
        let client = client_box(n, frame);
        if n.is_root {
            return OffsetBox { client, offset: frame, ..OffsetBox::NONE };
        }
        let parent = offset_parent(node);
        let (x, y) = self.offset_from(node, parent);
        let (sticky_x, sticky_y) = sticky_offset_for_node(node);
        let x = x + first_piece(node) - parent.as_ref().map_or(0., |parent| first_piece(parent));
        // The offsets count from the padding edge of a block, but from the corner of a piece of a line. In the page they count
        // from its own corner, as in the `<body>` of a browser.
        let [top, _, _, left] = match parent.as_ref() {
            Some(parent) if !parent.is_root && !is_piece_of_a_line(parent) => borders(parent),
            _ => [0.; 4],
        };
        OffsetBox { parent, offset: Frame { x: x + sticky_x - left, y: y + sticky_y - top, ..frame }, client }
    }

    /// Where `node` is from the corner of `end`, one of the boxes that hold it, or from the window for null.
    unsafe fn offset_from(&self, node: *const Node, end: *const Node) -> (f32, f32) {
        // Device pixels add without loss, see `place`.
        let (mut device, mut css) = ((0., 0.), (0., 0.));
        let mut cur = node;
        while !cur.is_null() && !std::ptr::eq(cur, end) && !(*cur).is_root {
            let n = &*cur;
            let is_layer = is_layer(n);
            let in_flow = !is_layer && !is_out_of_flow(n);
            if !n.applied.place.is_some() {
                // Its paragraph placed it, from its parent.
                let frame = n.applied.frame.unwrap_or_default();
                css = (css.0 + frame.x, css.1 + frame.y);
                cur = n.parent;
            } else if in_flow && (*n.parent).effective_view_kind() == VIEW_KIND_LIST {
                // The list places its rows, not the layout. They start inside its border.
                let (slot, [top, _, _, left]) = (list_slot_offset(cur), borders(&*n.parent));
                css = (css.0 + slot.0 + left, css.1 + slot.1 + top);
                cur = n.parent;
            } else {
                let holder = if in_flow { n.parent } else { self.layout_holder(cur) };
                let (_, place) = self.layout.placed(n.layout_id);
                let page = if holder.is_null() { (0., 0.) } else { self.page_offset_of(cur, is_layer) };
                device = (device.0 + place.0 + page.0, device.1 + place.1 + page.1);
                cur = holder;
            }
        }
        let grid = self.layout.grid();
        (grid.exact(device.0) as f32 + css.0, grid.exact(device.1) as f32 + css.1)
    }

    /// The box that the last layout placed `node` from, for a layer and a box out of the flow. Null for the window.
    unsafe fn layout_holder(&self, node: *const Node) -> *const Node {
        if is_layer(&*node) {
            return std::ptr::null();
        }
        let is_fixed = (*node).computed.position == POSITION_FIXED;
        let mut cur = (*node).parent;
        while !(*cur).is_root {
            let c = &*cur;
            if c.computed.establishes_fixed_cb() || !is_fixed && (is_layer(c) || c.computed.position != POSITION_STATIC) {
                break;
            }
            // A layer with a window of its own has a layout of its own.
            if self.overlays.modal_viewport().is_some() && self.overlays.in_window(c) {
                return std::ptr::null();
            }
            cur = c.parent;
        }
        cur
    }
}

/// Whether `node` is in the page and nothing hides it with `display: none`.
unsafe fn is_rendered(mut node: *const Node) -> bool {
    while !(*node).is_root {
        if (*node).computed.display == DISPLAY_NONE || (*node).parent.is_null() {
            return false;
        }
        node = (*node).parent;
    }
    true
}

fn is_out_of_flow(n: &Node) -> bool {
    matches!(n.computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
}

fn is_layer(n: &Node) -> bool {
    n.element_state.contains(bake_css::ElementState::MODAL)
}

/// The nearest box that would hold an absolutely positioned one. None for a layer above the page, and for a fixed box that
/// only the window holds.
unsafe fn offset_parent(node: *const Node) -> *mut Node {
    let is_fixed = (*node).computed.position == POSITION_FIXED;
    let mut layer = is_layer(&*node);
    let mut cur = (*node).parent;
    while !layer {
        let c = &*cur;
        if c.is_root {
            return if is_fixed { std::ptr::null_mut() } else { cur };
        }
        // `display: contents` has no box that could hold one.
        let has_box = c.computed.display != DISPLAY_CONTENTS;
        layer = is_layer(c);
        if has_box && (c.computed.establishes_fixed_cb() || !is_fixed && (layer || c.computed.position != POSITION_STATIC)) {
            return cur;
        }
        cur = c.parent;
    }
    std::ptr::null_mut()
}

/// How far the first piece of a box in a paragraph starts from the left edge of all its pieces. A text that goes on in the next
/// line often starts further right, and the offsets count from there.
unsafe fn first_piece(node: *const Node) -> f32 {
    if !is_piece_of_a_line(&*node) {
        return 0.;
    }
    let mut root = node;
    while !(*root).applied.place.is_some() && !(*root).parent.is_null() {
        root = (*root).parent;
    }
    let Some(paragraph) = (*root).paragraph.as_ref().filter(|_| !std::ptr::eq(root, node)) else { return 0. };
    let Ok(index) = box_index(&*root, node, 0) else { return 0. };
    let pieces = || paragraph.layout.boxes.iter().filter(move |piece| piece.inline_box == index);
    let Some(line) = pieces().map(|piece| piece.line).min() else { return 0. };
    let left = |line: Option<usize>| {
        let on_it = pieces().filter(|piece| line.is_none_or(|line| piece.line == line));
        on_it.map(|piece| piece.x).fold(f64::INFINITY, f64::min)
    };
    (left(Some(line)) - left(None)) as f32
}

/// The number that a paragraph has for the box of `node`: it counts what is in `around` in document order, without what is
/// hidden. `Err` has the next number when `node` is not in there.
unsafe fn box_index(around: &Node, node: *const Node, mut next: usize) -> Result<usize, usize> {
    for &child in &around.children {
        if std::ptr::eq(child, node) {
            return Ok(next);
        }
        if (*child).computed.display != DISPLAY_NONE {
            match box_index(&*child, node, next + 1) {
                Err(after) => next = after,
                found => return found,
            }
        }
    }
    Err(next)
}

/// A ring has the widths of a border, but takes no room.
fn borders(n: &Node) -> [f32; 4] {
    let c = &n.computed;
    if c.border_is_ring {
        return [0.; 4];
    }
    [c.border_width_top, c.border_width_right, c.border_width_bottom, c.border_width_left]
}

unsafe fn client_box(n: &Node, frame: Frame) -> Frame {
    if is_piece_of_a_line(n) {
        return Frame::default();
    }
    let [top, right, bottom, left] = borders(n);
    Frame { x: left, y: top, w: (frame.w - left - right).max(0.), h: (frame.h - top - bottom).max(0.) }
}

/// Whether CSS makes `n` an inline box, which has no client box. What the styles say counts, and not how a paragraph lays
/// it out: an item of a flex box and a box out of the flow are blocks (CSS Display 3 §2.7).
unsafe fn is_piece_of_a_line(n: &Node) -> bool {
    if !matches!(n.kind, Tag::View | Tag::Text) || is_out_of_flow(n) {
        return false;
    }
    let mut around = n.parent;
    while !around.is_null() && (*around).computed.display == DISPLAY_CONTENTS {
        around = (*around).parent;
    }
    let Some(around) = around.as_ref() else { return false };
    if matches!(around.computed.display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID) {
        return false;
    }
    if n.computed.display == DISPLAY_INLINE {
        return true;
    }
    // A text inside another one is inline until a rule says more. The core has the `block` of the outer one for it.
    let says_display = n.style.get(StyleKey::Display).is_some()
        || n.css_computed.as_ref().is_some_and(|css| css.declared.contains_key("display"));
    n.kind == Tag::Text && !says_display && is_in_text(around)
}

unsafe fn is_in_text(mut n: &Node) -> bool {
    while n.kind != Tag::Text {
        let Some(parent) = n.parent.as_ref() else { return false };
        n = parent;
    }
    true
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

    /// Chromium 159.0.8154.6 counts a text from its first piece, which starts further right than the next line. A hidden
    /// text before it has no piece.
    #[test]
    fn a_text_on_two_lines_counts_from_its_first_piece() {
        let mut doc = doc_with(".p { position: relative; width: 120px; font-size: 20px; line-height: 20px; } .none { display: none; }");
        unsafe {
            let root = doc.root;
            let p = child(&mut doc, root, Tag::Text, "p");
            let texts = [("", "abcdef"), ("none", "abc"), ("", "abc abcdefgh")].map(|(class, text)| {
                let node = child(&mut doc, p, Tag::Text, class);
                doc.set_text(node, text);
                node
            });
            doc.commit(300., 200.);
            assert_eq!(doc.node_rect(texts[2]).x, doc.node_rect(p).x);
            assert_eq!(texts.map(|text| doc.offset_box(text).offset.x), [0., 0., 72.]);
        }
    }

    /// A Modal has the same place wherever it was opened, and so has what it holds.
    #[test]
    fn nothing_above_a_modal_counts() {
        let css = ".away { margin: 50px 0 0 9px; border: 4px solid red; transform: translate(7px, 3px); }
            .modal { position: fixed; top: 0; left: 0; width: 100px; height: 80px; padding: 5px; }
            .fixed { position: fixed; top: 15px; left: 6px; } .item { width: 20px; height: 10px; }";
        for window in [false, true] {
            let mut doc = doc_with(css);
            if window {
                doc.set_modal_viewport(300., 200., 0., 0., 0., 0.);
            }
            unsafe {
                let root = doc.root;
                let away = child(&mut doc, root, Tag::View, "away");
                let outer = child(&mut doc, away, Tag::Modal, "modal");
                let inner = child(&mut doc, outer, Tag::Modal, "modal");
                let item = child(&mut doc, inner, Tag::View, "item");
                let fixed = child(&mut doc, inner, Tag::View, "item fixed");
                doc.show_modal(outer);
                doc.show_modal(inner);
                doc.commit(300., 200.);
                let place = |node: *mut Node| {
                    let b = doc.offset_box(node);
                    (b.parent, b.offset.x, b.offset.y)
                };
                let none = std::ptr::null_mut();
                assert_eq!([outer, inner, item].map(place), [(none, 0., 0.), (none, 0., 0.), (inner, 5., 5.)]);
                assert_eq!(place(fixed).0, none);
                if window {
                    assert_eq!(place(fixed), (none, 6., 15.));
                }
            }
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
