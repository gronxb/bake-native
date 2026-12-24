//! One Taffy leaf per Text paragraph. Descendant Text nodes retain DOM geometry
//! and event identity, but never create competing host text views.
use super::*;
use bake_host::ResolvedTextRun;
use bake_text::inline::{AtomicMetrics, BoxFragment, InlineBox, InlineItem, InlineLayout, InlineLine, InlineParagraph};
use bake_text::{BlockStyle, LineHeight, TextAlign, TextStyle, WhiteSpace};
use layout_state::page_box;
use line_count::LineCount;
use measurement::Measurement;

mod fragments;
mod geometry;
mod shaping;
use shaping::Advances;

pub(super) unsafe fn is_paragraph(n: &Node) -> bool {
    n.kind == Tag::Text
        && !n.children.is_empty()
        && n.children
            .iter()
            .any(|&c| (*c).text.is_some() || (*c).paragraph.is_some())
        && n.computed.display != DISPLAY_GRID
        && (n.computed.display != DISPLAY_INLINE_FLEX || (!n.parent.is_null() && (*n.parent).kind == Tag::Text))
        && !(n.computed.display == DISPLAY_FLEX
            && (n.style.get(StyleKey::Display).is_some()
                || n.css_computed
                    .as_ref()
                    .is_some_and(|s| s.declared.contains_key("display"))))
        && n.children
            .iter()
            .all(|&c| (*c).kind == Tag::Text && ((*c).children.is_empty() || (*c).paragraph.is_some()))
}

#[derive(Default)]
pub(crate) struct ParagraphState {
    pub(crate) layout: InlineLayout,
    shaped: Option<InlineParagraph>,
    pub(super) refresh: bool,
    width: Option<MeasureWidth>,
    pub(super) handlers: u32,
    runs: Vec<Run>,
    boxes: Vec<(*mut Node, Option<usize>)>,
    hits: Vec<(usize, LayoutNodeId, Frame)>,
    paint: Vec<PaintFragment>,
    atoms: Vec<Atom>,
    /// Inline-blocks inside another one, each with the offset of its box indexes. Only their lines
    /// are read from here, by the layout dump: the paragraph paints their content through the outer one.
    nested: Vec<(usize, Atom)>,
    basis: f32,
    positioned: bool,
    relative_basis: bool,
}

struct Atom {
    index: usize,
    item: usize,
    offset: usize,
    geometry: geometry::AtomicBox,
    /// Its own lines, kept for the layout dump. A fragment in `boxes` names one of them.
    lines: Vec<InlineLine>,
    boxes: Vec<BoxFragment>,
    paint: Vec<PaintFragment>,
}

#[derive(PartialEq)]
struct Run {
    node: *mut Node,
    text: String,
    item: usize,
    nowrap: bool,
}

/// A visible range positioned by the paragraph's line boxes.
pub struct PaintFragment {
    pub run: usize,
    pub text: String,
    pub frame: Frame,
    pub baseline: f32,
}

impl Node {
    pub fn text_fragments(&self) -> &[PaintFragment] {
        self.paragraph.as_ref().map_or(&[], |p| &p.paint)
    }
}

impl ParagraphState {
    /// The lines the paragraph was broken into, after its line clamp, down to `bottom` (from the
    /// content box top). `None` before its first layout.
    pub(super) fn line_count(&self, bottom: f64) -> Option<usize> {
        self.width.is_some().then(|| self.layout.lines.iter().filter(|l| l.top + l.height / 2. < bottom).count())
    }

    /// The lines on which `child`'s inline box has at least one fragment after line breaking and
    /// clamping, down to `bottom`. Several fragments on one line count once. An inline-block lays out
    /// lines of its own: it counts those, and so does an inline box in it. `None`: not a box of this
    /// paragraph.
    pub(super) unsafe fn child_line_count(&self, child: *const Node, bottom: f64) -> Option<LineCount> {
        let index = self.boxes.iter().position(|&(n, _)| std::ptr::eq(n, child))?;
        let shown = |l: &InlineLine, bottom: f64| l.top + l.height / 2. < bottom;
        let on_lines = |boxes: &[BoxFragment], lines: &[InlineLine], index: usize, bottom: f64| {
            let on = |i: usize| boxes.iter().any(|b| b.inline_box == index && b.line == i);
            match lines.iter().enumerate().filter(|&(i, l)| shown(l, bottom) && on(i)).count() {
                0 => LineCount::NoLine,
                count => LineCount::Lines(count as u32),
            }
        };
        let Some((base, atom)) = self.atom_around(index) else {
            return Some(on_lines(&self.layout.boxes, &self.layout.lines, index, bottom));
        };
        // A clamp takes the whole inline-block away. Otherwise only its own box can cut its lines.
        let own = base + atom.index;
        if let LineCount::NoLine = on_lines(&self.layout.boxes, &self.layout.lines, own, f64::INFINITY) {
            return Some(LineCount::NoLine);
        }
        let bottom = match (*self.boxes[own].0).computed.overflow_y {
            0 => f64::INFINITY,
            _ => atom.geometry.content_bottom(),
        };
        Some(if own == index {
            LineCount::Lines(atom.lines.iter().filter(|l| shown(l, bottom)).count() as u32)
        } else {
            on_lines(&atom.boxes, &atom.lines, index - base, bottom)
        })
    }

    /// The innermost inline-block that is the box `index` or holds it, with its box index offset.
    fn atom_around(&self, index: usize) -> Option<(usize, &Atom)> {
        let mut at = Some(index);
        while let Some(i) = at {
            let mut atoms = self.atoms.iter().map(|a| (0, a)).chain(self.nested.iter().map(|(base, a)| (*base, a)));
            if let Some(found) = atoms.find(|(base, a)| base + a.index == i) {
                return Some(found);
            }
            at = self.boxes[i].1;
        }
        None
    }

    pub(super) unsafe fn resolved_runs(&self) -> Vec<ResolvedTextRun> {
        self.runs
            .iter()
            .map(|r| {
                let n = &*r.node;
                let m = build_applied_text_meta(n, [0.; 4]);
                ResolvedTextRun::from_str(
                    &r.text,
                    text_measure::family(n),
                    m.argb,
                    m.font_size,
                    m.weight,
                    m.italic,
                    m.text_decoration,
                    m.letter_spacing,
                    m.line_height,
                )
            })
            .collect()
    }

    pub(crate) unsafe fn hit(&self, root: &Node, x: f32, y: f32) -> Option<*mut Node> {
        // Resolve only against the live subtree. A removal can precede the next commit.
        unsafe fn find(n: &Node, id: LayoutNodeId) -> Option<*mut Node> {
            for &c in &n.children {
                if (*c).layout_id == id {
                    return Some(c);
                }
                if let Some(t) = find(&*c, id) {
                    return Some(t);
                }
            }
            None
        }
        // Box indices follow DOM preorder, even on lines where several boxes
        // are still open and the line breaker emits their fragments outside in.
        let &(_, id, _) = self
            .hits
            .iter()
            .filter(|(_, _, f)| x >= f.x && y >= f.y && x < f.x + f.w && y < f.y + f.h)
            .max_by_key(|(index, _, _)| *index)?;
        find(root, id)
    }
}

fn style(n: &Node, dpr: f32) -> BlockStyle {
    let i = &n.computed.inherited;
    let mut s = n.css_computed.as_deref().map(BlockStyle::from).unwrap_or_default();
    s.text = TextStyle {
        font_size: i.font_size.into(),
        font_weight: i.font_weight.into(),
        italic: i.font_style != 0,
        letter_spacing: i.letter_spacing.into(),
        scale: dpr.into(),
        ..s.text
    };
    s.line_height = if i.line_height > 0. {
        LineHeight::Px(i.line_height.into())
    } else {
        LineHeight::Normal
    };
    s.rtl = i.direction == 1;
    s.text_align = match i.text_align {
        1 => TextAlign::Center,
        2 => TextAlign::Right,
        _ => s.text_align,
    };
    s.white_space = match i.white_space {
        1 => WhiteSpace::Nowrap,
        2 => WhiteSpace::Pre,
        3 => WhiteSpace::PreWrap,
        4 => WhiteSpace::PreLine,
        5 => WhiteSpace::BreakSpaces,
        _ => WhiteSpace::Normal,
    };
    s
}

#[derive(Default)]
struct Builder {
    state: ParagraphState,
    items: Vec<InlineItem>,
    boxes: Vec<InlineBox>,
    pending_space: Option<usize>,
    has_text: bool,
}

impl Builder {
    // Defer a collapsed space until the next visible scalar, preserving the
    // font of the run that supplied it, even across empty spans.
    fn push(&mut self, node: *mut Node, raw: &str, ws: WhiteSpace) {
        let index = self.state.runs.len();
        self.state.runs.push(Run {
            node,
            text: String::new(),
            item: self.items.len(),
            nowrap: !ws.wraps(),
        });
        let collapse = matches!(ws, WhiteSpace::Normal | WhiteSpace::Nowrap | WhiteSpace::PreLine);
        let mut chars = raw.chars().peekable();
        while let Some(mut c) = chars.next() {
            if c == '\r' {
                chars.next_if_eq(&'\n');
                c = '\n';
            }
            if c == '\n' && !matches!(ws, WhiteSpace::Normal | WhiteSpace::Nowrap) {
                self.pending_space = None;
                self.has_text = false;
            } else if collapse && matches!(c, ' ' | '\t' | '\n' | '\x0c') {
                if self.has_text {
                    self.pending_space.get_or_insert(index);
                }
                continue;
            } else {
                if let Some(i) = self.pending_space.take() {
                    self.state.runs[i].text.push(' ');
                }
                self.has_text = true;
            }
            self.state.runs[index].text.push(c);
        }
    }

    unsafe fn collect(
        &mut self,
        ptr: *mut Node,
        parent: Option<usize>,
        s: BlockStyle,
        metrics: &mut Measurement<impl NativeHostConfig>,
        styled: Option<StyledMeasureFn>,
        font: Option<StyledFontMetricsFn>,
    ) {
        let dpr = metrics.dpr;
        let n = &*ptr;
        self.state.handlers |= n.handlers;
        if let Some(raw) = n.text.as_deref() {
            let transformed = apply_text_transform(raw, n.computed.inherited.text_transform);
            self.push(ptr, &transformed, s.white_space);
            self.items.push(InlineItem::Text {
                text: String::new(),
                style: s.text,
                parent,
                nowrap: !s.white_space.wraps(),
            });
        }
        for &child in &n.children {
            let c = &*child;
            if c.computed.display == DISPLAY_NONE {
                continue;
            }
            let index = self.boxes.len();
            let cs = style(c, dpr);
            self.state.boxes.push((child, parent));
            self.state.relative_basis |= geometry::depends_on_width(&c.computed);
            let bx = geometry::edges(&c.computed, self.state.basis, parent, &cs);
            let vertical_align = bx.vertical_align;
            self.boxes.push(bx);
            // The cascade blockifies flex items. Keep anonymous runs in the
            // surrounding line so a preserved space before an item still advances.
            if matches!(c.computed.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
                || (n.computed.display == DISPLAY_INLINE_FLEX && c.computed.display == DISPLAY_BLOCK && !is_text_run(c))
            {
                if let Some(i) = self.pending_space.take() {
                    self.state.runs[i].text.push(' ');
                }
                self.has_text = true;
                let mut inner = prepare(child, metrics, styled, font, self.state.basis, false);
                layout_lines(&mut inner, MeasureWidth::MaxContent, 0);
                inner.position();
                let geometry = geometry::atomic(&c.computed, &self.boxes[index], self.state.basis, &inner.layout);
                let item = self.items.len();
                self.items.push(InlineItem::Atomic { parent, vertical_align });
                self.state.handlers |= inner.handlers;
                self.state.relative_basis |= inner.relative_basis;
                let first = self.state.runs.len();
                for f in &mut inner.paint {
                    f.run += first;
                }
                for mut run in inner.runs {
                    run.item = item;
                    self.state.runs.push(run);
                }
                let start = self.state.boxes.len();
                for f in &mut inner.layout.boxes {
                    f.inline_box += start;
                }
                for (node, p) in inner.boxes {
                    self.state.boxes.push((node, Some(p.map_or(index, |i| i + start))));
                }
                self.boxes.extend_from_slice(inner.shaped.unwrap().boxes());
                self.state.nested.extend(inner.nested.into_iter().map(|(base, a)| (base + start, a)));
                self.state.nested.extend(inner.atoms.into_iter().map(|a| (start, Atom { paint: Vec::new(), ..a })));
                self.state.atoms.push(Atom {
                    index, item, offset: 0, geometry, lines: inner.layout.lines, boxes: inner.layout.boxes, paint: inner.paint,
                });
                continue;
            }
            self.items.push(InlineItem::Open(index));
            self.collect(child, Some(index), cs, metrics, styled, font);
            self.items.push(InlineItem::Close(index));
        }
    }
}

unsafe fn prepare(
    ptr: *mut Node,
    metrics: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    font: Option<StyledFontMetricsFn>,
    basis: f32,
    reuse: bool,
) -> ParagraphState {
    let root = &*ptr;
    let block = style(root, metrics.dpr);
    let mut b = Builder::default();
    b.state.basis = basis;
    b.collect(ptr, None, block.clone(), metrics, styled, font);
    // A viewport or media change restyles every node. If only geometry
    // changed, break the existing shaped paragraph at its new width.
    if reuse && b.state.atoms.is_empty()
        && let Some(previous) = (*ptr).paragraph.as_mut()
        && previous.atoms.is_empty()
        && previous.runs == b.state.runs
        && previous.boxes == b.state.boxes
        && previous
            .shaped
            .as_ref()
            .is_some_and(|p| p.block() == &block && p.boxes() == b.boxes)
    {
        b.state.shaped = previous.shaped.take();
        return b.state;
    }
    for r in &b.state.runs {
        if let InlineItem::Text { text, .. } = &mut b.items[r.item] {
            text.clone_from(&r.text);
        }
    }
    let mut start = 0;
    let mut offset = 0;
    for atom in &mut b.state.atoms {
        for item in &b.items[start..atom.item] {
            if let InlineItem::Text { text, .. } = item {
                offset += text.encode_utf16().count();
            }
        }
        atom.offset = offset;
        offset += 1;
        start = atom.item + 1;
    }
    let backend = bake_text::TextSystem::installed().unwrap_or_else(|| {
        let mut backend = Advances::default();
        backend.has_tabs = b.state.runs.iter().any(|r| r.text.contains('\t'));
        backend.add_font(root, &block.text, metrics, font);
        for (&(child, _), bx) in b.state.boxes.iter().zip(&b.boxes) {
            backend.add_font(&*child, &bx.style, metrics, font);
        }
        for (i, item) in b.items.iter().enumerate() {
            match item {
                InlineItem::Atomic { .. } => backend.widths.push(0.),
                InlineItem::Text { text, .. } => {
                    let run = b.state.runs.partition_point(|r| r.item < i);
                    backend.append(&*b.state.runs[run].node, text, metrics, styled);
                }
                _ => {}
            }
        }
        Arc::new(backend)
    });
    b.state.shaped = Some(InlineParagraph::new(backend, b.items, b.boxes, block));
    b.state
}

pub(super) unsafe fn layout(
    ptr: *mut Node,
    width: MeasureWidth,
    metrics: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    font: Option<StyledFontMetricsFn>,
) -> (f32, f32) {
    let old = (*ptr).paragraph.as_ref().unwrap();
    let basis = match width { MeasureWidth::Definite(w) => w, _ => 0. };
    if old.refresh || old.shaped.is_none() || (old.relative_basis && old.basis != basis) {
        let prepared = prepare(ptr, metrics, styled, font, basis, true);
        (*ptr).paragraph = Some(Box::new(prepared));
    }
    let state = (*ptr).paragraph.as_mut().unwrap();
    if state.width != Some(width) {
        layout_lines(state, width, (*ptr).computed.number_of_lines as usize);
    }
    (state.layout.width as f32, state.layout.height as f32)
}

fn layout_lines(state: &mut ParagraphState, width: MeasureWidth, limit: usize) {
    state.width = Some(width);
    state.positioned = false;
    let width = match width {
        MeasureWidth::MaxContent => None,
        MeasureWidth::MinContent => Some(0.),
        MeasureWidth::Definite(w) => Some(w as f64),
    };
    let metrics: Vec<AtomicMetrics> = state.atoms.iter().map(|a| a.geometry.metrics).collect();
    let mut result = state.shaped.as_ref().unwrap().layout(width, &metrics);
    if limit > 0 && result.lines.len() > limit {
        result.lines.truncate(limit);
        result.fragments.retain(|f| f.line < limit);
        result.boxes.retain(|f| f.line < limit);
        let last = result.lines[limit - 1];
        result.height = last.top + last.height;
    }
    state.layout = result;
}

impl<H: NativeHostConfig> Doc<H> {
    pub(super) unsafe fn place_paragraph(&mut self, ptr: *mut Node, frame: Frame, stats: &mut CommitStats) {
        let [top, right, _, left] = self.text_insets(ptr);
        let width = (frame.w - left - right).max(0.);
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
        }
        p.hits.clear();
        let mut bounds = vec![None; p.boxes.len()];
        let mut lines = vec![0u8; p.boxes.len()];
        for f in &p.layout.boxes {
            let child = &*p.boxes[f.inline_box].0;
            let mut rect = Frame {
                x: left + f.x as f32,
                y: top + f.y as f32,
                w: f.width as f32,
                h: f.height as f32,
            };
            if (*ptr).computed.number_of_lines > 0 {
                let line = p.layout.lines[f.line];
                rect.y = top + line.top as f32;
                rect.h = line.height as f32;
            }
            if (*ptr).computed.text_overflow == 1 {
                rect.w = rect.w.min((left + width - rect.x).max(0.));
            }
            if !is_text_run(child)
                && !child.computed.is_hidden()
                && !matches!(child.computed.inherited.pointer_events, 1 | 2)
            {
                p.hits.push((f.inline_box, child.layout_id, rect));
            }
            let line_count = &mut lines[f.inline_box];
            *line_count = line_count.saturating_add(1);
            let slot = &mut bounds[f.inline_box];
            *slot = Some(union(*slot, rect));
        }
        for i in (0..p.boxes.len()).rev() {
            let (child, parent) = p.boxes[i];
            let mut rect = bounds[i].unwrap_or_default();
            if let Some(parent) = parent {
                let origin = bounds[parent].unwrap_or_default();
                rect.x -= origin.x;
                rect.y -= origin.y;
            }
            stats.host_calls += self.detach_view(child);
            let place = |f| page_box((0., 0.), f);
            self.note_layout_box((*child).handlers, (*child).applied.frame.map(place), Some(place(rect)));
            (*child).applied.frame = Some(rect);
            (*child).applied.snapped_frame = None;
            let mut meta = build_applied_text_meta(&*child, [0.; 4]);
            if meta.max_lines > 0 {
                meta.max_lines = meta.max_lines.min(lines[i]);
            }
            (*child).applied.text_meta = Some(meta);
            (*child).dirty = 0;
        }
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
