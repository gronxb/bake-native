//! One Taffy leaf per Text paragraph. Descendant Text nodes retain DOM geometry
//! and event identity, but never create competing host text views.
use super::*;
use crate::text_extras::inherited_font_synthesis;
use bake_host::{ResolvedTextRun, paint::PaintItem};
use bake_text::inline::{
    AtomicMetrics, BoxFragment, InlineBox, InlineItem, InlineLayout, InlineLine, InlineParagraph, VerticalAlign,
};
use bake_text::{BlockStyle, LineHeight, TextAlign, TextStyle, WhiteSpace};
use line_count::LineCount;
use measurement::Measurement;

mod boxes;
mod ellipsis;
#[cfg(test)]
mod ellipsis_doc_tests;
#[cfg(test)]
mod ellipsis_sign_tests;
mod fragments;
mod geometry;
mod image;
#[cfg(test)]
mod image_doc_tests;
#[cfg(test)]
mod joined_doc_tests;
mod known_widths;
pub(super) mod kerning;
#[cfg(test)]
mod kerning_doc_tests;
#[cfg(test)]
mod mixed_fonts_tests;
mod placement;
#[cfg(test)]
mod placement_doc_tests;
#[cfg(test)]
mod rtl_doc_tests;
mod shaping;
#[cfg(test)]
mod tests;
pub use boxes::InlineBoxPaint;
pub(crate) use image::paragraph_of_image;
pub(super) use image::{image_insets, opacity_of_spans};
use shaping::Advances;
pub use shaping::RunDirection;

/// `images`: the host draws an image in a line of text (`NativeHostConfig::INLINE_IMAGES`).
pub(super) unsafe fn is_paragraph(n: &Node, images: bool) -> bool {
    // A leaf keeps its plain state until the next layout, also when it has children by then.
    let is_span = |c: *mut Node| (*c).paragraph.as_ref().is_some_and(|p| !p.plain);
    n.kind == Tag::Text
        && !n.children.is_empty()
        && n.children
            .iter()
            .any(|&c| (*c).text.is_some() || is_span(c) || images && image::is_inline(&*c))
        && n.computed.display != DISPLAY_GRID
        && (n.computed.display != DISPLAY_INLINE_FLEX || (!n.parent.is_null() && (*n.parent).kind == Tag::Text))
        && !(n.computed.display == DISPLAY_FLEX
            && (n.style.get(StyleKey::Display).is_some()
                || n.css_computed
                    .as_ref()
                    .is_some_and(|s| s.declared.contains_key("display"))))
        && n.children
            .iter()
            .all(|&c| (*c).kind == Tag::Text && ((*c).children.is_empty() || is_span(c))
                || images && image::fits(n, &*c))
}

#[derive(Default)]
pub(crate) struct ParagraphState {
    pub(crate) layout: InlineLayout,
    shaped: Option<InlineParagraph>,
    pub(super) refresh: bool,
    width: Option<MeasureWidth>,
    /// Of the paragraph and of the texts inside it: the host has one view for all of them.
    pub(super) handlers: u32,
    runs: Vec<Run>,
    boxes: Vec<(*mut Node, Option<usize>)>,
    hits: Vec<(usize, LayoutNodeId, Frame)>,
    /// Where the ellipsis is, from the border box as in `hits`.
    ellipsis_box: Option<Frame>,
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
    images: Vec<image::InlineImage>,
    /// The width it was prepared for. `basis` is that width, or 0 if it is not definite.
    available: Option<MeasureWidth>,
    basis: f32,
    positioned: bool,
    relative_basis: bool,
    /// An image has a percentage as its width, which depends on `available` also where `basis` is 0.
    relative_image: bool,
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
        bake_text::line_fits(self.layout.width, width.into(), scale.into())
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
        let inside = |f: &Frame| x >= f.x && y >= f.y && x < f.x + f.w && y < f.y + f.h;
        let on_ellipsis = self.ellipsis_box.as_ref().is_some_and(inside);
        let &(_, id, _) = self
            .hits
            .iter()
            .filter(|(index, _, f)| inside(f) && !self.draws_image(*index) && !(on_ellipsis && self.hides_box(*index)))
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

    /// An atomic inline is one item, and like a letter for the spaces around it.
    fn push_atomic(&mut self, parent: Option<usize>, vertical_align: VerticalAlign, nowrap: bool) -> usize {
        if let Some(i) = self.pending_space.take() {
            self.state.runs[i].text.push(' ');
        }
        self.has_text = true;
        self.items.push(InlineItem::Atomic { parent, vertical_align, nowrap });
        self.items.len() - 1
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
        let nowrap = !s.white_space.wraps();
        if let Some(raw) = n.text.as_deref() {
            let transformed = apply_text_transform(raw, n.computed.inherited.text_transform);
            self.push(ptr, &transformed, s.white_space);
            self.items.push(InlineItem::Text {
                text: String::new(),
                style: s.text,
                parent,
                nowrap,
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
            // The build refuses `vertical-align`, and such a text stands on the baseline. It still ends the shaping.
            let vertical_align = c.css_computed.as_deref().map(|css| css.vertical_align);
            bx.shaped_apart = vertical_align.is_some_and(|align| align != bake_css::CssVerticalAlign::Baseline);
            let vertical_align = bx.vertical_align;
            self.boxes.push(bx);
            if c.kind == Tag::Image {
                self.push_image(child, index, parent, nowrap, dpr);
                continue;
            }
            // The cascade blockifies flex items. Keep anonymous runs in the
            // surrounding line so a preserved space before an item still advances.
            if matches!(c.computed.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
                || (n.computed.display == DISPLAY_INLINE_FLEX && c.computed.display == DISPLAY_BLOCK && !is_text_run(c))
            {
                let item = self.push_atomic(parent, vertical_align, nowrap);
                let own_width = geometry::content_width(&c.computed, self.state.basis);
                let available = match (own_width, self.state.available) {
                    (Some(width), _) => MeasureWidth::Definite(width),
                    (None, Some(MeasureWidth::MinContent)) => MeasureWidth::MinContent,
                    (None, _) => MeasureWidth::MaxContent,
                };
                let mut inner = prepare(child, metrics, styled, font, available, false);
                layout_lines(&mut inner, MeasureWidth::MaxContent, 0);
                // A percentage is as `auto` for the width of the box, and then it counts from that width (CSS Sizing 3 §5.2.1).
                if available == MeasureWidth::MaxContent && (inner.relative_basis || inner.relative_image) {
                    let width = inner.layout.width;
                    inner = prepare(child, metrics, styled, font, MeasureWidth::Definite(width as f32), false);
                    layout_lines(&mut inner, MeasureWidth::MaxContent, 0);
                    inner.layout.width = width;
                }
                inner.position();
                let geometry = geometry::atomic(&c.computed, &self.boxes[index], self.state.basis, &inner.layout);
                self.state.relative_basis |= inner.relative_basis;
                self.state.relative_image |= inner.relative_image;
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
                self.state.add_images(inner.images, start);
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

unsafe fn shown_handlers(n: &Node) -> u32 {
    // An image has a view of its own for its handlers.
    let shown = n.children.iter().filter(|&&c| (*c).computed.display != DISPLAY_NONE && (*c).kind != Tag::Image);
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
    available: MeasureWidth,
    reuse: bool,
) -> ParagraphState {
    let root = &*ptr;
    let block = style(root, metrics.dpr);
    let mut b = Builder::default();
    b.state.available = Some(available);
    b.state.basis = basis_of(available);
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
                InlineItem::Atomic { .. } | InlineItem::Break { .. } => backend.widths.push(0.),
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
    let shaped = InlineParagraph::with_levels(backend, b.items, b.boxes, block, levels);
    b.state.shaped = Some(shaped.with_kerning(kerning));
    b.state
}

fn basis_of(available: MeasureWidth) -> f32 {
    match available { MeasureWidth::Definite(w) => w, _ => 0. }
}

pub(super) unsafe fn layout(
    ptr: *mut Node,
    width: MeasureWidth,
    metrics: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    font: Option<StyledFontMetricsFn>,
) -> (f32, f32) {
    let old = (*ptr).paragraph.as_ref().unwrap();
    if old.refresh || old.shaped.is_none() || (old.relative_basis && old.basis != basis_of(width))
        || (old.relative_image && old.available != Some(width))
    {
        let prepared = prepare(ptr, metrics, styled, font, width, true);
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
    (state.layout.width as f32, state.layout.height as f32)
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
