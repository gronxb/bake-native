//! The CSS inline formatting context: text runs, inline boxes and atomic inlines
//! (inline-block, inline-flex, controls, ...) sharing line boxes, laid out the way Blink does.
//!
//! An [`InlineParagraph`] is the content of one block container whose children are inline-level:
//! a flat list of [`InlineItem`]s in document order (text, the start and end of non-atomic inline
//! boxes, atomic inlines, forced breaks) and the styles of its inline boxes. It is shaped once,
//! as one paragraph: text, U+FFFC for each atomic inline and U+000A for each forced break, so
//! soft wrap opportunities come from the same shared rules as [`TextLayout`]. A line may break on
//! both sides of an atomic inline, whatever touches it, unless `nowrap` holds it
//! ([`InlineItem::mark_breaks`]), as in Chromium.
//!
//! [`InlineParagraph::layout`] lays it out at a content-box width with the atomic inlines' margin
//! boxes and baselines (the caller lays those out first):
//! - **Line breaking.** Greedy, at soft wrap opportunities, as [`TextLayout`]: the fit width of a
//!   candidate is the sum of its text pieces, atomic inlines and inline-box edges (inline-start /
//!   end margin + border + padding), trailing white space hanging.
//! - **Inline sizes.** As Blink's items: every text piece of a line is as wide as its shaped
//!   advance rounded up to the layout unit (1/64 px); pieces, atomic inlines and edges follow each
//!   other. Kerning between two texts of one font ([`Seam`]) moves the piece on the right.
//! - **Line boxes.** The root inline box (the block's font and `line-height`: the strut), every
//!   inline box with content on the line and every atomic inline contribute their layout bounds
//!   around their baseline, shifted by `vertical-align`; `top` / `bottom` subtrees are aligned
//!   to the line box afterwards and can only make it taller. Font ascent and descent are rounded
//!   to whole pixels and the half-leading above the text is floored, as Blink does.
//! - **`text-align`** offsets each line in the content box (never to the left of it).
//!
//! The result positions text fragments (one per text piece per line: what a host draws as a
//! single-line text view), inline-box fragments (border boxes per line) and atomic inlines.

use std::sync::Arc;

use crate::backend::TextBackend;
use crate::{layout::TextLayout, line_fit::{layout_unit, line_fits, snapped_width}};
use crate::line_search::{Floor, LineSearch};
use crate::style::{BlockStyle, LineHeight, OverflowWrap, TextAlign, TextRun, TextStyle, WhiteSpace, round_device};

mod bidi;
mod box_metrics;
mod line;
mod own_line;
mod seams;
use bidi::{BoxSpan, split_runs};
use box_metrics::{BoxMetrics, at_scale, layout_unit_div, layout_unit_floor};
use line::Piece;
use own_line::{Block, Flow};
pub use own_line::{BlockMargins, Margin};
pub use seams::Seam;

/// `vertical-align` of an inline box or atomic inline.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum VerticalAlign {
    #[default]
    Baseline,
    Sub,
    Super,
    TextTop,
    TextBottom,
    Middle,
    Top,
    Bottom,
    /// Raise by px (negative lowers).
    Px(f64),
    /// Raise by a fraction of the box's own `line-height`.
    Percent(f64),
}

/// A non-atomic inline box (`<span>`): its font and line-height, `vertical-align` and edges.
#[derive(Clone, Debug, PartialEq)]
pub struct InlineBox {
    /// The enclosing inline box (None: the root inline box of the block). Must precede this one.
    pub parent: Option<usize>,
    pub style: TextStyle,
    pub line_height: LineHeight,
    pub vertical_align: VerticalAlign,
    /// Its text is shaped apart from the text around it, whatever its edges are.
    pub shaped_apart: bool,
    /// The box's own `direction`: its inline-start side is the right one.
    pub rtl: bool,
    /// Inline-start / inline-end margin, border and padding (px), `[start, end]`.
    pub margin: [f64; 2],
    pub border: [f64; 2],
    pub padding: [f64; 2],
    /// Block-start / block-end border + padding (px): only the fragments' border boxes use them.
    pub block_edges: [f64; 2],
}

impl InlineBox {
    /// Margin, border and padding of the inline-start (0) or inline-end (1) side.
    fn edge(&self, side: usize) -> f64 {
        self.margin[side] + self.border[side] + self.padding[side]
    }
}

/// One piece of inline content, in document order.
#[derive(Clone, Debug, PartialEq)]
pub enum InlineItem {
    /// Text (white space already collapsed) in inline box `parent`. `nowrap`: its own
    /// `white-space` does not wrap (`nowrap` / `pre` inside a block that wraps): no soft wrap
    /// opportunity after any of its characters.
    Text { text: String, style: TextStyle, parent: Option<usize>, nowrap: bool },
    /// The start / end of inline box `i`.
    Open(usize),
    Close(usize),
    /// The next atomic inline (they are numbered in order: 0, 1, ...). `breaks`: whether a line may break before it and
    /// after it ([`InlineItem::mark_breaks`]).
    Atomic { parent: Option<usize>, vertical_align: VerticalAlign, breaks: [bool; 2] },
    /// A forced line break (`<br>`).
    Break { parent: Option<usize> },
    /// The next atomic inline is a block: it has a line of its own, without a strut. The caller puts a `Break` before it
    /// when something is on that line already, and leaves out the white space on both sides. Its metrics have no vertical
    /// margins: they collapse with the ones of the blocks beside it.
    Block { parent: Option<usize>, margins: BlockMargins },
}

impl InlineItem {
    /// Says for each atomic inline whether a line may break beside it. `wraps`: whether the `white-space` of an inline box,
    /// or of the block for `None`, does; `parent_of`: the box around a box.
    ///
    /// Chromium breaks between two items when the one before wraps, or when a box that ends between them stands in one that
    /// wraps. The item after has no say, and neither has the `white-space` of the atomic inline itself. A space after the
    /// atomic inline is the exception: there only the box around the atomic inline counts.
    pub fn mark_breaks(items: &mut [InlineItem], parent_of: impl Fn(usize) -> Option<usize>, wraps: impl Fn(Option<usize>) -> bool) {
        let mut may_break = true;
        // The atomic inline just before, and whether the box around it wraps.
        let mut last: Option<(usize, bool)> = None;
        for i in 0..items.len() {
            match &items[i] {
                InlineItem::Open(_) => continue,
                InlineItem::Text { text, .. } if text.is_empty() => continue,
                InlineItem::Close(b) => {
                    may_break |= wraps(parent_of(*b));
                    continue;
                }
                _ => {}
            }
            if let Some((atomic, around)) = last.take() {
                let space = matches!(&items[i], InlineItem::Text { text, .. } if text.starts_with(' '));
                if let InlineItem::Atomic { breaks, .. } = &mut items[atomic] {
                    breaks[1] = if space { around } else { may_break };
                }
            }
            may_break = match &mut items[i] {
                InlineItem::Atomic { parent, breaks, .. } => {
                    breaks[0] = may_break;
                    let around = wraps(*parent);
                    last = Some((i, around));
                    around
                }
                InlineItem::Text { nowrap, .. } => !*nowrap,
                _ => true,
            };
        }
    }
}

/// An atomic inline's margin box as laid out by the caller.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct AtomicMetrics {
    pub width: f64,
    pub height: f64,
    /// Baseline from the margin box's top (the bottom margin edge when it has none).
    pub baseline: f64,
}

/// One line box, in the content box.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InlineLine {
    /// UTF-16 range of the paragraph.
    pub start: usize,
    pub end: usize,
    pub top: f64,
    pub height: f64,
    /// The root inline box's baseline (from the content box top).
    pub baseline: f64,
    /// `text-align` offset.
    pub x: f64,
    /// Content width without hanging white space.
    pub width: f64,
}

/// A text piece on one line: one single-line text view.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextFragment {
    /// The [`InlineItem::Text`] it belongs to.
    pub item: usize,
    /// UTF-16 range of the paragraph (white space at the end of the line included).
    pub start: usize,
    pub end: usize,
    /// UTF-16 offset of `start` in the item's text.
    pub item_offset: usize,
    pub line: usize,
    pub x: f64,
    pub width: f64,
    /// Baseline (from the content box top).
    pub baseline: f64,
    /// The run font's ascent and descent, rounded (Blink's text content area).
    pub ascent: f64,
    pub descent: f64,
    /// Its characters go from right to left (an odd embedding level). The direction of the text
    /// itself, not CSS `direction`: Latin text and digits in a Hebrew line are left to right.
    pub rtl: bool,
}

/// The border box of an inline box on one line.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BoxFragment {
    pub inline_box: usize,
    pub line: usize,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// The box starts / ends on this line (its inline-start / end edges are drawn here).
    pub first: bool,
    pub last: bool,
}

/// A laid-out paragraph.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct InlineLayout {
    /// The widest line (layout units, rounded up) and the lines' total height.
    pub width: f64,
    pub height: f64,
    pub lines: Vec<InlineLine>,
    pub fragments: Vec<TextFragment>,
    pub boxes: Vec<BoxFragment>,
    /// Margin-box top-left of every atomic inline, in order. Of a block: its border-box top.
    pub atomics: Vec<(f64, f64)>,
    /// The margins at the top and the bottom that `height` has in it. They collapse with the ones around a block that has
    /// no edge there.
    pub margins: BlockMargins,
}

impl InlineLayout {
    pub fn first_baseline(&self) -> Option<f64> {
        self.lines.first().map(|l| l.baseline)
    }
    pub fn last_baseline(&self) -> Option<f64> {
        self.lines.last().map(|l| l.baseline)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    Text,
    Open(usize),
    Close(usize),
    Atomic(usize),
    Block(usize),
    Break,
}

/// An item with its UTF-16 range in the paragraph (markers: an empty range at their offset).
/// A text item of a bidi paragraph is split at embedding level changes (Blink's items are bidi
/// runs): `source` is the [`InlineItem`] it comes from, which starts at `source_start`.
#[derive(Clone, Copy, Debug)]
struct Item {
    kind: Kind,
    start: usize,
    end: usize,
    parent: Option<usize>,
    vertical_align: VerticalAlign,
    source: usize,
    source_start: usize,
    /// UAX #9 embedding level (0 when the paragraph has no bidi).
    level: u8,
}

/// The shaped content of one inline formatting context.
pub struct InlineParagraph {
    text: TextLayout,
    items: Vec<Item>,
    boxes: Vec<InlineBox>,
    box_metrics: Vec<BoxMetrics>,
    root: BoxMetrics,
    /// Fonts of text items (rounded ascent / descent), by item index.
    text_metrics: Vec<(f64, f64)>,
    block: BlockStyle,
    atomic_count: usize,
    /// The blocks among them, in order.
    blocks: Vec<Block>,
    /// `[open offset, close offset]` of every inline box.
    box_range: Vec<(usize, usize)>,
    /// Soft wrap opportunities (the paragraph's, without those that a `nowrap` text or box forbids).
    breaks: Vec<usize>,
    /// `overflow-wrap` cuts a word that is wider than its line: which UTF-16 units are in a `nowrap` text. None: no word
    /// is cut.
    cuts: Option<Vec<bool>>,
    /// The paragraph has right-to-left content or base direction, or a box in it is right to
    /// left (its start edge is on the right): lines are reordered into
    /// visual order (UAX #9 L1 / L2) with the items' levels.
    bidi: bool,
    /// The base (paragraph) embedding level: 1 for `direction: rtl`.
    base_level: u8,
    /// The kerning between two texts ([`Seam`]), by the UTF-16 offset where the second one starts.
    kerning: Vec<(usize, f64)>,
}

const NEWLINE: u16 = 0x0A;
const SPACE: u16 = 0x20;

impl InlineParagraph {
    /// `levels`: what [`InlineParagraph::levels`] gives for `items`.
    pub fn with_levels(backend: Arc<dyn TextBackend>, items: Vec<InlineItem>, boxes: Vec<InlineBox>, block: BlockStyle, levels: Option<Vec<u8>>) -> InlineParagraph {
        let style_of = |parent: Option<usize>| parent.map_or(&block.text, |b| &boxes[b].style).clone();
        let mut runs: Vec<TextRun> = Vec::new();
        let mut out = Vec::with_capacity(items.len());
        let mut offset = 0usize;
        let mut atomic_count = 0;
        let mut blocks = Vec::new();
        let mut text_metrics = Vec::with_capacity(items.len());
        let mut box_range = vec![(0usize, 0usize); boxes.len()];
        for item in &items {
            let (kind, len, parent, va) = match item {
                InlineItem::Text { text, style, parent, .. } => {
                    let len = text.encode_utf16().count();
                    if len > 0 {
                        runs.push(TextRun::new(text.clone(), style.clone()));
                    }
                    let m = backend.device_font_metrics(style);
                    text_metrics.push((round_device(m.ascent, style.scale), round_device(m.descent, style.scale)));
                    (Kind::Text, len, *parent, VerticalAlign::Baseline)
                }
                InlineItem::Open(b) => {
                    box_range[*b].0 = offset;
                    text_metrics.push((0.0, 0.0));
                    (Kind::Open(*b), 0, boxes[*b].parent, VerticalAlign::Baseline)
                }
                InlineItem::Close(b) => {
                    box_range[*b].1 = offset;
                    text_metrics.push((0.0, 0.0));
                    (Kind::Close(*b), 0, boxes[*b].parent, VerticalAlign::Baseline)
                }
                InlineItem::Atomic { parent, vertical_align, .. } => {
                    runs.push(TextRun::new("\u{FFFC}", style_of(*parent)));
                    atomic_count += 1;
                    text_metrics.push((0.0, 0.0));
                    (Kind::Atomic(atomic_count - 1), 1, *parent, *vertical_align)
                }
                InlineItem::Block { parent, margins } => {
                    // It ends its line, as a line feed does.
                    runs.push(TextRun::new("\n", style_of(*parent)));
                    blocks.push(Block { at: offset, atomic: atomic_count, margins: *margins });
                    atomic_count += 1;
                    text_metrics.push((0.0, 0.0));
                    (Kind::Block(atomic_count - 1), 1, *parent, VerticalAlign::Baseline)
                }
                InlineItem::Break { parent } => {
                    runs.push(TextRun::new("\n", style_of(*parent)));
                    text_metrics.push((0.0, 0.0));
                    (Kind::Break, 1, *parent, VerticalAlign::Baseline)
                }
            };
            let source = out.len();
            out.push(Item { kind, start: offset, end: offset + len, parent, vertical_align: va, source, source_start: offset, level: 0 });
            offset += len;
        }
        let box_metrics =
            boxes.iter().map(|b| BoxMetrics::new(&backend.device_font_metrics(&b.style), backend.x_height(&b.style), &b.style, &b.line_height)).collect();
        let root = BoxMetrics::new(&backend.device_font_metrics(&block.text), backend.x_height(&block.text), &block.text, &block.line_height);
        let text = TextLayout::new(backend, runs, block.clone());
        debug_assert_eq!(text.utf16().len(), offset);
        let mut nowrap = vec![false; offset];
        // Beside an atomic inline, by offset. Two of them in a row say the same about the place between them.
        let mut beside: Vec<(usize, bool)> = Vec::new();
        for (item, it) in items.iter().zip(&out) {
            match item {
                InlineItem::Text { nowrap: true, .. } => nowrap[it.start..it.end].fill(true),
                InlineItem::Atomic { breaks, .. } => beside.extend([(it.start, breaks[0]), (it.end, breaks[1])]),
                _ => {}
            }
        }
        let may_break = |p: usize| match beside.binary_search_by_key(&p, |&(at, _)| at) {
            _ if p == 0 => true,
            // The space at the end of a `nowrap` text holds what follows.
            Ok(i) => beside[i].1 && !(nowrap[p - 1] && text.utf16()[p - 1] == SPACE),
            // The space at the start of one stays on the line of the atomic inline before it.
            Err(i) => !nowrap[p - 1] || (text.utf16()[p - 1] == SPACE && i > 0 && beside[i - 1] == (p - 1, true)),
        };
        let breaks = text.break_opportunities().iter().copied().filter(|&p| may_break(p)).collect();
        let cuts = (block.overflow_wrap != OverflowWrap::Normal).then_some(nowrap);
        let base_level = u8::from(block.rtl);
        let bidi = levels.is_some() || boxes.iter().any(|b| b.rtl);
        let out = match levels { Some(levels) => split_runs(out, &levels), None => out };
        InlineParagraph { text, items: out, boxes, box_metrics, root, text_metrics, block, atomic_count, blocks, box_range, breaks, cuts, bidi, base_level, kerning: Vec::new() }
    }

    /// Atomic inlines in the paragraph.
    pub fn atomic_count(&self) -> usize {
        self.atomic_count
    }

    /// The paragraph's UTF-16 text (U+FFFC for atomic inlines, U+000A for forced breaks).
    pub fn utf16(&self) -> &[u16] {
        self.text.utf16()
    }

    /// The text of a fragment (without a forced break).
    pub fn fragment_text(&self, f: &TextFragment) -> String {
        let t = &self.text.utf16()[f.start..f.end];
        let t = t.strip_suffix(&[NEWLINE]).unwrap_or(t);
        String::from_utf16_lossy(t)
    }

    pub fn block(&self) -> &BlockStyle {
        &self.block
    }

    pub fn boxes(&self) -> &[InlineBox] {
        &self.boxes
    }

    fn len(&self) -> usize {
        self.text.utf16().len()
    }

    /// Greedy line breaking at `width` (None: only forced breaks). A candidate fits when the sum of
    /// its pieces' layout-unit widths is at most `width` plus one layout unit, as in LayoutNG
    /// (`LineBreaker::AvailableWidthToFit` is `AvailableWidth().AddEpsilon()`): pieces of
    /// 71.390625 + 95.625 + 227.015625 = 394.03125 px do not fit 394 px.
    /// `cuts`: [`InlineParagraph::cuts`], when a word may be cut.
    fn break_lines(&self, width: Option<f64>, atomics: &[AtomicMetrics], cuts: Option<&[bool]>) -> Vec<(usize, usize)> {
        let room = width.filter(|_| self.block.white_space.wraps());
        let floor = || self.floor(atomics);
        let mut search = LineSearch::new(self.text.utf16(), room.unwrap_or(f64::INFINITY), &floor);
        // Beside a `nowrap` text, but not inside it.
        let word_cuts = || self.text.word_cuts(|i| cuts.is_none_or(|nowrap| !(nowrap[i - 1] && nowrap[i])));
        let mut lines = Vec::new();
        let mut start = 0;
        while start < self.len() {
            let end = match room {
                Some(w) => search.line(start, &self.breaks, if cuts.is_some() { Some(&word_cuts) } else { None }, |end, _| {
                    line_fits(self.line_width(start, end, atomics), w, self.block.text.scale)
                }),
                None => search.hard_end(start),
            };
            lines.push((start, end));
            start = end;
        }
        lines
    }

    /// How wide the parts of the paragraph are at least, for [`LineSearch`].
    fn floor(&self, atomics: &[AtomicMetrics]) -> Floor {
        let mut items = self.items.iter().filter(|it| !matches!(it.kind, Kind::Text | Kind::Block(_) | Kind::Break)).peekable();
        let mut kerning = self.kerning.iter().peekable();
        // Most places have neither.
        let mut next = 0;
        Floor::new(self.len(), |at| {
            if at < next {
                return (self.text.least_gain(at), 0.0);
            }
            let (mut atomic, mut below) = (None, 0.0);
            while let Some(it) = items.next_if(|it| it.start <= at) {
                match it.kind {
                    Kind::Open(b) => below += self.boxes[b].edge(0).min(0.0),
                    Kind::Close(b) => below += self.boxes[b].edge(1).min(0.0),
                    Kind::Atomic(k) => atomic = Some(atomics.get(k).map_or(0.0, |a| a.width)),
                    Kind::Text | Kind::Block(_) | Kind::Break => {}
                }
            }
            while let Some(&(_, between)) = kerning.next_if(|&&(offset, _)| offset <= at) {
                // Rounding can take one unit more.
                below += between.min(0.0) - layout_unit(self.block.text.scale);
            }
            next = items.peek().map_or(usize::MAX, |it| it.start).min(kerning.peek().map_or(usize::MAX, |&&(offset, _)| offset));
            (atomic.unwrap_or_else(|| self.text.least_gain(at)), below)
        })
    }

    /// Widest line when lines break only at forced breaks (max-content) or at every soft wrap
    /// opportunity (min-content), in layout units.
    pub fn intrinsic_width(&self, min_content: bool, atomics: &[AtomicMetrics]) -> f64 {
        let lines = self.break_lines(min_content.then_some(0.0), atomics, self.min_content_cuts());
        let w = lines.iter().map(|&(s, e)| self.line_width(s, e, atomics)).fold(0.0, f64::max);
        snapped_width(w, self.block.text.scale)
    }

    /// Only the cuts of `anywhere` make the min-content width smaller (Chromium).
    fn min_content_cuts(&self) -> Option<&[bool]> {
        self.cuts.as_deref().filter(|_| self.block.overflow_wrap == OverflowWrap::Anywhere)
    }

    /// Shift of a box's baseline below its parent's baseline for `va` (top / bottom: 0, aligned
    /// later). `above` / `below`: the box's own layout bounds; `line_height` its own.
    fn shift(va: VerticalAlign, parent: &BoxMetrics, above: f64, below: f64, line_height: f64) -> f64 {
        match va {
            VerticalAlign::Baseline | VerticalAlign::Top | VerticalAlign::Bottom => 0.0,
            // Blink: font size / 5 (or 3) + 1, in device px at the parent's scale.
            VerticalAlign::Sub => at_scale(parent.scale, parent.font_size, |v| layout_unit_div(v, 5.0) + 1.0),
            VerticalAlign::Super => -at_scale(parent.scale, parent.font_size, |v| layout_unit_div(v, 3.0) + 1.0),
            VerticalAlign::TextTop => above - parent.ascent,
            VerticalAlign::TextBottom => parent.descent - below,
            VerticalAlign::Middle => at_scale(parent.scale, above - below, |v| layout_unit_div(v, 2.0)) - parent.half_x_height,
            VerticalAlign::Px(v) => -v,
            VerticalAlign::Percent(p) => -at_scale(parent.scale, p * line_height, layout_unit_floor),
        }
    }

    fn metrics_of(&self, b: Option<usize>) -> &BoxMetrics {
        b.map_or(&self.root, |b| &self.box_metrics[b])
    }

    /// Lays the paragraph out in a content box `width` wide (None: max-content). `atomics`: the
    /// margin boxes of the atomic inlines, in order.
    pub fn layout(&self, width: Option<f64>, atomics: &[AtomicMetrics]) -> InlineLayout {
        self.layout_with(width, atomics, self.cuts.as_deref())
    }

    /// As narrow as its content lets it be. A box without width can have more lines: `break-word` cuts words there.
    pub fn layout_min_content(&self, atomics: &[AtomicMetrics]) -> InlineLayout {
        self.layout_with(Some(0.0), atomics, self.min_content_cuts())
    }

    fn layout_with(&self, width: Option<f64>, atomics: &[AtomicMetrics], cuts: Option<&[bool]>) -> InlineLayout {
        let ranges = self.break_lines(width, atomics, cuts);
        let mut out = InlineLayout { atomics: vec![(0.0, 0.0); self.atomic_count], ..Default::default() };
        let n_boxes = self.boxes.len();
        let mut top = 0.0;
        let mut max_width: f64 = 0.0;
        let mut flow = (!self.blocks.is_empty()).then(|| Flow::new(&self.blocks));
        for (li, &(s, e)) in ranges.iter().enumerate() {
            if let Some(flow) = &mut flow {
                if let Some(block) = flow.block_at(s) {
                    let size = atomics.get(block.atomic).copied().unwrap_or_default();
                    let y = flow.place(block, size.height, &mut top);
                    out.atomics[block.atomic] = (0.0, y);
                    out.lines.push(InlineLine { start: s, end: e, top: y, height: size.height, baseline: y + size.baseline, x: 0.0, width: size.width });
                    max_width = max_width.max(size.width);
                    continue;
                }
                flow.line(&mut top);
            }
            let last = li + 1 == ranges.len();
            let line_width = self.line_width(s, e, atomics);
            max_width = max_width.max(line_width);
            let rtl = self.block.rtl;
            let x0 = match (width, self.block.text_align.physical(rtl)) {
                // Too long for the box: start-aligned, overflowing on the left in rtl.
                (Some(w), _) if rtl && line_width > w => w - line_width,
                (Some(w), TextAlign::Center) => {
                    at_scale(self.block.text.scale, (w - line_width).max(0.0), |rest| layout_unit_div(rest, 2.0))
                }
                (Some(w), TextAlign::Right) => (w - line_width).max(0.0),
                _ => 0.0,
            };
            // Horizontal pass: pieces in order.
            let mut pieces: Vec<Piece> = Vec::new();
            // Collapsible white space at the end of a line is removed (Blink: no width, no
            // fragment); preserved white space stays where it is.
            let collapsible = matches!(self.block.white_space, WhiteSpace::Normal | WhiteSpace::Nowrap | WhiteSpace::PreLine);
            let clip = if collapsible { self.trim(s, e) } else { e };
            self.walk(s, e, clip, last, atomics, |piece| pieces.push(Piece { x: x0 + piece.x, ..piece }));
            // Visual order: the pieces move, their widths (and so the line's) stay.
            let spans = self.bidi.then(|| self.reorder(&mut pieces, x0));
            // Boxes with content on the line (and their ancestors).
            let mut present = vec![false; n_boxes];
            let mark = |mut b: Option<usize>, present: &mut Vec<bool>| {
                while let Some(i) = b {
                    if present[i] {
                        break;
                    }
                    present[i] = true;
                    b = self.boxes[i].parent;
                }
            };
            for p in &pieces {
                let it = &self.items[p.item];
                match it.kind {
                    Kind::Open(bx) | Kind::Close(bx) => mark(Some(bx), &mut present),
                    _ => mark(it.parent, &mut present),
                }
            }
            // Baselines relative to the root baseline (0), per alignment group: the line, or a
            // `top` / `bottom` aligned box and its descendants.
            let mut rel = vec![0.0; n_boxes];
            let mut group: Vec<Option<usize>> = vec![None; n_boxes];
            // (min top, max bottom) of the line group and of each top/bottom group (by box).
            let mut line_ext = (-self.root.above, self.root.below);
            let mut groups: Vec<(usize, VerticalAlign, f64, f64)> = Vec::new();
            let extend = |ext: &mut (f64, f64), a: f64, b: f64| {
                ext.0 = ext.0.min(a);
                ext.1 = ext.1.max(b);
            };
            for bx in 0..n_boxes {
                if !present[bx] {
                    continue;
                }
                let b = &self.boxes[bx];
                let m = &self.box_metrics[bx];
                let parent = self.metrics_of(b.parent);
                let (base, g) = match b.parent {
                    Some(p) => (rel[p], group[p]),
                    None => (0.0, None),
                };
                if matches!(b.vertical_align, VerticalAlign::Top | VerticalAlign::Bottom) {
                    rel[bx] = 0.0;
                    group[bx] = Some(bx);
                    groups.push((bx, b.vertical_align, -m.above, m.below));
                    continue;
                }
                rel[bx] = base + Self::shift(b.vertical_align, parent, m.above, m.below, m.line_height);
                group[bx] = g;
                let (a, z) = (rel[bx] - m.above, rel[bx] + m.below);
                match g {
                    None => extend(&mut line_ext, a, z),
                    Some(gb) => {
                        let e = groups.iter_mut().find(|x| x.0 == gb).unwrap();
                        e.2 = e.2.min(a);
                        e.3 = e.3.max(z);
                    }
                }
            }
            // Atomic inlines: (index, group, baseline relative to the group's baseline).
            let mut atoms: Vec<(usize, Option<usize>, f64, f64)> = Vec::new();
            for p in &pieces {
                let it = &self.items[p.item];
                let Kind::Atomic(k) = it.kind else { continue };
                let a = atomics.get(k).copied().unwrap_or_default();
                let (above, below) = (a.baseline, a.height - a.baseline);
                let (base, g) = match it.parent {
                    Some(pb) => (rel[pb], group[pb]),
                    None => (0.0, None),
                };
                if matches!(it.vertical_align, VerticalAlign::Top | VerticalAlign::Bottom) {
                    groups.push((usize::MAX - k, it.vertical_align, -above, below));
                    atoms.push((k, Some(usize::MAX - k), 0.0, p.x));
                    continue;
                }
                let parent = self.metrics_of(it.parent);
                let r = base + Self::shift(it.vertical_align, parent, above, below, a.height);
                match g {
                    None => extend(&mut line_ext, r - above, r + below),
                    Some(gb) => {
                        let e = groups.iter_mut().find(|x| x.0 == gb).unwrap();
                        e.2 = e.2.min(r - above);
                        e.3 = e.3.max(r + below);
                    }
                }
                atoms.push((k, g, r, p.x));
            }
            // top / bottom groups only grow the line box (CSS 2.1 10.8: aligned after the rest).
            for &(_, va, a, z) in &groups {
                let h = z - a;
                if h > line_ext.1 - line_ext.0 {
                    if va == VerticalAlign::Top {
                        line_ext.1 = line_ext.0 + h;
                    } else {
                        line_ext.0 = line_ext.1 - h;
                    }
                }
            }
            let height = line_ext.1 - line_ext.0;
            let baseline = top - line_ext.0;
            // Absolute baseline of a group's reference.
            let group_baseline = |g: Option<usize>| -> f64 {
                match g {
                    None => baseline,
                    Some(gb) => {
                        let &(_, va, a, z) = groups.iter().find(|x| x.0 == gb).unwrap();
                        if va == VerticalAlign::Top { top - a } else { top + height - z }
                    }
                }
            };
            let box_baseline = |bx: usize| group_baseline(group[bx]) + rel[bx];
            for &(k, g, r, x) in &atoms {
                let a = atomics.get(k).copied().unwrap_or_default();
                out.atomics[k] = (x, group_baseline(g) + r - a.baseline);
            }
            // Text and box fragments.
            let mut open_x: Vec<Option<(f64, bool)>> = vec![None; n_boxes];
            let line_end_x = x0 + pieces.last().map_or(0.0, |p| p.x - x0 + p.w);
            for p in &pieces {
                let it = &self.items[p.item];
                match it.kind {
                    Kind::Text if p.range.1 > p.range.0 && !self.utf16()[p.range.0..p.range.1].iter().all(|&c| c == NEWLINE) => {
                        let bl = it.parent.map_or(baseline, box_baseline);
                        let (ascent, descent) = self.text_metrics[it.source];
                        out.fragments.push(TextFragment {
                            item: it.source,
                            start: p.range.0,
                            end: p.range.1,
                            item_offset: p.range.0 - it.source_start,
                            line: li,
                            x: p.x,
                            width: p.w,
                            baseline: bl,
                            ascent,
                            descent,
                            rtl: it.level % 2 == 1,
                        });
                    }
                    Kind::Open(bx) => open_x[bx] = Some((p.x + self.boxes[bx].margin[0], true)),
                    Kind::Close(bx) => {
                        let (x, first) = open_x[bx].take().unwrap_or((x0, false));
                        let right = p.x + self.boxes[bx].border[1] + self.boxes[bx].padding[1];
                        out.boxes.push(self.box_fragment(bx, li, x, right, box_baseline(bx), first, true));
                    }
                    _ => {}
                }
                // Boxes open before this line start at its first piece, also at the edge of a nested box.
                let mut b = it.parent;
                while let Some(bx) = b {
                    if open_x[bx].is_none() && !out.boxes.iter().any(|f| f.inline_box == bx && f.line == li) {
                        open_x[bx] = Some((p.x, false));
                    }
                    b = self.boxes[bx].parent;
                }
            }
            for bx in 0..n_boxes {
                if let Some((x, first)) = open_x[bx] {
                    out.boxes.push(self.box_fragment(bx, li, x, line_end_x, box_baseline(bx), first, false));
                }
            }
            if let Some(spans) = spans {
                out.boxes.retain(|f| f.line != li);
                for (bx, span) in spans.into_iter().enumerate() {
                    if let Some(BoxSpan { left, right, first, last }) = span {
                        out.boxes.push(self.box_fragment(bx, li, left, right, box_baseline(bx), first, last));
                    }
                }
            }
            out.lines.push(InlineLine { start: s, end: e, top, height, baseline, x: x0, width: line_width });
            top += height;
        }
        out.width = snapped_width(max_width, self.block.text.scale);
        out.height = top;
        match flow {
            Some(flow) => (out.height, out.margins) = flow.end(top),
            None => out.margins.through = out.lines.is_empty(),
        }
        out
    }

    #[allow(clippy::too_many_arguments)]
    fn box_fragment(&self, bx: usize, line: usize, left: f64, right: f64, baseline: f64, first: bool, last: bool) -> BoxFragment {
        let b = &self.boxes[bx];
        let m = &self.box_metrics[bx];
        BoxFragment {
            inline_box: bx,
            line,
            x: left,
            y: baseline - m.ascent - b.block_edges[0],
            width: (right - left).max(0.0),
            height: m.ascent + m.descent + b.block_edges[0] + b.block_edges[1],
            first,
            last,
        }
    }
}
