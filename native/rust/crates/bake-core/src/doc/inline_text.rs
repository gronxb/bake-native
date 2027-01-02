//! One Taffy leaf per Text paragraph. Descendant Text nodes retain DOM geometry
//! and event identity, but never create competing host text views.
use super::*;
use crate::text_extras::inherited_font_synthesis;
use atoms::{Atom, InnerText};
use bake_host::{ResolvedTextRun, paint::PaintItem};
use bake_text::inline::{AtomicMetrics, BoxFragment, InlineBox, InlineItem, InlineLayout, InlineLine, InlineParagraph};
use bake_text::{BlockStyle, LineHeight, TextAlign, TextStyle, WhiteSpace};
use inputs::Letters;
use line_count::LineCount;
use measurement::Measurement;

mod atoms;
mod boxes;
mod ellipsis;
#[cfg(test)]
mod ellipsis_doc_tests;
#[cfg(test)]
mod ellipsis_sign_tests;
mod forget;
mod fragments;
mod geometry;
mod inputs;
#[cfg(test)]
mod joined_doc_tests;
mod known_widths;
pub(super) mod kerning;
pub(super) use forget::{forget_all, forget_in_texts};
#[cfg(test)]
mod kerning_doc_tests;
#[cfg(test)]
mod mixed_fonts_tests;
pub(super) mod own_line;
#[cfg(test)]
mod own_line_tests;
mod placement;
#[cfg(test)]
mod placement_doc_tests;
#[cfg(test)]
mod rtl_doc_tests;
mod shaping;
#[cfg(test)]
mod tests;
pub use boxes::InlineBoxPaint;
pub use ellipsis::{PROBE_SLACK, fit_piece};
use shaping::Advances;
pub use shaping::RunDirection;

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
    /// Of the paragraph and of the texts inside it: the host has one view for all of them.
    pub(super) handlers: u32,
    /// The nodes in `runs` and `boxes` are in the tree below this text. One that leaves it is null until the next layout
    /// (`forget_in_texts`).
    runs: Vec<Run>,
    boxes: Vec<(*mut Node, Option<usize>)>,
    hits: Vec<(usize, LayoutNodeId, Frame)>,
    pub(crate) paint: Vec<PaintFragment>,
    /// The inline items the host has (`Node::inline_items` counts them): boxes, then text.
    pub(crate) box_paint: Vec<InlineBoxPaint>,
    pub(crate) text_paint: Vec<PaintItem>,
    /// `layout.boxes` by box, then line. Built when a box paints, empty until then.
    box_order: Vec<usize>,
    /// The `layout.boxes` that the ellipsis hides: they keep their place and are not painted.
    hidden_boxes: Vec<usize>,
    /// Two texts meet inside a word of a joined script (`InlineParagraph::joins_across_texts`).
    joined_edge: bool,
    /// The runs whose letters join those of the run before, in one font (`InlineParagraph::joined_texts`).
    joined_runs: Vec<usize>,
    /// Whether the texts at such an edge were measured apart, because the paragraph is drawn in pieces.
    measured_apart: bool,
    /// Placed `boxes`, by the same index.
    spans: Vec<placement::SpanBox>,
    /// See [`Self::first_piece`]. Empty until an app asks.
    first_pieces: std::cell::OnceCell<Box<placement::FirstPieces>>,
    /// What the host has of each run and of the ellipsis run.
    run_paints: Vec<RunPaint>,
    ellipsis_paint: Option<RunPaint>,
    /// CSS lists of the runs with more than one font family, by run.
    run_families: Vec<String>,
    block_font_family: String,
    clamped: bool,
    has_ellipsis: bool,
    atoms: Vec<Atom>,
    /// Inline-blocks inside another one, each with the offset of its box indexes. Only their lines
    /// are read from here, by the layout dump: the paragraph paints their content through the outer one.
    nested: Vec<(usize, Atom)>,
    basis: f32,
    /// The width that `atoms` are laid out for.
    room: Option<MeasureWidth>,
    /// How wide the line must be for the widest inline-block.
    atoms_need: f32,
    /// Some of `atoms` are blocks: their lines are among those of `layout`.
    holds_blocks: bool,
    /// So do these, or an inline-block among them does.
    blocks_inside: bool,
    /// What the lines were made from, in a text with blocks.
    inputs: Option<Box<inputs::Inputs>>,
    /// What the letters were shaped from, in a text with parts that are laid out on their own, and in such a part.
    letters: Option<Box<Letters>>,
    /// How wide the place of each line is, in a text with blocks.
    rooms: Vec<f32>,
    /// See [`Self::content_widths`].
    content_widths: std::cell::OnceCell<[f64; 2]>,
    positioned: bool,
    relative_basis: bool,
    /// A text without inline boxes that is too narrow for one of its words (`narrow_text`).
    pub(crate) plain: bool,
    /// The line limit of `layout`.
    limit: usize,
    /// The text is a single word from left to right, in a block from left to right.
    one_word: bool,
    /// The advances of a word that will be cut, from the layout, while the host still has its shaped line, to the placing.
    word_advances: Option<Vec<f32>>,
    /// The last cut of that word. A new color places the same text again and needs no advances for it.
    word_cut: Option<known_widths::WordCut>,
}

/// What of a run can change without a change of its text or place.
#[derive(Clone, Copy, Default, PartialEq)]
struct RunPaint {
    argb: u32,
    synthesis: u8,
}

#[derive(PartialEq)]
struct Run {
    node: *mut Node,
    text: String,
    item: usize,
    nowrap: bool,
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

impl ParagraphState {
    /// Whether the last layout broke no line and each fits in `width`, by the rule that breaks them. A long word or a
    /// `nowrap` text can be wider.
    pub(super) fn is_unbroken(&self, width: f32, scale: f32) -> bool {
        let ends = self.layout.lines.iter().map(|l| l.end);
        !self.holds_blocks
            && bake_text::line_fits(self.layout.width, width.into(), scale.into())
            && self.shaped.as_ref().is_some_and(|text| !unbroken::soft_line_end(text.utf16(), ends, self.clamped))
    }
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
    /// Whether the last line is cut and ends in a sign.
    pub(super) fn has_ellipsis(&self) -> bool {
        self.has_ellipsis
    }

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
        // A clamp can cut a block between its lines.
        let left = if atom.own_line && base == 0 { self.layout.lines.len() - atom.first_line } else { usize::MAX };
        let lines = &atom.lines[..left.min(atom.lines.len())];
        Some(if own == index {
            LineCount::Lines(lines.iter().filter(|l| shown(l, bottom)).count() as u32)
        } else {
            on_lines(&atom.boxes, lines, index - base, bottom)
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

    pub(super) unsafe fn resolved_runs(&self, root: *const Node) -> Vec<ResolvedTextRun> {
        let mut out = Vec::with_capacity(self.runs.len() + usize::from(self.has_ellipsis));
        out.extend(self.runs.iter().enumerate().map(|(i, r)| {
            let n = &*r.node;
            let m = build_applied_text_meta(n, [0.; 4]);
            let op = boxes::effective_span_opacity(r.node as *const Node, root);
            let family: &str = match text_measure::node_font_families(n) {
                [] => "",
                [one] => one,
                [first, ..] => self.run_families.get(i).unwrap_or(first),
            };
            ResolvedTextRun::from_str(
                &r.text,
                family,
                boxes::scale_argb_alpha(m.argb, op),
                m.font_size,
                m.weight,
                m.italic,
                m.text_decoration,
                m.letter_spacing,
                m.line_height,
            )
            .with_synthesis(inherited_font_synthesis(n))
            .with_joins_previous(self.joined_runs.contains(&i))
        }));
        if self.has_ellipsis {
            // CSS Overflow 4 §4.1: ellipsis is styled according to the block (not the cut span).
            // Empty text leaves plain-text concatenation / a11y unchanged while carrying exact block style.
            let m = build_applied_text_meta(&*root, [0.; 4]);
            let run = ResolvedTextRun::from_str(
                "",
                &self.block_font_family,
                m.argb,
                m.font_size,
                m.weight,
                m.italic,
                0,
                m.letter_spacing,
                m.line_height,
            );
            out.push(run.with_synthesis(inherited_font_synthesis(root)));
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

/// How the text of `n` is shaped and broken. Its colors and lines go to the host with the runs (`resolved_runs`): here they
/// would only make two equal texts different, and a new color would shape a text again.
pub(super) unsafe fn style(n: &Node, dpr: f32) -> BlockStyle {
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
        color: bake_css::Rgba::BLACK,
        underline: false,
        line_through: false,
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
    /// The last thing was a block. Only read without `has_text`.
    after_block: bool,
    /// The first item of the line, as far as line feeds and blocks end it.
    line_from: usize,
    /// The text is a part of another one, which can ask how narrow it gets.
    inside: bool,
}

impl Builder {
    // Defer a collapsed space until the next visible scalar, preserving the
    // font of the run that supplied it, even across empty spans.
    unsafe fn push(&mut self, node: *mut Node, raw: &str, ws: WhiteSpace) {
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
                self.after_block = false;
                self.line_from = self.items.len() + 1;
            } else if collapse && matches!(c, ' ' | '\t' | '\n' | '\x0c') {
                if self.has_text {
                    self.pending_space.get_or_insert(index);
                } else if self.after_block {
                    self.space_after_block(index);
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
        if let Some(raw) = n.text_outside_children() {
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
            let mut bx = geometry::edges(&c.computed, self.state.basis, parent, &cs);
            bx.shaped_apart = inputs::is_shaped_apart(c);
            self.boxes.push(bx);
            // The cascade blockifies flex items. Keep anonymous runs in the
            // surrounding line so a preserved space before an item still advances.
            let own_line = own_line::is_block(c);
            if own_line
                || matches!(c.computed.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
                || (n.computed.display == DISPLAY_INLINE_FLEX && c.computed.display == DISPLAY_BLOCK && !is_text_run(c))
            {
                self.atom(child, index, parent, own_line, InnerText { metrics: &mut *metrics, styled, font });
                continue;
            }
            self.items.push(InlineItem::Open(index));
            self.collect(child, Some(index), cs, metrics, styled, font);
            self.items.push(InlineItem::Close(index));
        }
    }
}

unsafe fn shown_handlers(n: &Node) -> u32 {
    let shown = n.children.iter().filter(|&&c| (*c).computed.display != DISPLAY_NONE);
    shown.fold(n.handlers, |mask, &c| mask | shown_handlers(&*c))
}

/// After a new handler in a paragraph, which needs no new layout.
pub(super) unsafe fn refresh_handlers(ptr: *mut Node) {
    if (*ptr).paragraph.is_some() {
        let handlers = shown_handlers(&*ptr);
        (*ptr).paragraph.as_mut().unwrap().handlers = handlers;
    }
}

unsafe fn prepare(
    ptr: *mut Node,
    metrics: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    font: Option<StyledFontMetricsFn>,
    basis: f32,
    room: MeasureWidth,
    reuse: bool,
) -> ParagraphState {
    #[cfg(test)]
    own_line_tests::PREPARED.with(|n| n.set(n.get() + 1));
    let root = &*ptr;
    let block = style(root, metrics.dpr);
    let mut b = Builder { inside: !reuse, ..Builder::default() };
    b.state.basis = basis;
    b.state.room = Some(room);
    // A relayout has about as many runs and boxes as the last one.
    if let Some(previous) = &root.paragraph {
        let (runs, boxes) = (previous.runs.len(), previous.boxes.len());
        b.state.runs.reserve(runs);
        b.state.boxes.reserve(boxes);
        b.boxes.reserve(boxes);
        b.items.reserve(runs + 2 * boxes);
    }
    b.state.handlers = shown_handlers(root);
    b.collect(ptr, None, block.clone(), metrics, styled, font);
    b.end_line();
    // The content of an inline-block (not `reuse`) is always drawn in pieces.
    let in_pieces = |state: &ParagraphState| !reuse || boxes::any_child_has_inline_box_paint(state, ptr);
    // A viewport or media change restyles every node. If only geometry
    // changed, break the existing shaped paragraph at its new width.
    if reuse && b.state.atoms.is_empty()
        && let Some(previous) = (*ptr).paragraph.as_mut()
        && previous.atoms.is_empty()
        && previous.runs == b.state.runs
        && previous.boxes == b.state.boxes
        && (!previous.joined_edge || previous.measured_apart == in_pieces(&b.state))
        && previous
            .shaped
            .as_ref()
            .is_some_and(|p| p.block() == &block && p.boxes() == b.boxes)
    {
        b.state.shaped = previous.shaped.take();
        (b.state.one_word, b.state.word_cut) = (previous.one_word, previous.word_cut);
        b.state.joined_edge = previous.joined_edge;
        b.state.joined_runs = std::mem::take(&mut previous.joined_runs);
        b.state.measured_apart = previous.measured_apart;
        return b.state;
    }
    for r in &b.state.runs {
        if let InlineItem::Text { text, .. } = &mut b.items[r.item] {
            text.clone_from(&r.text);
        }
    }
    if !b.state.atoms.is_empty() {
        let wraps = |inside: Option<usize>| match inside {
            Some(i) => !matches!((*b.state.boxes[i].0).computed.inherited.white_space, 1 | 2),
            None => block.white_space.wraps(),
        };
        InlineItem::mark_breaks(&mut b.items, |i| b.boxes[i].parent, wraps);
    }
    let mut start = 0;
    let mut offset = 0;
    for atom in &mut b.state.atoms {
        for item in &b.items[start..atom.item] {
            match item {
                InlineItem::Text { text, .. } => offset += text.encode_utf16().count(),
                InlineItem::Break { .. } => offset += 1,
                _ => {}
            }
        }
        atom.offset = offset;
        offset += 1;
        start = atom.item + 1;
    }
    let keeps_letters = !reuse || !b.state.atoms.is_empty();
    if keeps_letters && let Some(shaped) = Letters::again(ptr, &b.items, &b.boxes, &block) {
        b.state.shaped = Some(shaped);
        b.state.letters = Letters::of(b.items);
        return b.state;
    }
    #[cfg(test)]
    own_line_tests::SHAPED.with(|n| n.set(n.get() + 1));
    let levels = InlineParagraph::levels(&b.items, block.rtl);
    b.state.joined_edge = levels.is_some() && InlineParagraph::joins_across_texts(&b.items);
    b.state.measured_apart = b.state.joined_edge && in_pieces(&b.state);
    let joined = if b.state.joined_edge { InlineParagraph::joined_texts(&b.items) } else { Vec::new() };
    let runs = b.state.runs.iter().enumerate();
    let joins = runs.filter(|(_, r)| joined.iter().any(|texts| r.item > *texts.start() && r.item <= *texts.end()));
    b.state.joined_runs = joins.map(|(i, _)| i).collect();
    // The host draws a paragraph with a joined word as one text and breaks its lines itself: the core cannot move a letter.
    let moves_letters = !b.state.joined_edge || b.state.measured_apart;
    let mut kerning: Vec<(usize, f64)> = Vec::new();
    let mut keep = |at: usize, between: f32| {
        if between != 0. {
            kerning.push((at, between.into()));
        }
    };
    let installed = bake_text::TextSystem::installed();
    let backend = installed.clone().unwrap_or_else(|| {
        let mut backend = Advances::default();
        backend.has_tabs = b.state.runs.iter().any(|r| r.text.contains('\t'));
        backend.whole_words = root.paragraph.as_ref().is_some_and(|p| p.plain);
        backend.add_font(root, &block.text, metrics, font);
        for (&(child, _), bx) in b.state.boxes.iter().zip(&b.boxes) {
            backend.add_font(&*child, &bx.style, metrics, font);
        }
        // The host draws a joined word as one text, so it is measured as one: its letters have other widths then.
        let as_one = !b.state.measured_apart;
        let mut joined = joined.iter().filter(|_| as_one).peekable();
        let mut whole = String::new();
        let apart = Advances::default();
        let seams = InlineParagraph::seams(&apart, &b.items, &b.boxes, levels.as_deref());
        let mut seams = seams.filter(|_| moves_letters).peekable();
        for (i, item) in b.items.iter().enumerate() {
            match item {
                // One unit each: `append` takes its place in `levels` from the count of widths.
                InlineItem::Atomic { .. } | InlineItem::Block { .. } | InlineItem::Break { .. } => backend.widths.push(0.),
                InlineItem::Text { text, .. } => {
                    let mut text = text.as_str();
                    if let Some(texts) = joined.peek().filter(|texts| texts.contains(&i)) {
                        whole.push_str(text);
                        if i < *texts.end() {
                            continue;
                        }
                        joined.next();
                        text = &whole;
                    }
                    let run = b.state.runs.partition_point(|r| r.item < i);
                    let node = &*b.state.runs[run].node;
                    let seam = seams.next_if(|seam| !text.is_empty() && seam.at == backend.widths.len());
                    backend.append(node, text, levels.as_deref(), seam.as_ref(), metrics, styled);
                    if let Some(seam) = seam {
                        keep(seam.at, metrics.kerning(node, &seam, styled, None));
                    }
                    whole.clear();
                }
                InlineItem::Open(_) | InlineItem::Close(_) => {}
            }
        }
        b.state.one_word = backend.one_word && !block.rtl;
        if b.state.one_word && root.computed.text_overflow == 1 {
            b.state.word_advances = shaping::word_advances(root, &b.state.runs[0].text, metrics);
        }
        Arc::new(backend)
    });
    if let Some(installed) = installed.as_deref().filter(|_| moves_letters) {
        for seam in InlineParagraph::seams(installed, &b.items, &b.boxes, levels.as_deref()) {
            let run = b.state.runs.partition_point(|r| r.item < seam.item);
            keep(seam.at, metrics.kerning(&*b.state.runs[run].node, &seam, styled, Some(installed)));
        }
    }
    let shaped = InlineParagraph::with_levels(backend, &b.items, b.boxes, block, levels);
    // A word that joins over an edge is measured in another way when a part gets a box.
    if keeps_letters && !b.state.joined_edge {
        b.state.letters = Letters::of(b.items);
    }
    b.state.shaped = Some(shaped.with_kerning(kerning));
    b.state
}

pub(super) unsafe fn layout(
    ptr: *mut Node,
    width: MeasureWidth,
    metrics: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    font: Option<StyledFontMetricsFn>,
) -> (f32, f32) {
    let basis = match width { MeasureWidth::Definite(w) => w, _ => 0. };
    if (*ptr).paragraph.as_ref().is_some_and(|old| old.refresh && old.inputs.is_some()) && inputs::has_its_lines(ptr, metrics.dpr) {
        refresh_handlers(ptr);
        (*ptr).paragraph.as_mut().unwrap().refresh = false;
    }
    let old = (*ptr).paragraph.as_ref().unwrap();
    if old.refresh || old.shaped.is_none() || (old.relative_basis && old.basis != basis) || old.follows(width) {
        let mut prepared = prepare(ptr, metrics, styled, font, basis, width, true);
        if prepared.blocks_inside {
            prepared.inputs = inputs::Inputs::of(ptr, metrics.dpr);
        }
        let state = (*ptr).paragraph.as_mut().unwrap();
        let old = std::mem::replace(&mut **state, prepared);
        state.adopt(old);
    }
    let state = (*ptr).paragraph.as_mut().unwrap();
    let shared = (*ptr).shared_line_limit.filter(|_| state.plain);
    let limit = usize::from(shared.unwrap_or((*ptr).computed.number_of_lines));
    if state.width != Some(width) || state.limit != limit {
        layout_lines(state, width, limit);
    }
    (state.fitting_width(width) as f32, state.layout.height as f32)
}

fn layout_lines(state: &mut ParagraphState, width: MeasureWidth, limit: usize) {
    state.width = Some(width);
    state.limit = limit;
    state.positioned = false;
    let metrics: Vec<AtomicMetrics> = state.atoms.iter().map(|a| a.geometry.metrics).collect();
    let shaped = state.shaped.as_ref().unwrap();
    let mut result = match width {
        MeasureWidth::MaxContent => shaped.layout(None, &metrics),
        MeasureWidth::MinContent => shaped.layout_min_content(&metrics),
        MeasureWidth::Definite(w) => shaped.layout(Some(w as f64), &metrics),
    };
    if state.holds_blocks {
        let width = if let MeasureWidth::Definite(w) = width { w } else { f32::INFINITY };
        state.rooms = own_line::splice_lines(&mut state.atoms, &mut result, width);
    }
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

/// `rtl`: the direction `text` is drawn in.
pub(super) unsafe fn measure_inline_str(
    n: &Node,
    text: &str,
    rtl: bool,
    m: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
) -> f32 {
    if text.is_empty() {
        return 0.0;
    }
    if let Some(sys) = bake_text::TextSystem::installed() {
        let block = BlockStyle { rtl, ..style(n, m.dpr) };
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
    // The other measure calls do not take a direction and read the text from left to right.
    let directed = m.run_advances.filter(|_| rtl).and_then(|shape| shaping::shape_run(n, text, RunDirection::One { rtl }, shape));
    let base = if let Some(widths) = directed {
        widths.iter().sum::<f32>()
    } else {
        styled
            .and_then(|cb| m.styled(cb, n, text, 1, f32::INFINITY, numeric))
            .unwrap_or_else(|| m.measure(Some(n), text, i.font_size, i.font_weight, 1, f32::INFINITY))
            .0
    };
    if i.letter_spacing.abs() > 0.001 {
        (base + i.letter_spacing * text.chars().count() as f32).max(0.0)
    } else {
        base
    }
}
