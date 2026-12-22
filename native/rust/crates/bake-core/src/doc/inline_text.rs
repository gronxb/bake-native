//! One Taffy leaf per Text paragraph. Descendant Text nodes retain DOM geometry
//! and event identity, but never create competing host text views.
use super::*;
use bake_host::ResolvedTextRun;
use bake_text::inline::{AtomicMetrics, BoxFragment, InlineBox, InlineItem, InlineLayout, InlineParagraph};
use bake_text::{BlockStyle, LineHeight, TextAlign, TextStyle, WhiteSpace};
use measurement::Measurement;

mod boxes;
mod ellipsis;
mod fragments;
mod geometry;
mod shaping;
#[cfg(test)]
mod tests;
pub use boxes::InlineBoxPaint;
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
    pub(crate) paint: Vec<PaintFragment>,
    pub(crate) box_paint: Vec<InlineBoxPaint>,
    ordered_boxes: Vec<usize>,
    box_lines: Vec<u8>,
    pub(crate) insets: [f32; 4],
    run_argbs: Vec<u32>,
    block_font_family: String,
    block_ellipsis_argb: u32,
    has_box_layout: bool,
    clamped: bool,
    has_ellipsis: bool,
    last_emitted_inline: bool,
    atoms: Vec<Atom>,
    basis: f32,
    positioned: bool,
    relative_basis: bool,
}

struct Atom {
    index: usize,
    item: usize,
    offset: usize,
    geometry: geometry::AtomicBox,
    boxes: Vec<BoxFragment>,
    paint: Vec<PaintFragment>,
}

#[derive(PartialEq)]
struct Run {
    node: *mut Node,
    text: String,
    font_family: String,
    item: usize,
    nowrap: bool,
    rtl: bool,
}

/// A visible range positioned by the paragraph's line boxes.
#[derive(Clone)]
pub struct PaintFragment {
    pub run: usize,
    pub text: String,
    pub frame: Frame,
    pub baseline: f32,
    pub ascent: f32,
    pub descent: f32,
    pub utf8_start: u32,
    pub utf8_end: u32,
    pub utf16_start: u32,
    pub utf16_end: u32,
    pub line: u32,
    pub rtl: bool,
    pub is_ellipsis: bool,
}

impl Node {
    pub fn text_fragments(&self) -> &[PaintFragment] {
        self.paragraph.as_ref().map_or(&[], |p| &p.paint)
    }

    pub fn inline_boxes(&self) -> &[InlineBoxPaint] {
        self.paragraph.as_ref().map_or(&[], |p| &p.box_paint)
    }
}

impl ParagraphState {
    pub(crate) fn emits_inline_paint(&self) -> bool {
        self.has_box_layout || !self.box_paint.is_empty() || self.has_ellipsis
    }

    pub(crate) fn inline_item_count(&self) -> u32 {
        if !self.emits_inline_paint() {
            return 0;
        }
        let split_borders = self.box_paint.iter().filter(|b| b.has_split_borders()).count();
        (self.box_paint.len() + split_borders + self.paint.len()) as u32
    }

    pub(crate) fn child_line_count(&self, child: *const Node) -> Option<u32> {
        let idx = self.boxes.iter().position(|&(n, _)| n as *const Node == child)?;
        let count = *self.box_lines.get(idx)?;
        (count > 0).then_some(u32::from(count))
    }

    pub(super) unsafe fn resolved_runs(&self, root: *const Node) -> Vec<ResolvedTextRun> {
        let mut out: Vec<ResolvedTextRun> = self
            .runs
            .iter()
            .map(|r| {
                let n = &*r.node;
                let m = build_applied_text_meta(n, [0.; 4]);
                let op = boxes::effective_span_opacity(r.node as *const Node, root);
                ResolvedTextRun::from_str(
                    &r.text,
                    &r.font_family,
                    boxes::scale_argb_alpha(m.argb, op),
                    m.font_size,
                    m.weight,
                    m.italic,
                    m.text_decoration,
                    m.letter_spacing,
                    m.line_height,
                )
            })
            .collect();
        if self.has_ellipsis {
            // CSS Overflow 4 §4.1: ellipsis is styled according to the block (not the cut span).
            // Empty text leaves plain-text concatenation / a11y unchanged while carrying exact block style.
            let m = build_applied_text_meta(&*root, [0.; 4]);
            out.push(ResolvedTextRun::from_str(
                "",
                &self.block_font_family,
                m.argb,
                m.font_size,
                m.weight,
                m.italic,
                0,
                m.letter_spacing,
                m.line_height,
            ));
        }
        out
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

unsafe fn inherited_css(n: &Node) -> Option<&bake_css::ComputedStyle> {
    if let Some(cs) = n.css_computed.as_deref() {
        return Some(cs);
    }
    let mut anc = n.parent;
    while !anc.is_null() {
        if let Some(cs) = (*anc).css_computed.as_deref() {
            return Some(cs);
        }
        anc = (*anc).parent;
    }
    None
}

unsafe fn style(n: &Node, dpr: f32) -> BlockStyle {
    let i = &n.computed.inherited;
    let mut s = inherited_css(n).map(BlockStyle::from).unwrap_or_default();
    let families = text_measure::node_font_families(n);
    let font_family = if !families.is_empty() && s.text.font_family.as_slice() != families {
        Arc::new(families.to_vec())
    } else {
        s.text.font_family
    };
    s.text = TextStyle {
        font_family,
        font_size: i.font_size.into(),
        font_weight: i.font_weight.into(),
        italic: i.font_style != 0,
        letter_spacing: i.letter_spacing.into(),
        font_variant_numeric: crate::text_extras::inherited_font_variant_numeric(n as *const Node),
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
    s.word_break = match i.word_break {
        1 => bake_text::WordBreak::BreakAll,
        2 => bake_text::WordBreak::KeepAll,
        _ => s.word_break,
    };
    s.overflow_wrap = match i.overflow_wrap {
        1 => bake_text::OverflowWrap::BreakWord,
        2 => bake_text::OverflowWrap::Anywhere,
        _ => s.overflow_wrap,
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
    unsafe fn push(&mut self, node: *mut Node, raw: &str, ws: WhiteSpace) {
        let index = self.state.runs.len();
        let families = text_measure::node_font_families(&*node);
        let font_family = match families {
            [] => String::new(),
            [single] => single.clone(),
            many => many.join(", "),
        };
        self.state.runs.push(Run {
            node,
            text: String::new(),
            font_family,
            item: self.items.len(),
            nowrap: !ws.wraps(),
            rtl: (*node).computed.inherited.direction == 1,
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
                self.state.atoms.push(Atom {
                    index, item, offset: 0, geometry, boxes: inner.layout.boxes, paint: inner.paint,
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
    state.clamped = limit > 0 && result.lines.len() > limit;
    if state.clamped {
        result.lines.truncate(limit);
        result.fragments.retain(|f| f.line < limit);
        result.boxes.retain(|f| f.line < limit);
        let last = result.lines[limit - 1];
        result.height = last.top + last.height;
    }
    state.layout = result;
}

pub(super) unsafe fn measure_inline_str(
    n: &Node,
    text: &str,
    m: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
) -> f32 {
    if text.is_empty() {
        return 0.0;
    }
    if let Some(sys) = bake_text::TextSystem::installed() {
        let block = style(n, m.dpr);
        let item = InlineItem::Text {
            text: text.to_owned(),
            style: block.text.clone(),
            parent: None,
            nowrap: true,
        };
        return InlineParagraph::new(sys, vec![item], Vec::new(), block)
            .layout(None, &[])
            .width as f32;
    }
    let i = &n.computed.inherited;
    let numeric = crate::text_extras::inherited_font_variant_numeric(n as *const Node);
    let base = styled
        .and_then(|cb| m.styled(cb, n, text, 1, f32::INFINITY, numeric))
        .unwrap_or_else(|| m.measure(Some(n), text, i.font_size, i.font_weight, 1, f32::INFINITY))
        .0;
    if i.letter_spacing.abs() > 0.001 {
        (base + i.letter_spacing * text.chars().count() as f32).max(0.0)
    } else {
        base
    }
}

unsafe fn compute_run_argb(n: &Node, root: *const Node) -> u32 {
    let op = boxes::effective_span_opacity(n as *const Node, root);
    boxes::scale_argb_alpha(n.computed.inherited.color, op)
}

unsafe fn sync_run_argbs(p: &mut ParagraphState, root: *const Node) -> bool {
    let mut changed = p.run_argbs.len() != p.runs.len();
    if changed {
        p.run_argbs.clear();
        p.run_argbs.reserve(p.runs.len());
        for r in &p.runs {
            p.run_argbs.push(compute_run_argb(&*r.node, root));
        }
        return true;
    }
    for (slot, r) in p.run_argbs.iter_mut().zip(&p.runs) {
        let next = compute_run_argb(&*r.node, root);
        if *slot != next {
            *slot = next;
            changed = true;
        }
    }
    changed
}

impl<H: NativeHostConfig> Doc<H> {
    /// Returns `(paint_changed, runs_changed)` for a `DIRTY_VISUAL`-only update on a paragraph
    /// or its nested inline spans without re-shaping or re-running layout.
    pub(super) unsafe fn refresh_paragraph_visuals(&mut self, ptr: *mut Node, frame: Frame) -> (bool, bool) {
        let p = (*ptr).paragraph.as_mut().unwrap();
        let old_emits = p.last_emitted_inline;
        // Zero-cost fast path: plain mixed-text paragraphs with no inline boxes before or after.
        if !old_emits && !p.has_ellipsis && !boxes::any_child_has_inline_box_paint(p, ptr as *const Node) {
            let runs_changed = sync_run_argbs(p, ptr as *const Node);
            for &(child, _) in &p.boxes {
                (*child).dirty = 0;
            }
            return (false, runs_changed);
        }
        let [top, right, _bottom, left] = self.text_insets(ptr);
        let width = (frame.w - left - right).max(0.);
        let p = (*ptr).paragraph.as_mut().unwrap();
        let mut next_boxes = Vec::with_capacity(p.box_paint.len());
        let has_box_layout =
            boxes::collect_inline_box_paint_into(p, ptr as *const Node, width, top, left, &mut next_boxes);
        p.has_box_layout = has_box_layout;
        let paint_boxes_changed = p.box_paint != next_boxes;
        if paint_boxes_changed {
            p.box_paint = next_boxes;
        }
        let now_emits = p.emits_inline_paint();
        p.last_emitted_inline = now_emits;
        let block_argb = (*ptr).computed.inherited.color;
        let block_changed = p.has_ellipsis && p.block_ellipsis_argb != block_argb;
        p.block_ellipsis_argb = block_argb;
        let argbs_changed = sync_run_argbs(p, ptr as *const Node) || block_changed;
        let runs_changed = argbs_changed || (!old_emits && now_emits);
        let paint_changed = paint_boxes_changed || old_emits != now_emits;
        for &(child, _) in &p.boxes {
            (*child).dirty = 0;
        }
        (paint_changed, runs_changed)
    }

    /// Lays out and places a paragraph's inline boxes and fragments. Returns `true` if
    /// `emits_inline_paint` transitioned `false -> true` or run colors/opacities changed.
    pub(super) unsafe fn place_paragraph(&mut self, ptr: *mut Node, frame: Frame, stats: &mut CommitStats) -> bool {
        let [top, right, bottom, left] = self.text_insets(ptr);
        let width = (frame.w - left - right).max(0.);
        let styled = self.styled_measure;
        let font = self.styled_font_metrics;
        let was_emitting = (*ptr).paragraph.as_deref().is_some_and(|p| p.last_emitted_inline);
        let had_ellipsis = (*ptr).paragraph.as_deref().is_some_and(|p| p.has_ellipsis);
        let prev_block_argb = (*ptr).paragraph.as_deref().map_or(0, |p| p.block_ellipsis_argb);
        let prev_argbs = (*ptr)
            .paragraph
            .as_mut()
            .map(|p| std::mem::take(&mut p.run_argbs))
            .unwrap_or_default();
        layout(
            ptr,
            MeasureWidth::Definite(width),
            &mut self.measurement(),
            styled,
            font,
        );
        let p = (*ptr).paragraph.as_mut().unwrap();
        let families = text_measure::node_font_families(&*ptr);
        p.block_font_family = match families {
            [] => String::new(),
            [single] => single.clone(),
            many => many.join(", "),
        };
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
                f.is_ellipsis = false;
            }
            p.has_ellipsis = false;
            let hooks = self.hooks;
            let mut m = self.measurement();
            p.has_ellipsis =
                ellipsis::apply_paragraph_ellipsis(p, ptr, width, &hooks, &mut m, styled, font);
        }
        p.hits.clear();
        p.insets = [top, right, bottom, left];
        let mut bounds = vec![None; p.boxes.len()];
        let mut lines = vec![0u8; p.boxes.len()];
        let mut last_line: Vec<Option<usize>> = vec![None; p.boxes.len()];
        p.ordered_boxes.clear();
        p.ordered_boxes.extend(0..p.layout.boxes.len());
        p.ordered_boxes
            .sort_by_key(|&idx| (p.layout.boxes[idx].inline_box, p.layout.boxes[idx].line));
        let mut next_boxes = std::mem::take(&mut p.box_paint);
        p.has_box_layout =
            boxes::collect_inline_box_paint_into(p, ptr as *const Node, width, top, left, &mut next_boxes);
        p.box_paint = next_boxes;
        for &idx in &p.ordered_boxes {
            let f = p.layout.boxes[idx];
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
            if last_line[f.inline_box] != Some(f.line) {
                last_line[f.inline_box] = Some(f.line);
                lines[f.inline_box] = lines[f.inline_box].saturating_add(1);
            }
            let slot = &mut bounds[f.inline_box];
            *slot = Some(union(*slot, rect));
        }
        p.box_lines = lines.clone();
        p.run_argbs = prev_argbs;
        let block_argb = (*ptr).computed.inherited.color;
        p.block_ellipsis_argb = block_argb;
        let argbs_changed = sync_run_argbs(p, ptr as *const Node)
            || (p.has_ellipsis != had_ellipsis)
            || (p.has_ellipsis && prev_block_argb != block_argb);
        let now_emitting = p.emits_inline_paint();
        p.last_emitted_inline = now_emitting;
        let runs_need_sync = (!was_emitting && now_emitting) || argbs_changed;
        for i in (0..p.boxes.len()).rev() {
            let (child, parent) = p.boxes[i];
            let mut rect = bounds[i].unwrap_or_default();
            if let Some(parent) = parent {
                let origin = bounds[parent].unwrap_or_default();
                rect.x -= origin.x;
                rect.y -= origin.y;
            }
            stats.host_calls += self.detach_view(child);
            (*child).applied.frame = Some(rect);
            (*child).applied.snapped_frame = None;
            let mut meta = build_applied_text_meta(&*child, [0.; 4]);
            if meta.max_lines > 0 {
                meta.max_lines = meta.max_lines.min(lines[i]);
            }
            (*child).applied.text_meta = Some(meta);
            (*child).dirty = 0;
        }
        runs_need_sync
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
