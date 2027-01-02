//! The `offset*` and `client*` members of an element and its `offsetParent` (CSSOM View §6 and §7), from the last layout.
//! Nothing is kept for them: a read adds up the places that the layout has.
//!
//! The layout places a box from the box that holds it, which is not always its parent in the document, so the way goes from
//! holder to holder. A Modal is held by the window, and nothing above it counts.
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
        let parent = self.offset_parent(node);
        let (x, y) = self.offset_from(node, parent);
        let (sticky_x, sticky_y) = sticky_offset_for_node(node);
        let x = x + first_piece(node) - parent.as_ref().map_or(0., |parent| first_piece(parent));
        // The offsets count from the padding edge of a block, but from the corner of a piece of a line and of `<body>`.
        let [top, _, _, left] = match parent.as_ref() {
            Some(parent) if parent.is_root => match self.page_holder(n.computed.position == POSITION_FIXED) {
                Some((ROOT, style)) => borders(style),
                _ => [0.; 4],
            },
            Some(parent) if !is_piece_of_a_line(parent) => borders(&parent.computed),
            _ => [0.; 4],
        };
        OffsetBox { parent, offset: Frame { x: x + sticky_x - left, y: y + sticky_y - top, ..frame }, client }
    }

    /// Where `node` is from the corner of `end`, its `offsetParent`, or from the window for null.
    unsafe fn offset_from(&self, node: *const Node, end: *const Node) -> (f32, f32) {
        // Device pixels add without loss, see `place`.
        let (mut device, mut css) = ((0., 0.), (0., 0.));
        let mut cur = node;
        while !std::ptr::eq(cur, end) && !(*cur).is_root {
            let n = &*cur;
            let in_flow = !is_layer(n) && !is_out_of_flow(n);
            if !n.applied.place.is_some() {
                // Its paragraph placed it, from its parent.
                let frame = n.applied.frame.unwrap_or_default();
                css = (css.0 + frame.x, css.1 + frame.y);
            } else if in_flow && (*n.parent).effective_view_kind() == VIEW_KIND_LIST {
                // The list places its rows, not the layout. They start inside its border.
                let (slot, [top, _, _, left]) = (list_slot_offset(cur), borders(&(*n.parent).computed));
                css = (css.0 + slot.0 + left, css.1 + slot.1 + top);
            } else {
                let (_, place) = self.layout.placed(n.layout_id);
                device = (device.0 + place.0, device.1 + place.1);
                let holder = if in_flow { n.parent } else { self.holder(cur, |_| true) };
                // What the document has in between does not count.
                if holder.is_null() {
                    break;
                }
                if (*holder).is_root {
                    let page = self.layout.page_offset(placed_from(n));
                    device = (device.0 + page.0, device.1 + page.1);
                }
                cur = holder;
                continue;
            }
            cur = n.parent;
        }
        let mut from = (0., 0.);
        if !end.is_null() && (*end).is_root {
            let corner = self.page_corner(&*node);
            device = (device.0 - corner.0, device.1 - corner.1);
        } else if !end.is_null() && !std::ptr::eq(cur, end) {
            // The way went around `end`: a `display: contents` is held by something further out. Both count from the window.
            from = self.offset_from(end, std::ptr::null());
        }
        let grid = self.layout.grid();
        (grid.exact(device.0) as f32 + css.0 - from.0, grid.exact(device.1) as f32 + css.1 - from.1)
    }

    /// The nearest box that would hold an absolutely positioned one. `display: contents` has no box that could. None for a
    /// fixed box that only the window holds.
    unsafe fn offset_parent(&self, node: *const Node) -> *mut Node {
        let held = self.holder(node, |c| c.computed.display != DISPLAY_CONTENTS);
        let is_fixed = (*node).computed.position == POSITION_FIXED;
        let only_window = is_fixed && !held.is_null() && (*held).is_root && self.page_holder(true).is_none();
        if only_window { std::ptr::null_mut() } else { held }
    }

    /// The box that holds `node` out of the flow, of those that `counts` lets through. The layout has a box for every node, also
    /// for `display: contents`. The root stands for the page and the window. None for a layer above them, and for a fixed box
    /// that only the layer holds.
    unsafe fn holder(&self, node: *const Node, counts: impl Fn(&Node) -> bool) -> *mut Node {
        let is_fixed = (*node).computed.position == POSITION_FIXED;
        let mut layer = is_layer(&*node);
        let mut cur = (*node).parent;
        while !layer {
            let c = &*cur;
            if c.is_root {
                return cur;
            }
            layer = is_layer(c);
            if counts(c) && (c.computed.establishes_fixed_cb() || !is_fixed && (layer || c.computed.position != POSITION_STATIC)) {
                return cur;
            }
            cur = c.parent;
        }
        std::ptr::null_mut()
    }

    /// `#root` and `<body>`, as far as they have a box. Both are the root node for JavaScript.
    fn page_boxes(&self) -> impl Iterator<Item = (usize, &StyleComputed)> {
        let styles = self.page_style.iter().flat_map(|page| page.styles.iter().enumerate().skip(BODY).rev());
        styles.filter(|(_, style)| style.display != DISPLAY_CONTENTS)
    }

    /// The box of the page that a child counts from: a `#root` or a `<body>` that holds it, as the `offsetParent` in a
    /// browser. A transform on `<body>` alone moves no child of it in the flow.
    fn page_holder(&self, is_fixed: bool) -> Option<(usize, &StyleComputed)> {
        self.page_boxes().find(|&(i, style)| {
            let holds_fixed = style.establishes_fixed_cb();
            if is_fixed { holds_fixed } else { style.position != POSITION_STATIC || i == ROOT && holds_fixed }
        })
    }

    /// Where the box that `node` counts from in the page starts in the window, in device pixels. `<html>` has no offsets, so
    /// what is around it does not count. A box out of the flow counts from what holds it, or else from the window.
    fn page_corner(&self, node: &Node) -> (f64, f64) {
        let i = if is_out_of_flow(node) {
            let is_fixed = node.computed.position == POSITION_FIXED;
            let Some(styles) = self.page_style.as_ref().map(|page| &page.styles) else { return (0., 0.) };
            let holds = |(i, s): (usize, &StyleComputed)| {
                // A filter on the root element of a document holds nothing (Filter Effects 1 §5).
                let for_fixed = if i == HTML { s.has_transform || !s.transform.is_identity() } else { s.establishes_fixed_cb() };
                s.display != DISPLAY_CONTENTS && (for_fixed || !is_fixed && s.position != POSITION_STATIC)
            };
            let Some(i) = styles.iter().enumerate().rposition(holds) else { return (0., 0.) };
            i
        } else {
            self.page_holder(false).map_or(0, |(i, _)| i)
        };
        let ((x, y), Some(id)) = (self.layout.page_box_origin(i), self.layout.page_box_id(i)) else { return (0., 0.) };
        let (_, place) = self.layout.placed(id);
        (x + place.0, y + place.1)
    }
}

/// `<html>`, `<body>` and `#root` in [`PageStyles`](crate::layout::PageStyles).
const HTML: usize = 0;
const BODY: usize = 1;
const ROOT: usize = 2;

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

fn placed_from(n: &Node) -> PlacedFrom {
    match n.computed.position {
        POSITION_ABSOLUTE => PlacedFrom::Absolute,
        POSITION_FIXED => PlacedFrom::Fixed,
        _ => PlacedFrom::Flow,
    }
}

fn is_layer(n: &Node) -> bool {
    n.element_state.contains(bake_css::ElementState::MODAL)
}

/// How far the first piece of a box in a paragraph starts from the left edge of all its pieces. The offsets count from there.
unsafe fn first_piece(node: *const Node) -> f32 {
    if !is_piece_of_a_line(&*node) {
        return 0.;
    }
    let mut root = node;
    while !(*root).applied.place.is_some() && !(*root).parent.is_null() {
        root = (*root).parent;
    }
    (*root).paragraph.as_ref().map_or(0., |paragraph| paragraph.first_piece(node))
}

/// A ring has the widths of a border, but takes no room.
fn borders(c: &StyleComputed) -> [f32; 4] {
    if c.border_is_ring {
        return [0.; 4];
    }
    [c.border_width_top, c.border_width_right, c.border_width_bottom, c.border_width_left]
}

unsafe fn client_box(n: &Node, frame: Frame) -> Frame {
    if is_piece_of_a_line(n) {
        return Frame::default();
    }
    let [top, right, bottom, left] = borders(&n.computed);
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
    use crate::doc::inline_text::ParagraphState;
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

    /// The layout can make a box smaller than its borders, when something is in it. Chromium 159.0.8154.6 says 0 for what is
    /// left inside.
    #[test]
    fn a_client_box_is_never_below_zero() {
        let mut doc = doc_with(
            ".block { display: block; width: 16px; height: 80px; }
             .low { width: 100%; height: 1px; border: solid red; border-width: 7px 0 4px 4px; }
             .text { width: 60px; } .slim { flex-direction: row; width: 1px; height: 20px; border: solid red; border-width: 4px 7px 4px 4px; }
             .kid { width: 5px; height: 6px; }",
        );
        unsafe {
            let root = doc.root;
            let boxes = [(Tag::View, "block", "low"), (Tag::Text, "text", "slim")].map(|(tag, around, class)| {
                let around = child(&mut doc, root, tag, around);
                let node = child(&mut doc, around, Tag::View, class);
                child(&mut doc, node, Tag::View, "kid");
                node
            });
            doc.commit(300., 200.);
            let client = boxes.map(|node| doc.offset_box(node).client);
            assert_eq!(client, [Frame { x: 4., y: 7., w: 12., h: 0. }, Frame { x: 4., y: 4., w: 0., h: 12. }]);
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

    /// Until the next commit a part keeps the place it has on the screen, also when it moves inside its text. It makes no
    /// difference whether someone asked before the move.
    #[test]
    fn a_part_that_moves_inside_its_text_has_its_old_place_until_the_next_commit() {
        for asked in [false, true] {
            let mut doc = doc_with(LINES);
            unsafe {
                let (_, spans) = paragraph(&mut doc, &[("", "abcdef"), ("", "abc abcdefgh")]);
                if asked {
                    assert_eq!(doc.offset_box(spans[1]).offset.x, 72.);
                }
                doc.insert_node(spans[0], spans[1], std::ptr::null_mut());
                assert_eq!(doc.offset_box(spans[1]).offset.x, 72., "asked before: {asked}");
            }
        }
    }

    /// A paragraph with a span for each class and text.
    unsafe fn paragraph(doc: &mut Doc<MockHostConfig>, spans: &[(&str, &str)]) -> (*mut Node, Vec<*mut Node>) {
        let root = doc.root;
        let p = child(doc, root, Tag::Text, "p");
        let nodes = spans.iter().map(|&(class, text)| {
            let node = child(doc, p, Tag::Text, class);
            doc.set_text(node, text);
            node
        });
        let nodes = nodes.collect();
        doc.commit(300., 200.);
        (p, nodes)
    }

    const LINES: &str = ".p { position: relative; width: 120px; font-size: 20px; line-height: 20px; } .wide { width: 250px; }
        .none { display: none; } .padded { padding-left: 24px; } .small { font-size: 10px; }";

    /// The spans are read one after another, and the last one must not cost more than the first.
    #[test]
    fn reading_every_span_goes_over_the_paragraph_once() {
        for count in [500, 1000, 2000] {
            let mut doc = doc_with(LINES);
            unsafe {
                let start = ParagraphState::pieces_read();
                let (p, spans) = paragraph(&mut doc, &vec![("", "abcd abcd abc "); count]);
                assert_eq!(ParagraphState::pieces_read(), start, "no reader, no work");
                let pieces = (*p).paragraph.as_ref().unwrap().layout.boxes.len();
                assert!((count..=2 * count).contains(&pieces), "{pieces}");
                for _ in 0..2 {
                    let moved = spans.iter().filter(|&&span| doc.offset_box(span).offset.x > (*span).applied.frame.unwrap().x);
                    assert!(moved.count() > count / 4);
                    assert_eq!(ParagraphState::pieces_read() - start, pieces, "{count} spans");
                }
                doc.commit(300., 200.);
                assert_eq!(ParagraphState::pieces_read() - start, pieces, "a frame after a reader does no work either");
            }
        }
    }

    /// What was read before a change must not come back after it: each page has the values of one built new.
    #[test]
    fn a_changed_paragraph_has_no_old_offsets() {
        type Change = unsafe fn(&mut Doc<MockHostConfig>, *mut Node, &mut Vec<*mut Node>);
        let changes: [(&str, Change, &str, &[(&str, &str)]); 7] = [
            ("text", |doc, _, s| unsafe { doc.set_text(s[0], "abcd") }, "p", &[("", "abcd"), ("", "abc abcdefgh"), ("", "ab abcdef")]),
            ("width", |doc, p, _| unsafe { doc.set_class_list(p, "p wide") }, "p wide", &[("", "abcdef"), ("", "abc abcdefgh"), ("", "ab abcdef")]),
            ("padding", |doc, _, s| unsafe { doc.set_class_list(s[1], "padded") }, "p", &[("", "abcdef"), ("padded", "abc abcdefgh"), ("", "ab abcdef")]),
            ("font", |doc, _, s| unsafe { doc.set_class_list(s[0], "small") }, "p", &[("small", "abcdef"), ("", "abc abcdefgh"), ("", "ab abcdef")]),
            ("hidden", |doc, _, s| unsafe { doc.set_class_list(s[0], "none") }, "p", &[("none", "abcdef"), ("", "abc abcdefgh"), ("", "ab abcdef")]),
            ("removed", |doc, p, s| unsafe { doc.remove_node(p, s.remove(0)) }, "p", &[("", "abc abcdefgh"), ("", "ab abcdef")]),
            ("moved", |doc, p, s| unsafe { doc.insert_node(p, s[2], s[0]); s.rotate_right(1) }, "p", &[("", "ab abcdef"), ("", "abcdef"), ("", "abc abcdefgh")]),
        ];
        for (what, change, class, like) in changes {
            let (mut doc, mut new) = (doc_with(LINES), doc_with(LINES));
            unsafe {
                let (p, mut spans) = paragraph(&mut doc, &[("", "abcdef"), ("", "abc abcdefgh"), ("", "ab abcdef")]);
                let read = |doc: &Doc<MockHostConfig>, spans: &[*mut Node]| {
                    spans.iter().map(|&span| doc.offset_box(span).offset).collect::<Vec<_>>()
                };
                let before = read(&doc, &spans);
                change(&mut doc, p, &mut spans);
                doc.commit(300., 200.);
                let (like_p, like_spans) = paragraph(&mut new, like);
                new.set_class_list(like_p, class);
                new.commit(300., 200.);
                assert_eq!(read(&doc, &spans), read(&new, &like_spans), "{what}");
                assert_ne!(read(&doc, &spans), before, "{what}");
            }
        }
    }

    /// The box around the paragraph gets another width, which changes no style of the paragraph.
    #[test]
    fn a_narrower_line_has_no_old_offsets() {
        let css = ".p { position: relative; font-size: 20px; line-height: 20px; } .wide { width: 250px; } .slim { width: 120px; }";
        let mut doc = doc_with(css);
        unsafe {
            let root = doc.root;
            let around = child(&mut doc, root, Tag::View, "wide");
            let p = child(&mut doc, around, Tag::Text, "p");
            let spans = ["abcdef", "abc abcdefgh"].map(|text| {
                let node = child(&mut doc, p, Tag::Text, "");
                doc.set_text(node, text);
                node
            });
            let mut read = |class: &str| {
                doc.set_class_list(around, class);
                doc.commit(300., 200.);
                spans.map(|span| doc.offset_box(span).offset.x)
            };
            assert_eq!([read("wide"), read("slim"), read("wide")], [[0., 72.]; 3]);
        }
    }

    /// Chromium 159.0.8154.6: letters from right to left split a box within one line. The piece at the left counts.
    #[test]
    fn a_text_in_two_directions_counts_from_its_left_piece() {
        let mut doc = doc_with(".p { position: relative; width: 250px; font-size: 20px; line-height: 20px; }");
        unsafe {
            let (_, spans) = paragraph(&mut doc, &[("", "ab \u{5d0}\u{5d1}"), ("", "\u{5d2}\u{5d3} cd")]);
            let boxes: Vec<_> = spans.iter().map(|&span| doc.offset_box(span).offset).map(|o| (o.x, o.w)).collect();
            assert_eq!(boxes, [(0., 84.), (36., 84.)]);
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
                assert_eq!(place(fixed), (none, 6., 15.));
            }
        }
    }

    /// What has no box cannot hold another one, so a position on such a `body` changes nothing.
    #[test]
    fn a_body_without_a_box_holds_nothing() {
        let places = ["", "position: relative;"].map(|position| {
            let mut doc = doc_with(&format!(
                "body {{ display: contents; {position} }} #root {{ border: 4px solid red; margin: 2px 0 0 5px; }}
                 .box {{ width: 20px; height: 10px; }} .away {{ position: absolute; left: 5px; top: 6px; }}",
            ));
            unsafe {
                let root = doc.root;
                let nodes = ["box", "box away"].map(|class| child(&mut doc, root, Tag::View, class));
                doc.commit(320., 480.);
                nodes.map(|node| doc.offset_box(node).offset).map(|o| (o.x, o.y))
            }
        });
        assert_eq!(places, [[(9., 6.), (5., 6.)]; 2]);
    }

    /// The root node stands for the page. It has its size, but no `offsetParent` and no offsets.
    #[test]
    fn the_root_has_no_offset_parent() {
        let mut doc = doc_with("body { margin: 8px; }");
        unsafe {
            doc.commit(320., 480.);
            let b = doc.offset_box(doc.root);
            assert_eq!((b.parent, b.offset), (std::ptr::null_mut(), Frame { x: 0., y: 0., w: 320., h: 480. }));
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
