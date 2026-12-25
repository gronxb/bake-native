//! The CSS inline formatting context: text runs, inline boxes and atomic inlines
//! (inline-block, inline-flex, controls, ...) sharing line boxes, laid out the way Blink does.
//!
//! An [`InlineParagraph`] is the content of one block container whose children are inline-level:
//! a flat list of [`InlineItem`]s in document order (text, the start and end of non-atomic inline
//! boxes, atomic inlines, forced breaks) and the styles of its inline boxes. It is shaped once,
//! as one paragraph: text, U+FFFC for each atomic inline and U+000A for each forced break, so
//! soft wrap opportunities come from the same shared rules as [`TextLayout`] (an atomic inline has
//! the Unicode line-breaking class CB: a break before and after it).
//!
//! [`InlineParagraph::layout`] lays it out at a content-box width with the atomic inlines' margin
//! boxes and baselines (the caller lays those out first):
//! - **Line breaking.** Greedy, at soft wrap opportunities, as [`TextLayout`]: the fit width of a
//!   candidate is the sum of its text pieces, atomic inlines and inline-box edges (inline-start /
//!   end margin + border + padding), trailing white space hanging.
//! - **Inline sizes.** As Blink's items: every text piece of a line is as wide as its shaped
//!   advance rounded up to the layout unit (1/64 px); pieces, atomic inlines and edges follow each
//!   other.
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

use crate::backend::{FontMetrics, TextBackend};
use crate::{layout::{TextLayout, hangs}, line_fit::{line_fits, snapped_width}};
use crate::style::{BlockStyle, LineHeight, TextAlign, TextRun, TextStyle, WhiteSpace, baseline_offset, round_device};

mod bidi;
use bidi::{split_runs, visual_order};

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
    /// Inline-start / inline-end margin, border and padding (px), `[start, end]`.
    pub margin: [f64; 2],
    pub border: [f64; 2],
    pub padding: [f64; 2],
    /// Block-start / block-end border + padding (px): only the fragments' border boxes use them.
    pub block_edges: [f64; 2],
}

impl InlineBox {
    fn start_edge(&self) -> f64 {
        self.margin[0] + self.border[0] + self.padding[0]
    }
    fn end_edge(&self) -> f64 {
        self.margin[1] + self.border[1] + self.padding[1]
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
    /// The next atomic inline (they are numbered in order: 0, 1, ...).
    Atomic { parent: Option<usize>, vertical_align: VerticalAlign },
    /// A forced line break (`<br>`).
    Break { parent: Option<usize> },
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
    /// Margin-box top-left of every atomic inline, in order.
    pub atomics: Vec<(f64, f64)>,
}

impl InlineLayout {
    pub fn first_baseline(&self) -> Option<f64> {
        self.lines.first().map(|l| l.baseline)
    }
    pub fn last_baseline(&self) -> Option<f64> {
        self.lines.last().map(|l| l.baseline)
    }
}

/// Vertical metrics of a font in a box (Blink's rounding).
#[derive(Clone, Copy, Debug, PartialEq)]
struct BoxMetrics {
    /// Font ascent / descent rounded to whole px (text content area).
    ascent: f64,
    descent: f64,
    /// Layout bounds above / below the baseline (half-leading included).
    above: f64,
    below: f64,
    line_height: f64,
    /// Half the x-height, rounded to the layout unit.
    half_x_height: f64,
    font_size: f64,
    /// Device px per CSS px ([`TextStyle::scale`]): Blink's vertical-align offsets are device-px
    /// LayoutUnits.
    scale: f64,
}

fn layout_unit_floor(v: f64) -> f64 {
    (v * 64.0).floor() / 64.0
}

fn layout_unit_round(v: f64) -> f64 {
    (v * 64.0).round() / 64.0
}

/// LayoutUnit division by an integer (truncates toward zero in 1/64 units).
fn layout_unit_div(v: f64, d: f64) -> f64 {
    ((v * 64.0).round() / d).trunc() / 64.0
}

/// `f` applied in device px at `scale` (Blink's LayoutUnits are device-px units there), in CSS px.
fn at_scale(scale: f64, v: f64, f: impl Fn(f64) -> f64) -> f64 {
    if scale == 1.0 || !(scale > 0.0) { f(v) } else { f(v * scale) / scale }
}

impl BoxMetrics {
    fn new(m: &FontMetrics, x_height: Option<f64>, style: &TextStyle, line_height: &LineHeight) -> BoxMetrics {
        // `m`: TextBackend::device_font_metrics, rounded at the style's scale as Blink rounds them.
        let scale = style.scale;
        let ascent = round_device(m.ascent, scale);
        let descent = round_device(m.descent, scale);
        let lh = line_height.used_at(style.font_size, scale).unwrap_or(m.normal_line_height);
        // Blink (LayoutNG CalculateLeadingSpace): the half-leading above is floored to whole
        // (device) px.
        let above = baseline_offset(lh, ascent, descent, scale);
        // A backend without x-height (TextBackend::x_height; every platform backend has one):
        // half the font size.
        let x_height = x_height.unwrap_or(style.font_size / 2.0);
        let half_x_height = at_scale(scale, x_height, |v| layout_unit_round(v / 2.0));
        BoxMetrics { ascent, descent, above, below: lh - above, line_height: lh, half_x_height, font_size: style.font_size, scale }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    Text,
    Open(usize),
    Close(usize),
    Atomic(usize),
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
    /// `[open offset, close offset]` of every inline box.
    box_range: Vec<(usize, usize)>,
    /// Soft wrap opportunities (the paragraph's, without those after a `nowrap` text).
    breaks: Vec<usize>,
    /// The paragraph has right-to-left content or base direction: lines are reordered into
    /// visual order (UAX #9 L1 / L2) with the items' levels.
    bidi: bool,
    /// The base (paragraph) embedding level: 1 for `direction: rtl`.
    base_level: u8,
}

const NEWLINE: u16 = 0x0A;

impl InlineParagraph {
    /// `levels`: what [`InlineParagraph::levels`] gives for `items`.
    pub fn with_levels(backend: Arc<dyn TextBackend>, items: Vec<InlineItem>, boxes: Vec<InlineBox>, block: BlockStyle, levels: Option<Vec<u8>>) -> InlineParagraph {
        let style_of = |parent: Option<usize>| parent.map_or(&block.text, |b| &boxes[b].style).clone();
        let mut runs: Vec<TextRun> = Vec::new();
        let mut out = Vec::with_capacity(items.len());
        let mut offset = 0usize;
        let mut atomic_count = 0;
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
                InlineItem::Atomic { parent, vertical_align } => {
                    runs.push(TextRun::new("\u{FFFC}", style_of(*parent)));
                    atomic_count += 1;
                    text_metrics.push((0.0, 0.0));
                    (Kind::Atomic(atomic_count - 1), 1, *parent, *vertical_align)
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
        for (item, it) in items.iter().zip(&out) {
            if let InlineItem::Text { nowrap: true, .. } = item {
                nowrap[it.start..it.end].fill(true);
            }
        }
        let breaks = text.break_opportunities().iter().copied().filter(|&p| p == 0 || !nowrap[p - 1]).collect();
        let base_level = u8::from(block.rtl);
        let bidi = levels.is_some();
        let out = match levels { Some(levels) => split_runs(out, &levels), None => out };
        InlineParagraph { text, items: out, boxes, box_metrics, root, text_metrics, block, atomic_count, box_range, breaks, bidi, base_level }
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

    /// Index of the first item that may be on a line starting at `s`.
    fn first_item(&self, s: usize) -> usize {
        self.items.partition_point(|it| it.end < s || (it.end == s && it.start < s))
    }

    /// Whether marker / unit item `it` belongs to the line `[s, e)` (`last`: the paragraph's last line).
    fn on_line(&self, it: &Item, s: usize, e: usize, last: bool) -> bool {
        match it.kind {
            Kind::Text => it.start < e && it.end > s,
            Kind::Atomic(_) | Kind::Break => it.start >= s && it.start < e,
            Kind::Open(_) => (it.start >= s && it.start < e) || (last && it.start == e),
            Kind::Close(b) => {
                let open = self.box_range[b].0;
                if open == it.start {
                    (open >= s && open < e) || (last && open == e)
                } else {
                    it.start > s && it.start <= e
                }
            }
        }
    }

    /// Walks the line `[s, e)` in order; text pieces end at `clip` (hanging white space trimmed
    /// for fit widths). A text piece is as wide as its advance rounded up to the layout unit
    /// (Blink's `ShapeResult::SnappedWidth`). `f(kind, item, piece range, x, width)`; returns the
    /// line's width.
    fn walk(
        &self,
        s: usize,
        e: usize,
        clip: usize,
        last: bool,
        atomics: &[AtomicMetrics],
        mut f: impl FnMut(&Item, usize, (usize, usize), f64, f64),
    ) -> f64 {
        let mut x = 0.0;
        let text = self.text.utf16();
        for i in self.first_item(s)..self.items.len() {
            let it = &self.items[i];
            if it.start > e {
                break;
            }
            if !self.on_line(it, s, e, last) {
                continue;
            }
            let (range, w) = match it.kind {
                Kind::Text => {
                    let a = it.start.max(s);
                    let mut m = it.end.min(clip).max(a);
                    while m > a && text[m - 1] == NEWLINE {
                        m -= 1;
                    }
                    let w = if m > a { self.text.piece_width(a, m) } else { 0.0 };
                    ((a, it.end.min(clip).max(a)), snapped_width(w, self.block.text.scale))
                }
                Kind::Atomic(k) => ((it.start, it.end), atomics.get(k).map_or(0.0, |a| a.width)),
                Kind::Break => ((it.start, it.end), 0.0),
                Kind::Open(bx) => ((it.start, it.start), self.boxes[bx].start_edge()),
                Kind::Close(bx) => ((it.start, it.start), self.boxes[bx].end_edge()),
            };
            f(it, i, range, x, w);
            x += w;
        }
        x
    }

    /// `[s, e)` without hanging white space at its end.
    fn trim(&self, s: usize, e: usize) -> usize {
        let text = self.text.utf16();
        let preserve = matches!(self.block.white_space, WhiteSpace::Pre | WhiteSpace::BreakSpaces);
        let mut end = e;
        while end > s && (text[end - 1] == NEWLINE || (!preserve && hangs(text[end - 1]))) {
            end -= 1;
        }
        end
    }

    /// Width of the line `[s, e)` for fitting and alignment (hanging white space excluded).
    fn line_width(&self, s: usize, e: usize, atomics: &[AtomicMetrics]) -> f64 {
        let last = e == self.len();
        self.walk(s, e, self.trim(s, e), last, atomics, |_, _, _, _, _| {})
    }

    /// Greedy line breaking at `width` (None: only forced breaks). A candidate fits when the sum of
    /// its pieces' layout-unit widths is at most `width` plus one layout unit, as in LayoutNG
    /// (`LineBreaker::AvailableWidthToFit` is `AvailableWidth().AddEpsilon()`): pieces of
    /// 71.390625 + 95.625 + 227.015625 = 394.03125 px do not fit 394 px.
    fn break_lines(&self, width: Option<f64>, atomics: &[AtomicMetrics]) -> Vec<(usize, usize)> {
        let text = self.text.utf16();
        let len = text.len();
        let breaks = &self.breaks;
        let wraps = self.block.white_space.wraps();
        let mut lines = Vec::new();
        let mut start = 0;
        let mut b = 0;
        while start < len {
            let hard_end = text[start..].iter().position(|&c| c == NEWLINE).map_or(len, |i| start + i + 1);
            let w = match width {
                Some(w) if wraps => w,
                _ => {
                    lines.push((start, hard_end));
                    start = hard_end;
                    continue;
                }
            };
            while b < breaks.len() && breaks[b] <= start {
                b += 1;
            }
            let mut e = b;
            while e < breaks.len() && breaks[e] < hard_end {
                e += 1;
            }
            let candidate = |k: usize| if k < e { breaks[k] } else { hard_end };
            let (mut lo, mut hi) = (b, e + 1);
            let mut fit = None;
            while lo < hi {
                let mid = (lo + hi) / 2;
                let end = candidate(mid);
                if line_fits(self.line_width(start, end, atomics), w, self.block.text.scale) {
                    fit = Some(end);
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            let end = fit.unwrap_or_else(|| candidate(b));
            lines.push((start, end));
            start = end;
        }
        lines
    }

    /// Widest line when lines break only at forced breaks (max-content) or at every soft wrap
    /// opportunity (min-content), in layout units.
    pub fn intrinsic_width(&self, min_content: bool, atomics: &[AtomicMetrics]) -> f64 {
        let lines = self.break_lines(if min_content { Some(0.0) } else { None }, atomics);
        let w = lines.iter().map(|&(s, e)| self.line_width(s, e, atomics)).fold(0.0, f64::max);
        snapped_width(w, self.block.text.scale)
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
        let ranges = self.break_lines(width, atomics);
        let mut out = InlineLayout { atomics: vec![(0.0, 0.0); self.atomic_count], ..Default::default() };
        let n_boxes = self.boxes.len();
        let mut top = 0.0;
        let mut max_width: f64 = 0.0;
        for (li, &(s, e)) in ranges.iter().enumerate() {
            let last = li + 1 == ranges.len();
            let line_width = self.line_width(s, e, atomics);
            max_width = max_width.max(line_width);
            let rtl = self.block.rtl;
            let x0 = match (width, self.block.text_align.physical(rtl)) {
                // Too long for the box: start-aligned, overflowing on the left in rtl.
                (Some(w), _) if rtl && line_width > w => w - line_width,
                (Some(w), TextAlign::Center) => layout_unit_div((w - line_width).max(0.0), 2.0),
                (Some(w), TextAlign::Right) => (w - line_width).max(0.0),
                _ => 0.0,
            };
            // Horizontal pass: pieces in order.
            struct Piece {
                item: usize,
                range: (usize, usize),
                x: f64,
                w: f64,
            }
            let mut pieces: Vec<Piece> = Vec::new();
            // Collapsible white space at the end of a line is removed (Blink: no width, no
            // fragment); preserved white space stays where it is.
            let collapsible = matches!(self.block.white_space, WhiteSpace::Normal | WhiteSpace::Nowrap | WhiteSpace::PreLine);
            let clip = if collapsible { self.trim(s, e) } else { e };
            self.walk(s, e, clip, last, atomics, |_, i, range, x, w| pieces.push(Piece { item: i, range, x: x0 + x, w }));
            // Visual order: the pieces move, their widths (and so the line's) stay.
            if self.bidi {
                let levels = self.piece_levels(pieces.iter().map(|p| (p.item, p.range)));
                let mut x = x0;
                for k in visual_order(&levels) {
                    pieces[k].x = x;
                    x += pieces[k].w;
                }
            }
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
            if self.bidi {
                // Reordered pieces: each box on the line spans its pieces (one fragment; Blink
                // splits a box whose pieces are not contiguous), its margins outside.
                out.boxes.retain(|f| f.line != li);
                for bx in (0..n_boxes).filter(|&b| present[b]) {
                    let mut span: Option<(f64, f64, f64, f64)> = None;
                    let (mut first, mut last) = (false, false);
                    for p in &pieces {
                        let it = &self.items[p.item];
                        let (lm, rm) = match it.kind {
                            Kind::Open(b) if b == bx => {
                                first = true;
                                (self.boxes[bx].margin[0], 0.0)
                            }
                            Kind::Close(b) if b == bx => {
                                last = true;
                                (0.0, self.boxes[bx].margin[1])
                            }
                            Kind::Open(b) | Kind::Close(b) if self.inside(Some(b), bx) && b != bx => (0.0, 0.0),
                            Kind::Text | Kind::Atomic(_) | Kind::Break if self.inside(it.parent, bx) => (0.0, 0.0),
                            _ => continue,
                        };
                        let (a, z) = (p.x, p.x + p.w);
                        // The margin of an edge piece is on its outer side: the left of the
                        // leftmost piece, the right of the rightmost.
                        let m = lm.max(rm);
                        span = Some(match span {
                            None => (a, z, m, m),
                            Some((l, r, ml, mr)) => (
                                if a < l { a } else { l },
                                if z > r { z } else { r },
                                if a < l { m } else { ml },
                                if z > r { m } else { mr },
                            ),
                        });
                    }
                    if let Some((l, r, ml, mr)) = span {
                        out.boxes.push(self.box_fragment(bx, li, l + ml, r - mr, box_baseline(bx), first, last));
                    }
                }
            }
            out.lines.push(InlineLine { start: s, end: e, top, height, baseline, x: x0, width: line_width });
            top += height;
        }
        out.width = snapped_width(max_width, self.block.text.scale);
        out.height = top;
        out
    }

    /// Whether inline box `b` (None: the root) is `bx` or inside it.
    fn inside(&self, mut b: Option<usize>, bx: usize) -> bool {
        while let Some(i) = b {
            if i == bx {
                return true;
            }
            b = self.boxes[i].parent;
        }
        false
    }

    /// Embedding levels of a line's pieces (item index, range) in logical order: an inline box's
    /// start / end edge takes the level of the content after / before it, and white space and
    /// forced breaks at the end of the line take the paragraph's (UAX #9 L1).
    fn piece_levels(&self, pieces: impl Iterator<Item = (usize, (usize, usize))>) -> Vec<u8> {
        let pieces: Vec<(usize, (usize, usize))> = pieces.collect();
        let text = self.text.utf16();
        let content = |k: usize| !matches!(self.items[pieces[k].0].kind, Kind::Open(_) | Kind::Close(_));
        let mut levels: Vec<Option<u8>> = pieces.iter().map(|&(i, _)| Some(self.items[i].level)).collect();
        for k in 0..pieces.len() {
            match self.items[pieces[k].0].kind {
                Kind::Open(_) => levels[k] = (k + 1..pieces.len()).find(|&j| content(j)).map(|j| self.items[pieces[j].0].level),
                Kind::Close(_) => levels[k] = (0..k).rev().find(|&j| content(j)).map(|j| self.items[pieces[j].0].level),
                _ => {}
            }
        }
        let mut out: Vec<u8> = levels.into_iter().map(|l| l.unwrap_or(self.base_level)).collect();
        for k in (0..pieces.len()).rev() {
            let (i, (a, b)) = pieces[k];
            let trailing = match self.items[i].kind {
                // Box edges are not characters: they keep their content's level.
                Kind::Open(_) | Kind::Close(_) => continue,
                Kind::Break => true,
                Kind::Text => text[a..b].iter().all(|&c| c == NEWLINE || hangs(c)),
                Kind::Atomic(_) => false,
            };
            if !trailing {
                break;
            }
            out[k] = self.base_level;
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
