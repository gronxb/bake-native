//! Places a laid-out paragraph: child frames, hit boxes, and the inline items and runs the host
//! draws. The last result stays on the paragraph, so the next one is written over it and the host
//! is called only for a difference.
use super::*;
use bake_host::paint::{INLINE_TEXT, PaintItem};

/// Where one inline box ended up, by index into `ParagraphState::boxes`.
#[derive(Clone, Copy, Default)]
pub(super) struct SpanBox {
    bounds: Option<Frame>,
    line: usize,
    /// Lines the box is on (0: not placed).
    pub(super) lines: u8,
}

#[cfg(test)]
thread_local! {
    /// The pieces that [`ParagraphState::first_piece`] has gone over.
    static PIECES_READ: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// The boxes whose first piece does not start at their left edge, and how far it is from there.
pub(super) struct FirstPieces(std::collections::HashMap<*const Node, f32>);

/// What a placement or a visual refresh changed for the host.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(in crate::doc) struct HostChanges {
    /// The inline paint items differ from the ones the host has.
    pub(in crate::doc) paint: bool,
    /// The text runs must be sent again.
    pub(in crate::doc) runs: bool,
}

/// Writes a list over its previous content and notes any difference.
pub(super) struct Rewrite<'a, T> {
    list: &'a mut Vec<T>,
    at: usize,
    changed: bool,
}

impl<'a, T: PartialEq> Rewrite<'a, T> {
    pub(super) fn new(list: &'a mut Vec<T>) -> Self {
        Rewrite { list, at: 0, changed: false }
    }

    pub(super) fn push(&mut self, value: T) {
        match self.list.get_mut(self.at) {
            Some(slot) if *slot == value => {}
            Some(slot) => {
                *slot = value;
                self.changed = true;
            }
            None => {
                self.list.push(value);
                self.changed = true;
            }
        }
        self.at += 1;
    }

    /// Drops what is left of the previous content. True when the list is not what it was.
    pub(super) fn finish(self) -> bool {
        let shorter = self.at < self.list.len();
        self.list.truncate(self.at);
        self.changed || shorter
    }
}

unsafe fn run_paint(n: &Node, root: *const Node) -> RunPaint {
    let op = boxes::effective_span_opacity(n as *const Node, root);
    RunPaint {
        argb: boxes::scale_argb_alpha(n.computed.inherited.color, op),
        synthesis: inherited_font_synthesis(n),
    }
}

/// Makes `list` the CSS list of `families`, in the same storage.
fn write_family_list(list: &mut String, families: &[String]) {
    if list.split(", ").eq(families.iter().map(String::as_str)) {
        return;
    }
    list.clear();
    for (i, family) in families.iter().enumerate() {
        if i > 0 {
            list.push_str(", ");
        }
        list.push_str(family);
    }
}

fn text_item(f: &PaintFragment, node_id: [u32; 2], [top, left]: [f32; 2]) -> PaintItem {
    PaintItem {
        tag: INLINE_TEXT,
        flags: (f.run as u32 & 0xFFFF) | (u32::from(f.rtl) << 16) | (u32::from(f.is_ellipsis) << 17),
        node_id,
        xywh: [left + f.frame.x, top + f.frame.y, f.frame.w, f.frame.h],
        payload: [
            (top + f.baseline).to_bits(),
            f.ascent.to_bits(),
            f.descent.to_bits(),
            f.utf8_start,
            f.utf8_end,
            f.utf16_start,
            f.utf16_end,
            f.line,
        ],
    }
}

impl ParagraphState {
    /// How far the first piece of a box starts from the left edge of all its pieces, zero for what is no box in here. A
    /// text that goes on in the next line often starts further right. The first read after a placement goes over the
    /// pieces once for all boxes.
    pub(in crate::doc) fn first_piece(&self, node: *const Node) -> f32 {
        let all = self.first_pieces.get_or_init(|| {
            // Where the first piece of each box starts, and its left edge. The pieces of a box are in the order of its lines.
            let mut edges = vec![(None, f64::INFINITY); self.boxes.len()];
            for piece in &self.layout.boxes {
                #[cfg(test)]
                PIECES_READ.with(|count| count.set(count.get() + 1));
                let (first, left) = &mut edges[piece.inline_box];
                first.get_or_insert(piece.x);
                *left = left.min(piece.x);
            }
            let moved = self.boxes.iter().zip(edges).filter_map(|(&(node, _), (first, left))| {
                first.filter(|&first| first > left).map(|first| (node.cast_const(), (first - left) as f32))
            });
            Box::new(FirstPieces(moved.collect()))
        });
        all.0.get(&node).copied().unwrap_or(0.)
    }

    #[cfg(test)]
    pub(in crate::doc) fn pieces_read() -> usize {
        PIECES_READ.get()
    }

    /// Takes over what the host has, and the storage, from the state this one replaces.
    pub(super) fn adopt(&mut self, mut old: ParagraphState) {
        self.other_words = old.other_words || !self.says_the_same(&old);
        old.hits.clear();
        old.paint.clear();
        old.spans.clear();
        self.hits = old.hits;
        self.paint = old.paint;
        self.spans = old.spans;
        self.box_order = old.box_order;
        self.box_paint = old.box_paint;
        self.text_paint = old.text_paint;
        self.run_paints = old.run_paints;
        self.run_families = old.run_families;
        self.block_font_family = old.block_font_family;
        self.ellipsis_paint = old.ellipsis_paint;
        self.plain = old.plain;
    }

    /// Whether the host has the runs. A paragraph that only layout has asked is not there.
    pub(in crate::doc) fn is_sent(&self) -> bool {
        !self.run_paints.is_empty()
    }

    /// Whether the host would draw the words of the runs as those of `old`. Only the layout knows which spaces between two
    /// boxes stay, so another `display` can change the words while no text changes.
    fn says_the_same(&self, old: &ParagraphState) -> bool {
        self.joined_runs == old.joined_runs && self.runs.iter().map(|run| &run.text).eq(old.runs.iter().map(|run| &run.text))
    }

    /// Whether what the host has of the runs is out of date: their words, a color, an opacity,
    /// `font-synthesis` or the ellipsis.
    unsafe fn sync_runs(&mut self, root: *const Node) -> bool {
        let ellipsis = self.has_ellipsis.then(|| RunPaint {
            argb: (*root).computed.inherited.color,
            synthesis: inherited_font_synthesis(root),
        });
        let mut changed = std::mem::take(&mut self.other_words)
            || self.run_paints.len() != self.runs.len()
            || self.ellipsis_paint != ellipsis;
        self.ellipsis_paint = ellipsis;
        if ellipsis.is_some() {
            write_family_list(&mut self.block_font_family, text_measure::node_font_families(&*root));
        }
        self.run_paints.resize(self.runs.len(), RunPaint::default());
        for (i, (slot, run)) in self.run_paints.iter_mut().zip(&self.runs).enumerate() {
            let next = run_paint(&*run.node, root);
            changed |= *slot != next;
            *slot = next;
            // One family is read from the node. Only a longer list needs a string of its own.
            let families = text_measure::node_font_families(&*run.node);
            if families.len() > 1 {
                if self.run_families.len() <= i {
                    self.run_families.resize_with(i + 1, String::new);
                }
                write_family_list(&mut self.run_families[i], families);
            }
        }
        changed
    }

    /// Whether a box that is painted came or went since a joined word was measured: the word has another width then.
    pub(in crate::doc) unsafe fn joined_word_is_stale(&self, ptr: *const Node) -> bool {
        self.joined_edge && self.measured_apart != boxes::any_child_has_inline_box_paint(self, ptr)
    }

    /// Writes the inline items of the paragraph. True when the host has other ones.
    /// The host draws the lines the core made room for and breaks none itself: it could make more of them.
    /// But it shapes each piece on its own, so a word of a joined script with an edge of two texts in it
    /// would fall apart. Such a paragraph has no items unless a box or a sign needs them: the host draws
    /// its runs as one text then.
    unsafe fn sync_paint(
        &mut self,
        ptr: *mut Node,
        frame_w: f32,
        [top, _, _, left]: [f32; 4],
        text_corner: [f32; 2],
    ) -> bool {
        let mut needs_items = self.has_ellipsis || !self.joined_edge;
        let mut changed;
        if boxes::any_child_has_inline_box_paint(self, ptr) {
            if self.box_order.len() != self.layout.boxes.len() {
                let fragments = &self.layout.boxes;
                self.box_order.clear();
                self.box_order.extend(0..fragments.len());
                self.box_order.sort_by_key(|&i| (fragments[i].inline_box, fragments[i].line));
            }
            let mut box_paint = std::mem::take(&mut self.box_paint);
            let mut out = Rewrite::new(&mut box_paint);
            let has_geometry = boxes::collect_inline_box_paint_into(self, ptr, frame_w, top, left, &mut out);
            changed = out.finish();
            self.box_paint = box_paint;
            needs_items |= has_geometry || !self.box_paint.is_empty();
        } else {
            changed = !self.box_paint.is_empty();
            self.box_paint.clear();
        }
        if !needs_items {
            self.text_paint.clear();
            return std::mem::take(&mut (*ptr).inline_items) != 0;
        }
        let id = crate::layout::host_node_id((*ptr).layout_id).bits();
        let mut out = Rewrite::new(&mut self.text_paint);
        for f in &self.paint {
            out.push(text_item(f, [id as u32, (id >> 32) as u32], text_corner));
        }
        changed |= out.finish();
        let boxes: usize = self.box_paint.iter().map(InlineBoxPaint::item_count).sum();
        (*ptr).inline_items = (boxes + self.text_paint.len()) as u32;
        changed
    }

    unsafe fn sync_host(
        &mut self,
        ptr: *mut Node,
        frame_w: f32,
        insets: [f32; 4],
        text_corner: [f32; 2],
    ) -> HostChanges {
        let had = (*ptr).inline_items != 0;
        let paint = self.sync_paint(ptr, frame_w, insets, text_corner);
        let runs = self.sync_runs(ptr);
        HostChanges { paint, runs: runs || (!had && (*ptr).inline_items != 0) }
    }
}

/// Where the pieces of text are counted from, as `[top, left]` in the exact frame. A host that draws in snapped frames
/// gets them from the content box: it adds the insets it has when it draws, so a paragraph that moves by a fraction of
/// a pixel needs only its new insets.
fn text_corner<H: NativeHostConfig>([top, _, _, left]: [f32; 4]) -> [f32; 2] {
    if H::DRAWS_IN_SNAPPED_FRAMES { [0.; 2] } else { [top, left] }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Updates paint and run colors after a visual change of a paragraph or its inline spans,
    /// without shaping or layout.
    pub(in crate::doc) unsafe fn refresh_paragraph_visuals(&mut self, ptr: *mut Node, frame: Frame) -> HostChanges {
        let insets = self.text_insets(ptr);
        let p = (*ptr).paragraph.as_mut().unwrap();
        let changes = p.sync_host(ptr, frame.w, insets, text_corner::<H>(insets));
        for &(child, _) in &p.boxes {
            (*child).dirty = 0;
        }
        changes
    }

    /// Lays out and places a paragraph's inline boxes and fragments.
    pub(in crate::doc) unsafe fn place_paragraph(
        &mut self,
        ptr: *mut Node,
        frame: Frame,
        stats: &mut CommitStats,
    ) -> HostChanges {
        let insets = self.text_insets(ptr);
        let [top, right, _, left] = insets;
        let width = narrow_text::line_width(&*ptr, (frame.w - left - right).max(0.));
        let styled = self.styled_measure;
        let font = self.styled_font_metrics;
        layout(
            ptr,
            MeasureWidth::Definite(width),
            &mut self.measurement(),
            styled,
            font,
        );
        let p = (*ptr).paragraph.as_mut().unwrap();
        if !p.positioned {
            p.position();
            // Relative positioning moves the fragment and its descendants
            // together after line breaking, leaving the next run in flow.
            let shift = |mut node: *mut Node| {
                let (mut x, mut y) = (0., 0.);
                while node != ptr {
                    let (dx, dy) = geometry::offset(&(*node).computed, width);
                    x += dx;
                    y += dy;
                    node = (*node).parent;
                }
                (x, y)
            };
            for f in &mut p.layout.boxes {
                let (x, y) = shift(p.boxes[f.inline_box].0);
                f.x += x;
                f.y += y;
            }
            for f in &mut p.paint {
                let (x, y) = shift(p.runs[f.run].node);
                f.frame.x += x as f32;
                f.frame.y += y as f32;
                f.baseline += y as f32;
            }
            let (hooks, own) = (self.hooks, self.ellipsis_width);
            let mut m = self.measurement();
            p.has_ellipsis =
                ellipsis::apply_paragraph_ellipsis(p, ptr, width, &hooks, &mut m, styled, font, own);
        }
        p.first_pieces.take();
        p.hits.clear();
        p.box_order.clear();
        p.spans.clear();
        p.spans.resize(p.boxes.len(), SpanBox::default());
        for f in &p.layout.boxes {
            let child = &*p.boxes[f.inline_box].0;
            let mut rect = Frame {
                x: left + f.x as f32,
                y: top + f.y as f32,
                w: f.width as f32,
                h: f.height as f32,
            };
            if (*ptr).computed.text_overflow == 1 {
                rect.w = rect.w.min((left + width - rect.x).max(0.));
            }
            if (*ptr).computed.number_of_lines > 0 {
                let line = p.layout.lines[f.line];
                rect.y = top + line.top as f32;
                rect.h = line.height as f32;
            }
            if !is_text_run(child)
                && !child.computed.is_hidden()
                && !matches!(child.computed.inherited.pointer_events, 1 | 2)
            {
                p.hits.push((f.inline_box, child.layout_id, rect));
            }
            // Bidi text can split a box within a line. Its fragments come line by line.
            let span = &mut p.spans[f.inline_box];
            if span.lines == 0 || span.line != f.line {
                span.line = f.line;
                span.lines = span.lines.saturating_add(1);
            }
            span.bounds = Some(union(span.bounds, rect));
        }
        let changes = p.sync_host(ptr, frame.w, insets, text_corner::<H>(insets));
        for i in (0..p.boxes.len()).rev() {
            let (child, parent) = p.boxes[i];
            let mut rect = p.spans[i].bounds.unwrap_or_default();
            if let Some(parent) = parent {
                let origin = p.spans[parent].bounds.unwrap_or_default();
                rect.x -= origin.x;
                rect.y -= origin.y;
            }
            stats.host_calls += self.detach_view(child) + self.clear_sticky(child);
            let changed = (*child).applied.frame != Some(rect);
            self.note_layout_box((*child).handlers, changed, changed);
            (*child).applied.frame = Some(rect);
            (*child).applied.place = PagePlace::NONE;
            (*child).applied.snapped_frame = None;
            let mut meta = build_applied_text_meta(&*child, [0.; 4]);
            if meta.max_lines > 0 {
                meta.max_lines = meta.max_lines.min(p.spans[i].lines);
            }
            (*child).applied.text_meta = Some(meta);
            // The paragraph draws it now, also when it was an item of a flex or grid text before. Its own view has
            // another text, or none.
            (*child).applied.text_is_item = false;
            (*child).applied.text_applied = false;
            (*child).dirty = 0;
        }
        changes
    }
}

fn union(old: Option<Frame>, f: Frame) -> Frame {
    let Some(o) = old else { return f };
    let x = o.x.min(f.x);
    let y = o.y.min(f.y);
    Frame {
        x,
        y,
        w: (o.x + o.w).max(f.x + f.w) - x,
        h: (o.y + o.h).max(f.y + f.h) - y,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{doc::{display_list::record_inline, snap::SnappedCorner}, paint_effects::display::PaintList};
    use bake_host::paint::PaintSpan;

    /// The hosts read the same file, so a field that moves on one side fails there or here.
    #[test]
    fn inline_items_are_written_in_the_order_the_hosts_read() {
        let want: Vec<u32> = include_str!("../../../../bake-host/fixtures/inline-paint-items.txt")
            .lines()
            .filter(|line| !line.starts_with('#'))
            .flat_map(str::split_whitespace)
            .map(|word| u32::from_str_radix(word, 16).unwrap())
            .collect();
        let split = InlineBoxPaint {
            layout_id: 5 | (7 << 32),
            rect: Frame { x: 14.5, y: 3.25, w: 37., h: 30.5 },
            bg_argb: 0xffee_f0f4,
            border_colors: [0xffff_0000, 0xff00_ff00, 0xff00_00ff, 0xffff_8800],
            border_widths: [1., 1.5, 2., 0.5],
            border_styles: [1, 2, 0, 1],
            radii: [6., 7., 8., 9.],
            opacity: 0.2,
            background_clip: 1,
            border_is_ring: true,
        };
        let plain = InlineBoxPaint {
            layout_id: 6,
            rect: Frame { x: 60., y: 5., w: 48., h: 22. },
            bg_argb: 0x8011_2233,
            border_colors: [0xff44_5566; 4],
            border_widths: [3., 4., 5., 6.],
            border_styles: [2; 4],
            radii: [1., 2., 3., 4.],
            opacity: 1.,
            background_clip: 0,
            border_is_ring: false,
        };
        let joined = InlineBoxPaint {
            layout_id: 9,
            rect: Frame { x: 70., y: 8., w: 48., h: 40. },
            bg_argb: 0xffff_ff00,
            border_colors: split.border_colors,
            border_widths: split.border_widths,
            border_styles: [0; 4],
            radii: split.radii,
            opacity: 1.,
            background_clip: 0,
            border_is_ring: false,
        };
        let text = PaintFragment {
            run: 3,
            text: String::new(),
            frame: Frame { x: 16., y: 4., w: 25., h: 18. },
            baseline: 17.,
            ascent: 14.,
            descent: 4.,
            utf8_start: 2,
            utf8_end: 9,
            utf16_start: 1,
            utf16_end: 5,
            line: 7,
            rtl: true,
            is_ellipsis: false,
        };
        let ellipsis = PaintFragment {
            run: 4,
            frame: Frame { x: 41., y: 28., w: 16., h: 24. },
            baseline: 41.,
            ascent: 13.,
            descent: 3.,
            utf8_start: 10,
            utf8_end: 12,
            utf16_start: 6,
            utf16_end: 11,
            line: 8,
            rtl: false,
            is_ellipsis: true,
            ..text.clone()
        };
        let p = ParagraphState {
            box_paint: vec![split, plain, joined],
            text_paint: [&text, &ellipsis].map(|f| text_item(f, [8, 0], [2., 4.])).to_vec(),
            ..Default::default()
        };
        let mut items = [PaintItem::default(); 8];
        record_inline(&p, items.iter_mut(), SnappedCorner::default());
        let words: Vec<u32> = items
            .iter()
            .flat_map(|i| [&[i.tag, i.flags][..], &i.node_id, &i.xywh.map(f32::to_bits), &i.payload].concat())
            .collect();
        for (i, (got, want)) in words.chunks(16).zip(want.chunks(16)).enumerate() {
            assert_eq!(got, want, "item {i}");
        }
        assert_eq!(words.len(), want.len());

        // The desktop hosts read them with this.
        let span = PaintSpan { count: 8, content_bytes: 0, flat: false };
        let read = PaintList::borrow(span, &want).unwrap().box_paint().unwrap();
        for (got, want) in read.inline_boxes.iter().zip([split, plain, joined]) {
            assert_eq!(got.xywh, [want.rect.x, want.rect.y, want.rect.w, want.rect.h]);
            assert_eq!((got.bg_argb, got.border_colors), (want.bg_argb, want.border_colors));
            assert_eq!((got.border_widths, got.border_styles), (want.border_widths, want.border_styles));
            assert_eq!((got.radii, got.opacity), (want.radii, want.opacity));
            assert_eq!((got.background_clip, got.border_is_ring), (want.background_clip, want.border_is_ring));
        }
        for (got, want) in read.inline_texts.iter().zip([text, ellipsis]) {
            assert_eq!(got.xywh, [want.frame.x + 4., want.frame.y + 2., want.frame.w, want.frame.h]);
            assert_eq!((got.run, got.rtl, got.is_ellipsis), (want.run, want.rtl, want.is_ellipsis));
            assert_eq!((got.baseline, got.ascent, got.descent), (want.baseline + 2., want.ascent, want.descent));
            assert_eq!((got.utf8_start, got.utf8_end), (want.utf8_start as usize, want.utf8_end as usize));
            assert_eq!((got.utf16_start, got.utf16_end), (want.utf16_start as usize, want.utf16_end as usize));
            assert_eq!(got.line, want.line);
        }
        assert_eq!((read.inline_boxes.len(), read.inline_texts.len()), (3, 2));
    }

    #[test]
    fn rewriting_a_list_reports_only_a_difference() {
        let mut list = vec![1, 2, 3];
        let mut write = |values: &[i32]| {
            let mut out = Rewrite::new(&mut list);
            values.iter().for_each(|&v| out.push(v));
            (out.finish(), list.clone())
        };
        assert_eq!(write(&[1, 2, 3]), (false, vec![1, 2, 3]));
        assert_eq!(write(&[1, 5, 3]), (true, vec![1, 5, 3]));
        assert_eq!(write(&[1, 5]), (true, vec![1, 5]));
        assert_eq!(write(&[1, 5, 6]), (true, vec![1, 5, 6]));
        assert_eq!(write(&[]), (true, vec![]));
        assert_eq!(write(&[]), (false, vec![]));
    }

    #[test]
    fn a_family_list_follows_the_families() {
        let families = |names: &[&str]| names.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let mut list = String::new();
        for (names, want) in [
            (&["A", "B C"][..], "A, B C"),
            (&["A", "B C"][..], "A, B C"),
            (&["A"][..], "A"),
            (&["A", "D"][..], "A, D"),
            (&[][..], ""),
        ] {
            write_family_list(&mut list, &families(names));
            assert_eq!(list, want);
        }
    }
}
