//! How wide the boxes around a container are for its `@container` condition.
//!
//! What is in a container does not count for the boxes around it (CSS Containment 3 §3.2). The layout counts it, and it puts
//! the items of a flex `<Text>` below each other. So the widths here go from the outside in, as CSS has them.
use super::offsets::{box_around, is_out_of_flow, is_piece_of_a_line};
use super::query_container::{edges, grows, has_tracks, is_container, is_inline_block, is_row, part_size};
use super::*;
use crate::doc::restyle::has_items;
use crate::sticky::dim_px;
use std::collections::HashMap;

/// The widths that one pass over the containers has found, by box, and the host that measures texts for them.
pub(super) struct Rooms<'h, H> {
    found: HashMap<*const Node, f32>,
    host: &'h mut H,
}

impl<'h, H: NativeHostConfig> Rooms<'h, H> {
    pub(super) fn new(host: &'h mut H) -> Self {
        Self { found: HashMap::new(), host }
    }
}

/// The lines of a box that nothing breaks but itself.
#[derive(Default)]
struct Lines {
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

    unsafe fn find_room(&mut self, n: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> f32 {
        let laid_out = self.layout.content_size(n.layout_id).0;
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
            let content = if fits { self.content_width(n, rooms) } else { None };
            return match content {
                Some(content) => content.min(most),
                None if in_paragraph => part_size(s, most, None, None).0,
                None => laid_out,
            };
        }
        let is_item = has_items(around.computed.display);
        let fills = if is_item { !is_row(around) || grows(s) } else { !is_inline_block(s) };
        let in_line = !is_item && (around.kind.is_text_host() || is_inline_block(s));
        let room = self.room_in(around, rooms);
        let moved = (room - self.layout.content_size(around.layout_id).0).abs() > 0.01 && !has_tracks(around);
        if fills {
            return if in_line || moved { part_size(s, room, None, None).0 } else { laid_out };
        }
        if s.width != Dim::Auto || s.flex_basis != Dim::Auto {
            return if in_line || moved { part_size(s, room, Some(0.), None).0 } else { laid_out };
        }
        let Some(content) = self.content_width(n, rooms) else {
            return if in_line { part_size(s, room, Some(0.), None).0 } else { laid_out };
        };
        let most = room - dim_px(s.margin_left, room) - dim_px(s.margin_right, room) - edges(s, room).0;
        let (w, _) = part_size(s, room, Some(content.min(most)), None);
        // The layout can have made an item narrower to fit its row.
        if in_line { w } else { w.min(laid_out) }
    }

    /// The width of what is in `n` on lines that do not wrap, without what is in a container. `None` when only a layout
    /// can tell.
    unsafe fn content_width(&mut self, n: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
        if has_tracks(n) {
            return None;
        }
        let mut lines = Lines::default();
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
            if !matches!(c.kind, Tag::View | Tag::Text) {
                return None;
            }
            let has_box = c.computed.display != DISPLAY_CONTENTS;
            if has_box && has_items(of.computed.display) {
                let is_run = is_text_run(c);
                if is_run && c.text.as_deref().is_none_or(|text| text.trim().is_empty()) {
                    continue;
                }
                let w = if is_run { self.content_width(c, rooms) } else { self.outer_width(c, rooms) }?;
                if !is_row(of) {
                    lines.end();
                } else if lines.items > 0 {
                    lines.line += of.computed.column_gap.or(of.computed.gap).unwrap_or(0.).max(0.);
                }
                lines.line += w;
                lines.items += 1;
            } else if !has_box || is_text_run(c) || is_piece_of_a_line(c) {
                if has_box {
                    lines.line += edges(&c.computed, 0.).0 + margins(&c.computed);
                }
                self.add_content(c, of, lines, rooms)?;
            } else if is_inline_block(&c.computed) {
                let space = if lines.space && lines.line > 0. { self.text_width(of, " ", rooms) } else { 0. };
                lines.line += space + self.outer_width(c, rooms)?;
                lines.space = false;
            } else {
                lines.end();
                lines.line = self.outer_width(c, rooms)?;
                lines.end();
            }
        }
        Some(())
    }

    unsafe fn outer_width(&mut self, n: &Node, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<f32> {
        let s = &n.computed;
        let content = match s.width {
            Dim::Percent(_) => return None,
            Dim::Auto if !is_container(n) => self.content_width(n, rooms)?,
            _ => 0.,
        };
        Some(part_size(s, 0., Some(content), None).0 + edges(s, 0.).0 + margins(s))
    }

    unsafe fn add_text(&mut self, n: &Node, lines: &mut Lines, rooms: &mut Rooms<impl NativeHostConfig>) {
        let Some(text) = n.text.as_deref() else { return };
        let text = apply_text_transform(text, n.computed.inherited.text_transform);
        let white_space = n.computed.inherited.white_space;
        let (collapses, breaks) = (matches!(white_space, 0 | 1 | 4), white_space >= 2);
        for (i, line) in text.split(|c| breaks && c == '\n').enumerate() {
            if i > 0 {
                lines.end();
            }
            if !collapses {
                lines.line += self.text_width(n, line, rooms);
                continue;
            }
            let words = line.split_ascii_whitespace().collect::<Vec<_>>().join(" ");
            let space = |end: Option<char>| end.is_some_and(|c| c.is_ascii_whitespace());
            lines.space |= space(line.chars().next());
            if words.is_empty() {
                continue;
            }
            let front = if lines.space && lines.line > 0. { " " } else { "" };
            lines.line += self.text_width(n, &format!("{front}{words}"), rooms);
            lines.space = space(line.chars().next_back());
        }
    }

    unsafe fn text_width(&mut self, n: &Node, text: &str, rooms: &mut Rooms<impl NativeHostConfig>) -> f32 {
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
            dpr: if self.dpr > 0. && self.dpr.is_finite() { self.dpr } else { 1. },
        };
        inline_text::measure_inline_str(n, text, false, &mut metrics, self.styled_measure)
    }
}

fn margins(s: &StyleComputed) -> f32 {
    dim_px(s.margin_left, 0.) + dim_px(s.margin_right, 0.)
}
