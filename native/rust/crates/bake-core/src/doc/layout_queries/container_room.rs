//! How wide the boxes around a container are for its `@container` condition.
//!
//! What is in a container does not count for the boxes around it (CSS Containment 3 §3.2). The layout counts it, and it puts
//! the items of a flex `<Text>` below each other. So the widths here go from the outside in, as CSS has them.
use super::offsets::{box_around, is_out_of_flow, is_piece_of_a_line};
use super::query_container::{edges, grows, has_tracks, is_container, is_inline_block, is_row, part_size};
use super::*;
use crate::doc::restyle::has_items;
use crate::sticky::dim_px;
use bake_services::fast_hash::{FastMap, FastSet};

/// The widths that one pass over the containers has found, by box, and the host that measures texts for them.
pub(super) struct Rooms<'h, H> {
    found: FastMap<*const Node, f32>,
    /// The grids and rows whose items have their widths in `items`.
    pub(super) grids: FastSet<*const Node>,
    pub(super) items: FastMap<*const Node, f32>,
    /// Whether the layout has the widths in a grid or a row as they are without what is in the containers.
    pub(super) laid_out_grids: FastMap<*const Node, bool>,
    /// The box that was asked last, with its room and the content box that the layout gave it. The next container is often
    /// in the same one.
    last: Option<(*const Node, f32, (f32, f32))>,
    host: &'h mut H,
}

impl<'h, H: NativeHostConfig> Rooms<'h, H> {
    pub(super) fn new(host: &'h mut H) -> Self {
        Self { found: FastMap::default(), grids: FastSet::default(), items: FastMap::default(), laid_out_grids: FastMap::default(), last: None, host }
    }
}

/// The lines of a box: each as long as it can be, or `narrow`, with a break wherever one can be.
#[derive(Default)]
struct Lines {
    narrow: bool,
    widest: f32,
    line: f32,
    /// A space at the end, which counts when something follows.
    space: bool,
    items: usize,
}

impl Lines {
    fn end(&mut self) {
        self.widest = self.widest.max(self.line);
        (self.line, self.space) = (0., false);
    }
}

impl DocCore {
    /// The `own` style of `node` or what is in it changed, and the widths of the containers beside it can be others. The
    /// layout has no box for the parts of a paragraph. For a box around one it is the content that changed.
    pub(in crate::doc) unsafe fn forget_widths_around(&mut self, mut node: *const Node, mut own: bool) {
        while !node.is_null() && !self.layout.forget_widths_around((*node).layout_id, own) {
            (node, own) = ((*node).parent, false);
        }
    }

    /// The width of the content box of `n`, a box around a container.
    pub(super) unsafe fn room_in(&mut self, n: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> f32 {
        // The container around has its answer already.
        if is_container(n) && let Some((w, _)) = n.container_size {
            return w;
        }
        if let Some(&room) = rooms.found.get(&(n as *const Node)) {
            return room;
        }
        let room = self.find_room(n, rooms);
        rooms.found.insert(n, room);
        room
    }

    /// The room in `around`, a box around a container, and the content box that the layout gave it.
    pub(super) unsafe fn room_around(&mut self, around: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> (f32, (f32, f32)) {
        if let Some((_, room, laid_out)) = rooms.last.filter(|(n, ..)| std::ptr::eq(*n, around)) {
            debug_assert_eq!((room, laid_out), self.room_now(around, rooms), "the box around the container before");
            return (room, laid_out);
        }
        let (room, laid_out) = (self.room_in(around, rooms), self.laid_out(around));
        rooms.last = Some((around, room, laid_out));
        (room, laid_out)
    }

    /// The same as a pass finds that remembers nothing yet. Only builds with debug assertions ask.
    unsafe fn room_now(&mut self, around: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> (f32, (f32, f32)) {
        let asked = self.text_widths.asked;
        let room = self.room_in(around, &mut Rooms::new(&mut *rooms.host));
        self.text_widths.asked = asked;
        (room, self.laid_out(around))
    }

    /// The content box that the layout gave `n`. What is in the root of a page is in the inmost of `html`, `body` and `#root`.
    pub(super) fn laid_out(&self, n: &Node) -> (f32, f32) {
        self.layout.content_size(self.layout.child_box(n.layout_id))
    }

    unsafe fn find_room(&mut self, n: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> f32 {
        let laid_out = self.laid_out(n).0;
        let Some(around) = box_around(n).filter(|_| !n.is_root) else { return laid_out };
        if is_piece_of_a_line(n) {
            return self.room_in(around, rooms);
        }
        let s = &n.computed;
        if is_out_of_flow(n) {
            let fits = s.width == Dim::Auto && (s.left == Dim::Auto || s.right == Dim::Auto);
            // The layout knows no size of a box inside a paragraph.
            let in_paragraph = n.parent.as_ref().is_some_and(|p| p.paragraph.as_ref().is_some_and(|p| !p.plain));
            let most = if in_paragraph { self.room_in(around, rooms) } else { laid_out };
            let content = if fits { self.fitting_width(n, most, rooms) } else { None };
            return match content {
                Some(content) => content,
                None if in_paragraph => part_size(s, most, None, None).0,
                None => laid_out,
            };
        }
        let is_item = has_items(around.computed.display);
        let fills = if is_item { !is_row(around) || grows(s) } else { !is_inline_block(s) };
        let in_line = !is_item && (around.kind.is_text_host() || is_inline_block(s));
        if let Some(width) = self.width_as_item(n, around, rooms) {
            return width;
        }
        let room = self.room_in(around, rooms);
        let moved = (room - self.laid_out(around).0).abs() > 0.01 && !has_tracks(around);
        if fills {
            return if in_line || moved { part_size(s, room, None, None).0 } else { laid_out };
        }
        if s.width != Dim::Auto || s.flex_basis != Dim::Auto {
            if !in_line && !moved {
                return laid_out;
            }
            return part_size(s, room, Some(0.), None).0;
        }
        let most = room - dim_px(s.margin_left, room) - dim_px(s.margin_right, room) - edges(s, room).0;
        let Some(content) = self.fitting_width(n, most, rooms) else {
            return if in_line && around.kind.is_text_host() { part_size(s, room, Some(0.), None).0 } else { laid_out };
        };
        let (w, _) = part_size(s, room, Some(content), None);
        // The layout can have made an item narrower to fit its row.
        if in_line { w } else { w.min(laid_out) }
    }

    /// The width of a box that is as wide as its content: no wider than `most`, unless a word is.
    unsafe fn fitting_width(&mut self, n: &Node, most: f32, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
        let whole = self.content_width(n, false, rooms)?;
        Some(if whole <= most { whole } else { self.content_width(n, true, rooms)?.max(most) })
    }

    /// The width of what is in `n` on lines that do not wrap, or that wrap wherever they can (`narrow`), without what is in
    /// a container. `None` when only a layout can tell.
    pub(super) unsafe fn content_width(&mut self, n: &Node, narrow: bool, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
        if n.computed.display == DISPLAY_GRID {
            return self.grid_width(n, narrow, rooms);
        }
        // The layout has measured the parts of a paragraph already, also what is in the containers in it.
        if !holds_container(n)
            && let Some(width) = inline_text::whole_width(n, narrow)
        {
            return Some(width);
        }
        let mut lines = Lines { narrow, ..Default::default() };
        self.add_content(n, n, &mut lines, rooms)?;
        lines.end();
        Some(lines.widest)
    }

    /// Adds the children of `n` to the lines of `of`, which is `n` or a box around it.
    unsafe fn add_content(&mut self, n: &Node, of: &Node, lines: &mut Lines, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<()> {
        self.add_text(n, lines, rooms);
        for &child in &n.children {
            let c = &*child;
            if c.computed.display == DISPLAY_NONE || is_out_of_flow(c) {
                continue;
            }
            if sized_by_the_layout(c) {
                return None;
            }
            let has_box = c.computed.display != DISPLAY_CONTENTS;
            if has_box && has_items(of.computed.display) {
                if is_text_run(c) && c.text.as_deref().is_none_or(|text| text.trim().is_empty()) {
                    continue;
                }
                let w = self.item_width(c, lines.narrow, rooms)?;
                if !is_row(of) || lines.narrow && of.computed.flex_wrap != 0 {
                    lines.end();
                } else if lines.items > 0 {
                    lines.line += of.computed.column_gap.or(of.computed.gap).unwrap_or(0.).max(0.);
                }
                lines.line += w;
                lines.items += 1;
            } else if !has_box || is_text_run(c) || is_piece_of_a_line(c) {
                let (front, back) = if has_box { sides(&c.computed) } else { (0., 0.) };
                lines.line += front;
                self.add_content(c, of, lines, rooms)?;
                lines.line += back;
            } else if is_inline_block(&c.computed) {
                let breaks = lines.narrow && wraps(n);
                if breaks {
                    lines.end();
                }
                let space = if lines.space && lines.line > 0. { self.text_width(of, " ", true, rooms) } else { 0. };
                lines.line += space + self.outer_width(c, lines.narrow, rooms)?;
                lines.space = false;
                if breaks {
                    lines.end();
                }
            } else {
                lines.end();
                lines.line = self.outer_width(c, lines.narrow, rooms)?;
                lines.end();
            }
        }
        Some(())
    }

    /// The width of an item of a flex or grid container with its sides.
    pub(super) unsafe fn item_width(&mut self, n: &Node, narrow: bool, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
        if is_text_run(n) { self.content_width(n, narrow, rooms) } else { self.outer_width(n, narrow, rooms) }
    }

    unsafe fn outer_width(&mut self, n: &Node, narrow: bool, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
        // A width in percent of a box that is as wide as its content counts as none (CSS Sizing 3 §5.2.1).
        let auto = matches!(n.computed.width, Dim::Percent(_)).then(|| StyleComputed { width: Dim::Auto, ..n.computed.clone() });
        let s = auto.as_ref().unwrap_or(&n.computed);
        let contained = is_container(n);
        if contained {
            self.layout.leave_out(n.layout_id);
        }
        let content = match s.width {
            Dim::Auto if !contained => self.content_width(n, narrow, rooms)?,
            _ => 0.,
        };
        let (front, back) = sides(s);
        Some(part_size(s, 0., Some(content), None).0 + front + back)
    }

    unsafe fn add_text(&mut self, n: &Node, lines: &mut Lines, rooms: &mut Rooms<impl NativeHostConfig>) {
        let Some(text) = n.text.as_deref() else { return };
        let text = apply_text_transform(text, n.computed.inherited.text_transform);
        let white_space = n.computed.inherited.white_space;
        let (collapses, breaks) = (matches!(white_space, 0 | 1 | 4), white_space >= 2);
        let space = |end: Option<char>| end.is_some_and(|c| c.is_ascii_whitespace());
        for (i, line) in text.split(|c| breaks && c == '\n').enumerate() {
            if i > 0 {
                lines.end();
            }
            if lines.narrow && wraps(n) {
                let breaks_all = n.computed.inherited.word_break == 1 || n.computed.inherited.overflow_wrap == 2;
                if breaks_all || space(line.chars().next()) {
                    lines.end();
                }
                for (i, word) in text::min_content_tokens(line, breaks_all, n.computed.inherited.word_break == 2).into_iter().enumerate() {
                    if i > 0 {
                        lines.end();
                    }
                    lines.line += self.text_width(n, word, true, rooms);
                }
                if breaks_all || space(line.chars().next_back()) {
                    lines.end();
                }
                continue;
            }
            if !collapses {
                lines.line += self.text_width(n, line, false, rooms);
                continue;
            }
            let words = line.split_ascii_whitespace().collect::<Vec<_>>().join(" ");
            lines.space |= space(line.chars().next());
            if words.is_empty() {
                continue;
            }
            let front = if lines.space && lines.line > 0. { " " } else { "" };
            lines.line += self.text_width(n, &format!("{front}{words}"), false, rooms);
            lines.space = space(line.chars().next_back());
        }
    }

    unsafe fn text_width(&mut self, n: &Node, text: &str, narrow: bool, rooms: &mut Rooms<impl NativeHostConfig>) -> f32 {
        let dpr = if self.dpr > 0. && self.dpr.is_finite() { self.dpr } else { 1. };
        let mut metrics = measurement::Measurement {
            hooks: self.hooks,
            run_advances: self.run_advances,
            word_advances: self.word_advances,
            host: &mut *rooms.host,
            cache: &mut self.text_cache,
            char_advances: self.char_advances,
            fonts: &self.fonts,
            signs: &mut self.signs,
            kerning: &mut self.kerning,
            dpr,
        };
        // The layout measures a word as one line and a text with its own limit. Asked in the same way, its answer is known.
        let lines = if narrow { 1 } else { n.shared_line_limit.unwrap_or(n.computed.number_of_lines) };
        let lines = if n.computed.inherited.white_space == 1 { 1 } else { lines };
        let styled = self.styled_measure;
        self.text_widths.of(n, text, dpr, || inline_text::measure_inline_str(n, text, lines, false, &mut metrics, styled))
    }
}

/// Whether only the layout knows how wide `n` is: a picture, a field, a list.
pub(super) fn sized_by_the_layout(n: &Node) -> bool {
    !matches!(n.kind, Tag::View | Tag::Text) && !is_container(n) && !matches!(n.computed.width, Dim::Point(_))
}

unsafe fn holds_container(n: &Node) -> bool {
    n.children.iter().any(|&child| is_container(&*child) || holds_container(&*child))
}

/// Whether the text of `n` can wrap.
fn wraps(n: &Node) -> bool {
    !matches!(n.computed.inherited.white_space, 1 | 2)
}

/// What the margin, the border and the padding of a box take in front of its content and behind it.
fn sides(s: &StyleComputed) -> (f32, f32) {
    let border = |w: f32| if s.border_is_ring { 0. } else { w };
    (
        dim_px(s.margin_left, 0.) + border(s.border_width_left) + dim_px(s.padding_left, 0.),
        dim_px(s.margin_right, 0.) + border(s.border_width_right) + dim_px(s.padding_right, 0.),
    )
}
