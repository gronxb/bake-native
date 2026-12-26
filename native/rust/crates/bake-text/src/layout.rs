//! Shared CSS line layout over a [`TextBackend`]: soft wrap opportunities, greedy line
//! breaking at the box width, fixed line boxes with half-leading, hanging trailing whitespace,
//! tab stops, `text-align`. A port of the Swift `TextBlock` (native/core/Text.swift): candidate
//! line widths come from the backend's line measurement when it has one (CoreText), else from
//! the sum of its shaped advances; where lines break is decided here, the same on every platform.

use std::sync::{Arc, OnceLock};

use crate::backend::{FontMetrics, LineBox, PaintTarget, Paragraph, ShapeRun, TextBackend};
use crate::counters::{LAYOUTS_CREATED, SHAPE_CALLS};
use crate::line_cache::{Broken, LineCache};
use crate::style::{BlockStyle, OverflowWrap, TextAlign, TextRun, TextStyle, WhiteSpace, WordBreak};

/// A laid-out paragraph: inline runs in a block. Sizes are CSS px. Cheap to measure repeatedly
/// (shaping is done once, at creation; break opportunities once, when a line first has to be
/// broken; line breaking once per width class, see [`TextLayout::cached_lines`]).
pub struct TextLayout {
    backend: Arc<dyn TextBackend>,
    runs: Vec<TextRun>,
    block: BlockStyle,
    string: String,
    text: Vec<u16>,
    advances: Vec<f64>,
    paragraph: Paragraph,
    /// Soft wrap opportunities, found when first asked for ([`TextLayout::breaks`]): text whose
    /// lines fit its box as they are (a label, a price) never asks
    /// ([`crate::line_cache`], "Fits"), and the platform's line breaker is not run for it.
    breaks: OnceLock<Breaks>,
    metrics: FontMetrics,
    line_height: f64,
    tabs: Vec<(usize, TabStop)>,
    /// UTF-16 range of each run.
    ranges: Vec<std::ops::Range<usize>>,
    pub(crate) line_cache: LineCache,
}

/// Where a paragraph's lines may break.
#[derive(Default)]
struct Breaks {
    /// Soft wrap opportunities (ascending UTF-16 offsets where a line may start); empty when
    /// the block does not wrap.
    all: Vec<usize>,
    /// Opportunities `word-break: break-all` added inside words: a line ending at one
    /// is measured as Chromium measures a line cut inside a word (reshaped on its own).
    inside: Vec<usize>,
}

/// One line before positioning: `start..end` (UTF-16) and its width without trailing whitespace.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Line {
    pub start: usize,
    pub end: usize,
    pub width: f64,
}

/// One piece of truncated text: the UTF-16 range kept, then an ellipsis and / or a
/// forced line break (so the shown text breaks where the measured text did).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TruncPiece {
    pub start: usize,
    pub end: usize,
    pub ellipsis: bool,
    pub newline: bool,
}

/// CSS `tab-size` default (in spaces).
pub const TAB_SIZE: f64 = 8.0;

impl TextLayout {
    /// PROBE, never on main: empties one part after the other and names each.
    pub fn probe_empty(&mut self, step: &mut dyn FnMut(&'static str)) {
        for run in &mut self.runs {
            run.text = String::new();
        }
        step("text: letters of the runs");
        for run in &mut self.runs {
            run.style = TextStyle::default();
        }
        step("text: styles of the runs");
        self.runs = Vec::new();
        step("text: list of runs");
        self.block = BlockStyle::default();
        step("text: block style");
        self.string = String::new();
        step("text: letters, UTF-8");
        self.text = Vec::new();
        step("text: letters, UTF-16");
        self.advances = Vec::new();
        step("text: advances");
        self.paragraph = Paragraph::none();
        step("text: the backend's paragraph");
        self.breaks = OnceLock::new();
        step("text: break opportunities");
        self.tabs = Vec::new();
        self.ranges = Vec::new();
        step("text: tabs and ranges");
        self.line_cache = LineCache::default();
        step("text: cached lines");
    }

    pub fn new(backend: Arc<dyn TextBackend>, runs: Vec<TextRun>, block: BlockStyle) -> Self {
        let mut string = String::new();
        let mut text: Vec<u16> = Vec::new();
        let mut ranges = Vec::with_capacity(runs.len());
        for run in &runs {
            let start = text.len();
            string.push_str(&run.text);
            text.extend(run.text.encode_utf16());
            ranges.push(start..text.len());
        }
        let metrics = backend.device_font_metrics(&block.text);
        let line_height = line_height(&block, &metrics);
        let mut tabs = Vec::new();
        for (run, range) in runs.iter().zip(&ranges) {
            let mut offsets = range.clone().filter(|&i| text[i] == 0x09).peekable();
            if offsets.peek().is_some() {
                let stop = TabStop::new(backend.font_metrics(&run.style).space_advance, run.style.letter_spacing);
                tabs.extend(offsets.map(|i| (i, stop)));
            }
        }
        let shape_runs: Vec<ShapeRun<'_>> = runs
            .iter()
            .zip(&ranges)
            .filter(|(_, r)| !r.is_empty())
            .map(|(run, r)| ShapeRun { range: r.clone(), style: &run.style })
            .collect();
        LAYOUTS_CREATED.add();
        SHAPE_CALLS.add();
        let shaped = backend.shape_directed(&text, &shape_runs, block.rtl);
        assert_eq!(shaped.advances.len(), text.len(), "TextBackend::shape must return one advance per UTF-16 unit");
        TextLayout {
            backend,
            runs,
            block,
            string,
            text,
            advances: shaped.advances,
            paragraph: shaped.paragraph,
            breaks: OnceLock::new(),
            metrics,
            line_height,
            tabs,
            ranges,
            line_cache: LineCache::default(),
        }
    }

    /// The backend that shaped this paragraph (and draws it).
    pub fn backend(&self) -> &Arc<dyn TextBackend> {
        &self.backend
    }

    pub fn runs(&self) -> &[TextRun] {
        &self.runs
    }
    pub fn block(&self) -> &BlockStyle {
        &self.block
    }
    pub fn string(&self) -> &str {
        &self.string
    }
    pub fn utf16(&self) -> &[u16] {
        &self.text
    }
    pub fn is_empty(&self) -> bool {
        self.text.is_empty()
    }
    /// The line box height (px).
    pub fn line_height(&self) -> f64 {
        self.line_height
    }
    /// The block font's metrics.
    pub fn metrics(&self) -> FontMetrics {
        self.metrics
    }
    /// The backend state for drawing (for painters that draw lines themselves).
    pub fn paragraph(&self) -> &Paragraph {
        &self.paragraph
    }
    /// Raw advance of the shaped glyphs before tab expansion or line fitting.
    pub fn glyph_advance(&self) -> f64 {
        self.advances.iter().sum()
    }
    /// Soft wrap opportunities (UTF-16 offsets where a line may start).
    pub fn break_opportunities(&self) -> &[usize] {
        &self.breaks().all
    }

    /// The break opportunities: the platform's (UAX #14) through `white-space` and `word-break`.
    fn breaks(&self) -> &Breaks {
        self.breaks.get_or_init(|| {
            if !self.block.white_space.wraps() {
                return Breaks::default();
            }
            let mut all = wrap_opportunities(&self.text, self.backend.line_breaks(&self.text), self.block.white_space);
            let before = all.clone();
            word_break(&self.text, &self.advances, self.block.word_break, &mut all);
            let inside = all.iter().copied().filter(|p| before.binary_search(p).is_err()).collect();
            Breaks { all, inside }
        })
    }

    /// Width used to fit a candidate. Hanging separators are excluded even when they
    /// may fit on the finished line.
    pub fn line_width(&self, start: usize, end: usize) -> f64 {
        let preserve = matches!(self.block.white_space, WhiteSpace::Pre | WhiteSpace::BreakSpaces);
        let trimmed = self.trim_end(start, end, |c| c == 0x0A || (!preserve && hangs(c)));
        self.range_width(start, trimmed, end)
    }

    /// What the candidate line `start..end`, `width` wide, is compared with: it fits a box `w` wide
    /// when this is at most `w`. LayoutNG gives each text node's piece of the line its advance
    /// rounded up to the layout unit (`ShapeResult::SnappedWidth`), sums them, and accepts a line up
    /// to one layout unit past the available width (`LineBreaker::AvailableWidthToFit`):
    /// Σ ceil(piece) − 1/64. One run: ceil(width) − 1/64.
    pub(crate) fn fit_measure(&self, start: usize, end: usize, width: f64) -> f64 {
        let ceiled = if self.ranges.len() > 1 && self.tabs_in(start, end).is_empty() {
            let preserve = matches!(self.block.white_space, WhiteSpace::Pre | WhiteSpace::BreakSpaces);
            let trimmed = self.trim_end(start, end, |c| c == 0x0A || (!preserve && hangs(c)));
            let mut pieces = self
                .ranges
                .iter()
                .map(|r| (r.start.max(start), r.end.min(trimmed)))
                .filter(|(a, b)| a < b)
                .peekable();
            match pieces.next() {
                Some(first) if pieces.peek().is_some() => {
                    std::iter::once(first).chain(pieces).map(|(a, b)| ceil_px(self.segment_width(a, b))).sum()
                }
                _ => ceil_px(width),
            }
        } else {
            ceil_px(width)
        };
        ceiled - LAYOUT_UNIT
    }

    fn trim_end(&self, start: usize, mut end: usize, should_trim: impl Fn(u16) -> bool) -> usize {
        while end > start && should_trim(self.text[end - 1]) {
            end -= 1;
        }
        end
    }

    fn final_width(&self, line: Line, max_width: Option<f64>, hard_end: usize) -> f64 {
        let Line { start, end, width } = line;
        match (self.block.white_space, max_width) {
            // At a forced break or the end of the paragraph, preserved spaces hang only
            // by the amount that overflows. Max-content includes them in full.
            (WhiteSpace::PreWrap, available) if end == hard_end => {
                let full_end = self.trim_end(start, end, |c| c == 0x0A);
                let full = self.range_width(start, full_end, end);
                full.min(available.unwrap_or(f64::INFINITY)).max(width)
            }
            // Non-collapsible Unicode separators count toward max-content.
            (WhiteSpace::Normal | WhiteSpace::Nowrap | WhiteSpace::PreLine, None) => {
                let full_end = self.trim_end(start, end, is_document_space);
                self.range_width(start, full_end, end)
            }
            _ => width,
        }
    }

    fn range_width(&self, start: usize, trimmed: usize, end: usize) -> f64 {
        if trimmed == start {
            return 0.0;
        }
        let tabs = self.tabs_in(start, end);
        if tabs.is_empty() {
            let width = self.segment_width(start, trimmed);
            // Preserve the backend's floating-point summation when its subtraction agrees
            // with the independently trimmed range (legacy exact-width boundaries).
            if trimmed != end
                && let Some(w) = self.backend.line_width(&self.paragraph, start, end)
            {
                let legacy = w.typographic - w.trailing_whitespace;
                if (legacy - width).abs() <= f64::EPSILON * w.typographic.abs() * 4.0 {
                    return legacy;
                }
            }
            return width;
        }
        let mut x = 0.0;
        let mut from = start;
        for &(tab, stop) in tabs.iter().take_while(|&&(tab, _)| tab < trimmed) {
            x += self.segment_width(from, tab);
            x = stop.advance(x);
            from = tab + 1;
        }
        x + self.segment_width(from, trimmed)
    }

    /// Width of `start..end` as one piece of a line (tabs advance from `start`), nothing trimmed.
    pub fn piece_width(&self, start: usize, end: usize) -> f64 {
        self.range_width(start, end, end)
    }

    fn tabs_in(&self, start: usize, end: usize) -> &[(usize, TabStop)] {
        let a = self.tabs.partition_point(|&(i, _)| i < start);
        let b = self.tabs.partition_point(|&(i, _)| i < end);
        &self.tabs[a..b]
    }

    fn segment_width(&self, start: usize, end: usize) -> f64 {
        segment_width(self.backend.as_ref(), &self.paragraph, &self.advances, start, end)
    }

    /// Lines for a max width (None = never wrap), greedy like CSS: each line ends at the last
    /// soft wrap opportunity whose content fits. A piece wider than the box overflows on a line
    /// of its own (`overflow-wrap: normal`) instead of being split mid-word. Cached per width
    /// class ([`TextLayout::cached_lines`]).
    pub fn lines(&self, max_width: Option<f64>) -> Vec<Line> {
        self.cached_lines(max_width).to_vec()
    }

    /// One greedy line-breaking pass (uncached), with the range of widths its result holds for.
    pub(crate) fn break_lines(&self, max_width: Option<f64>) -> Broken {
        self.break_lines_with(max_width, self.block.overflow_wrap != OverflowWrap::Normal)
    }

    /// [`Self::break_lines`]; `emergency`: a piece wider than the line breaks at the last
    /// grapheme that fits (`overflow-wrap: break-word / anywhere`).
    fn break_lines_with(&self, max_width: Option<f64>, emergency: bool) -> Broken {
        let mut out = Broken::new();
        let length = self.text.len();
        let mut start = 0;
        let mut b = 0; // first index in `breaks` after `start`
        let wraps = self.block.white_space.wraps();
        while start < length {
            // Hard breaks (pre / pre-wrap / pre-line keep newlines).
            let hard_end = self.text[start..].iter().position(|&c| c == 0x0A).map_or(length, |i| start + i + 1);
            let w = match max_width {
                Some(w) if wraps => w,
                _ => {
                    let mut line = Line { start, end: hard_end, width: self.line_width(start, hard_end) };
                    let fit = line.width;
                    out.widest_measure = out.widest_measure.max(self.fit_measure(start, hard_end, fit));
                    line.width = self.final_width(line, max_width, hard_end);
                    out.note_final(line, fit, None);
                    start = hard_end;
                    continue;
                }
            };
            // Candidate ends: the opportunities before `hard_end`, then `hard_end`. Content width
            // grows with the end, so binary search the last one that fits.
            let Breaks { all: breaks, inside } = self.breaks();
            while b < breaks.len() && breaks[b] <= start {
                b += 1;
            }
            let mut e = b;
            while e < breaks.len() && breaks[e] < hard_end {
                e += 1;
            }
            let candidate = |k: usize| if k < e { breaks[k] } else { hard_end };
            let (mut lo, mut hi) = (b, e + 1);
            let mut fit: Option<Line> = None;
            while lo < hi {
                let mid = (lo + hi) / 2;
                let end = candidate(mid);
                let width = if inside.binary_search(&end).is_ok() { self.cut_width(start, end) } else { self.line_width(start, end) };
                let measure = self.fit_measure(start, end, width);
                out.probe(measure, measure <= w);
                if measure <= w {
                    fit = Some(Line { start, end, width });
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            let mut line = match fit {
                Some(l) => l,
                None if emergency => self.emergency_line(start, candidate(b), w, &mut out),
                None => {
                    let end = candidate(b);
                    Line { start, end, width: self.line_width(start, end) }
                }
            };
            let fit = line.width;
            line.width = self.final_width(line, max_width, hard_end);
            start = line.end;
            out.note_final(line, fit, max_width);
        }
        out
    }

    /// Width a box needs for `line` to fit on one line again: its width, or more when its text
    /// nodes' pieces, each rounded up to the layout unit, add up to more ([`Self::fit_measure`]).
    fn extent(&self, line: &Line) -> f64 {
        line.width.max(self.fit_measure(line.start, line.end, line.width) + LAYOUT_UNIT)
    }

    /// Size of the laid-out text (`(width, height)`); `max_width` None = max-content.
    pub fn measure(&self, max_width: Option<f64>) -> (f64, f64) {
        let ls = self.cached_lines(max_width);
        let w = ls.iter().map(|l| self.extent(l)).fold(0.0, f64::max);
        let count = ls.len().max(if self.is_empty() { 0 } else { 1 });
        (ceil_px(w), count as f64 * self.line_height)
    }

    /// Width of the widest unbreakable piece (CSS min-content). `overflow-wrap: break-word`
    /// breaks do not count (Chromium); `anywhere` ones do.
    pub fn min_content_width(&self) -> f64 {
        if self.block.overflow_wrap == OverflowWrap::BreakWord {
            return ceil_px(self.break_lines_with(Some(0.5), false).lines.iter().map(|l| self.extent(l)).fold(0.0, f64::max));
        }
        ceil_px(self.cached_lines(Some(0.5)).iter().map(|l| self.extent(l)).fold(0.0, f64::max))
    }

    /// The line `start..` when the piece `start..piece_end` alone is wider than `w`.
    fn emergency_line(&self, start: usize, piece_end: usize, w: f64, out: &mut Broken) -> Line {
        let mut fit = None;
        let end = self.cut_word(start, piece_end, |_| true, |end| {
            let width = self.cut_width(start, end);
            let measure = self.fit_measure(start, end, width);
            let fits = measure <= w;
            out.probe(measure, fits);
            fit = if fits { Some(Line { start, end, width }) } else { fit };
            fits
        });
        fit.unwrap_or_else(|| Line { start, end, width: if end < piece_end { self.cut_width(start, end) } else { self.line_width(start, end) } })
    }

    /// Where `overflow-wrap` cuts the piece `start..end`: at the last grapheme boundary where `fits`, else at the first.
    /// `end` when it cannot be cut. `may`: whether a line may end there at all.
    pub(crate) fn cut_word(&self, start: usize, end: usize, may: impl Fn(usize) -> bool, mut fits: impl FnMut(usize) -> bool) -> usize {
        // Spaces hang at the end of a line: never cut before one.
        let bounds: Vec<usize> =
            (start + 1..end).filter(|&i| !hangs(self.text[i]) && may(i) && cluster_boundary(&self.text, &self.advances, i)).collect();
        let (mut lo, mut hi) = (0, bounds.len());
        while lo < hi {
            let mid = (lo + hi) / 2;
            if fits(bounds[mid]) { lo = mid + 1 } else { hi = mid }
        }
        bounds.get(lo.saturating_sub(1)).copied().unwrap_or(end)
    }

    /// Chromium's text truncation, left to right. `clamp` None (`text-overflow:
    /// ellipsis` on text that does not wrap): every hard line wider than `width` is cut. `clamp`
    /// Some(n) (`-webkit-line-clamp`): text with more than n lines at `width` keeps n lines, the
    /// last cut. A cut keeps the longest prefix (grapheme boundaries, spaces included) that fits
    /// with an ellipsis `ellipsis` wide, at least one grapheme. None: nothing is cut (or wrapping
    /// text without a clamp, which Chromium cuts per overflowing line: not supported).
    pub fn truncate(&self, width: f64, clamp: Option<usize>, ellipsis: f64) -> Option<Vec<TruncPiece>> {
        let ends_newline = |l: &Line| l.end > l.start && self.text[l.end - 1] == 0x0A;
        let content_end = |l: &Line| self.trim_end(l.start, l.end, |c| c == 0x0A);
        match clamp {
            Some(n) => {
                let n = n.max(1);
                let lines = self.cached_lines(Some(width));
                if lines.len() <= n {
                    return None;
                }
                let mut out: Vec<TruncPiece> = lines[..n - 1]
                    .iter()
                    .map(|l| TruncPiece { start: l.start, end: content_end(l), ellipsis: false, newline: true })
                    .collect();
                // The last shown line's hanging spaces go: the ellipsis follows its content.
                let last = lines[n - 1];
                let end = self.trim_end(last.start, last.end, |c| c == 0x0A || hangs(c));
                let cut = self.fit_cut(last.start, end, width - ellipsis);
                out.push(TruncPiece { start: last.start, end: cut, ellipsis: true, newline: false });
                Some(out)
            }
            None => {
                if self.block.white_space.wraps() {
                    return None;
                }
                let mut cut_any = false;
                let mut out = Vec::new();
                for l in self.cached_lines(None).iter() {
                    let end = content_end(l);
                    if self.line_width(l.start, l.end) > width {
                        cut_any = true;
                        out.push(TruncPiece { start: l.start, end: self.fit_cut(l.start, end, width - ellipsis), ellipsis: true, newline: ends_newline(l) });
                    } else {
                        out.push(TruncPiece { start: l.start, end, ellipsis: false, newline: ends_newline(l) });
                    }
                }
                cut_any.then_some(out)
            }
        }
    }

    /// The end of the longest prefix of `start..end` no wider than `available` (in-line advances,
    /// spaces counted), at a grapheme boundary; at least the first grapheme.
    fn fit_cut(&self, start: usize, end: usize, available: f64) -> usize {
        if self.piece_width(start, end) <= available {
            return end;
        }
        let bounds: Vec<usize> = (start + 1..end).filter(|&i| cluster_boundary(&self.text, &self.advances, i)).collect();
        let k = bounds.partition_point(|&e| self.piece_width(start, e) <= available);
        if k > 0 { bounds[k - 1] } else { bounds.first().copied().unwrap_or(end) }
    }

    /// Width of the line `start..end` when `end` cuts a word (a `break-all` or emergency
    /// break): Chromium reshapes the cut piece, so kerning with the next character drops out.
    /// Tab-free lines are reshaped on their own; others use the paragraph's advances.
    pub fn cut_width(&self, start: usize, end: usize) -> f64 {
        // Only a cut after a letter is reshaped (Chromium keeps the shaped advance of punctuation).
        if end <= start || !self.tabs_in(start, end).is_empty() || !letter(char_before(&self.text, end)) {
            return self.line_width(start, end);
        }
        let runs: Vec<ShapeRun<'_>> = self
            .ranges
            .iter()
            .zip(&self.runs)
            .filter_map(|(r, run)| {
                let (a, b) = (r.start.max(start), r.end.min(end));
                (a < b).then(|| ShapeRun { range: a - start..b - start, style: &run.style })
            })
            .collect();
        SHAPE_CALLS.add();
        let shaped = self.backend.shape_directed(&self.text[start..end], &runs, self.block.rtl);
        segment_width(self.backend.as_ref(), &shaped.paragraph, &shaped.advances, 0, end - start)
    }

    /// The lines wrapped at the content box width `width`, positioned (text-align, line boxes
    /// with half-leading) in the box.
    pub fn line_boxes(&self, width: f64) -> Vec<LineBox> {
        self.position(&self.cached_lines(Some(width)), width, self.block.text_align)
    }

    /// `lines` positioned in a content box `width` wide with `align` (line boxes with
    /// half-leading, from the top).
    pub fn position(&self, lines: &[Line], width: f64, align: TextAlign) -> Vec<LineBox> {
        // Chromium (LayoutNG CalculateLeadingSpace): the half-leading above the text is floored
        // to whole (device) pixels (the rest goes below), so the baseline sits where Chrome puts
        // it (large text was drawn up to 1 px lower).
        let baseline = crate::style::baseline_offset(self.line_height, self.metrics.ascent, self.metrics.descent, self.block.text.scale);
        let mut y = 0.0;
        let rtl = self.block.rtl;
        lines
            .iter()
            .map(|l| {
                let x = match align.physical(rtl) {
                    // A line too long for the box is start-aligned: in rtl it overflows on the
                    // left (CSS Text 3 7.1).
                    _ if rtl && l.width > width => width - l.width,
                    TextAlign::Center => (width - l.width) / 2.0,
                    TextAlign::Right => width - l.width,
                    _ => 0.0,
                };
                let lb = LineBox { start: l.start, end: l.end, width: l.width, x, top: y, baseline: y + baseline };
                y += self.line_height;
                lb
            })
            .collect()
    }

    /// Draws into the platform `target` filling the content box `(x, y, width, height)`
    /// (y down), through the backend that shaped the paragraph, with the cached lines.
    pub fn draw(&self, rect: (f64, f64, f64, f64), target: PaintTarget) {
        self.draw_lines(&self.paragraph, self.line_boxes(rect.2), (rect.0, rect.1), target);
    }

    /// Draws positioned `lines` of this paragraph with `paragraph` (this layout's own, or a
    /// drawable paragraph of the same text shaped with other paint), offset by `origin`.
    pub fn draw_lines(&self, paragraph: &Paragraph, lines: Vec<LineBox>, origin: (f64, f64), target: PaintTarget) {
        let mut pieces = Vec::new();
        for line in lines {
            if self.block.rtl {
                // Only the glyphs before the trailing white space: where a backend puts a
                // right-to-left line's trailing white space differs (Core Text hangs it left of
                // the line's origin), so it is never drawn. The glyphs end the line's box; white
                // space the line's `width` counts (preserved, `pre`) is on their left. Tab stops
                // are not applied right to left (the line is one piece).
                let end = self.trim_end(line.start, line.end, |c| c == 0x0A || hangs(c));
                let visible = self.piece_width(line.start, end);
                let x = line.x + (line.width - visible).max(0.0);
                pieces.push(LineBox { end, x, width: visible, ..line });
                continue;
            }
            let mut from = line.start;
            let mut x = 0.0;
            for &(tab, stop) in self.tabs_in(line.start, line.end) {
                let width = self.segment_width(from, tab);
                if from < tab {
                    pieces.push(LineBox { start: from, end: tab, x: line.x + x, width, ..line });
                }
                x = stop.advance(x + width);
                from = tab + 1;
            }
            if from == line.start {
                pieces.push(line);
            } else if from < line.end {
                let width = self.segment_width(from, line.end);
                pieces.push(LineBox { start: from, x: line.x + x, width, ..line });
            }
        }
        self.backend.draw(paragraph, &pieces, origin, target);
    }
}

/// CSS `line-height` in px for a block; `normal` comes from the block font's metrics.
/// `metrics`: [`TextBackend::device_font_metrics`] of the block font (at its `scale`).
pub fn line_height(block: &BlockStyle, metrics: &FontMetrics) -> f64 {
    block.line_height.used_at(block.text.font_size, block.text.scale).unwrap_or(metrics.normal_line_height)
}

/// The ellipsis `text-overflow: ellipsis` / `-webkit-line-clamp` insert in `style`'s font and its
/// width, as Blink's `LineTruncator::SetupEllipsis` sets it up: U+2026 when the primary font has
/// a glyph for it, "..." otherwise ([`TextBackend::primary_has_char`]); shaped on its own
/// ([`TextStyle::ellipsis`]: no letter-spacing), its width rounded up to the layout unit
/// (`ShapeResult::SnappedWidth`, 1/64 px).
pub fn ellipsis(backend: &dyn TextBackend, style: &TextStyle) -> (&'static str, f64) {
    let text = if backend.primary_has_char(style, '\u{2026}') { "\u{2026}" } else { "..." };
    let style = TextStyle { ellipsis: true, ..style.clone() };
    (text, ceil_px(single_line_width(backend, text, &style)))
}

/// Width of `text` on one line in `style`'s font, without letter-spacing and without wrapping
/// (trailing whitespace included). For control labels and other single-line measurements.
pub fn single_line_width(backend: &dyn TextBackend, text: &str, style: &TextStyle) -> f64 {
    if text.is_empty() {
        return 0.0;
    }
    let style = TextStyle { letter_spacing: 0.0, ..style.clone() };
    let utf16: Vec<u16> = text.encode_utf16().collect();
    SHAPE_CALLS.add();
    let shaped = backend.shape(&utf16, &[ShapeRun { range: 0..utf16.len(), style: &style }]);
    let width = |start, end| segment_width(backend, &shaped.paragraph, &shaped.advances, start, end);
    let mut from = 0;
    let mut x = 0.0;
    let mut tabs = utf16.iter().enumerate().filter(|&(_, c)| *c == 0x09).peekable();
    if tabs.peek().is_some() {
        let stop = TabStop::new(backend.font_metrics(&style).space_advance, 0.0);
        for (tab, _) in tabs {
            x = stop.advance(x + width(from, tab));
            from = tab + 1;
        }
    }
    x + width(from, utf16.len())
}

fn segment_width(backend: &dyn TextBackend, paragraph: &Paragraph, advances: &[f64], start: usize, end: usize) -> f64 {
    if start == end {
        return 0.0;
    }
    backend.line_width(paragraph, start, end).map_or_else(|| advances[start..end].iter().sum(), |w| w.typographic)
}

#[derive(Clone, Copy)]
struct TabStop {
    interval: f64,
    minimum: f64,
    letter_spacing: f64,
}

impl TabStop {
    fn new(space: f64, letter_spacing: f64) -> Self {
        Self { interval: TAB_SIZE * (space + letter_spacing), minimum: space / 2.0, letter_spacing }
    }

    fn advance(self, x: f64) -> f64 {
        if self.interval <= 0.0 {
            return x + self.letter_spacing;
        }
        let next = ((x / self.interval).floor() + 1.0) * self.interval;
        if next - x < self.minimum { next + self.interval } else { next }
    }
}

fn is_document_space(c: u16) -> bool {
    matches!(c, 0x20 | 0x09 | 0x0A | 0x0D)
}

fn is_other_space_separator(c: u16) -> bool {
    // Chromium 159 treats only IDEOGRAPHIC SPACE as an additional hanging separator.
    c == 0x3000
}

/// CSS document whitespace plus Chromium's additional hanging separator.
pub fn hangs(c: u16) -> bool {
    is_document_space(c) || is_other_space_separator(c)
}

/// The code point at UTF-16 offset `i` (a lone surrogate as itself).
fn char_at(text: &[u16], i: usize) -> u32 {
    let c = text[i] as u32;
    if (0xD800..0xDC00).contains(&c) && i + 1 < text.len() && (0xDC00..0xE000).contains(&(text[i + 1] as u32)) {
        0x10000 + ((c - 0xD800) << 10) + (text[i + 1] as u32 - 0xDC00)
    } else {
        c
    }
}

/// The code point that ends just before UTF-16 offset `i`.
fn char_before(text: &[u16], i: usize) -> u32 {
    let c = text[i - 1] as u32;
    if (0xDC00..0xE000).contains(&c) && i >= 2 && (0xD800..0xDC00).contains(&(text[i - 2] as u32)) {
        char_at(text, i - 2)
    } else {
        c
    }
}

/// Characters that extend the grapheme before them (combining marks, joiners, variation
/// selectors, emoji modifiers and tags, Hangul medial / final jamo, Indic dependent signs).
pub(crate) fn extends(c: u32) -> bool {
    matches!(c,
        0x0300..=0x036F | 0x0483..=0x0489 | 0x0591..=0x05BD | 0x05BF | 0x05C1..=0x05C2 | 0x05C4..=0x05C5 | 0x05C7
        | 0x0610..=0x061A | 0x064B..=0x065F | 0x0670 | 0x06D6..=0x06DC | 0x06DF..=0x06E4 | 0x06E7..=0x06E8 | 0x06EA..=0x06ED
        | 0x0900..=0x0903 | 0x093A..=0x094F | 0x0951..=0x0957 | 0x0962..=0x0963 | 0x0981..=0x0983 | 0x09BC..=0x09D7
        | 0x0E31 | 0x0E34..=0x0E3A | 0x0E47..=0x0E4E | 0x1160..=0x11FF | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF
        | 0x200C..=0x200D | 0x20D0..=0x20FF | 0x302A..=0x302F | 0x3099..=0x309A | 0xD7B0..=0xD7FF | 0xFE00..=0xFE0F
        | 0xFE20..=0xFE2F | 0x1F3FB..=0x1F3FF | 0xE0020..=0xE007F | 0xE0100..=0xE01EF)
}

/// A grapheme cluster boundary before UTF-16 offset `i` (0 < i < len) as far as line breaking
/// needs one: not inside a surrogate pair, a combining sequence, an emoji ZWJ sequence or a
/// regional indicator pair, nor inside a shaped cluster (a unit with no advance of its own).
pub fn cluster_boundary(text: &[u16], advances: &[f64], i: usize) -> bool {
    if i == 0 || i >= text.len() {
        return false;
    }
    let unit = text[i] as u32;
    if (0xDC00..0xE000).contains(&unit) {
        return false;
    }
    let (prev, cur) = (char_before(text, i), char_at(text, i));
    if extends(cur) || prev == 0x200D || (prev == 0x0D && cur == 0x0A) {
        return false;
    }
    let ri = |c: u32| (0x1F1E6..=0x1F1FF).contains(&c);
    if ri(prev) && ri(cur) {
        // Pairs from the start of the run of indicators.
        let mut n = 0;
        let mut j = i;
        while j >= 2 && ri(char_before(text, j)) {
            n += 1;
            j -= 2;
        }
        return n % 2 == 0;
    }
    // A shaped cluster's later units carry no advance (a ligature, a conjunct); a zero-width
    // space is a boundary of its own.
    advances.get(i).is_none_or(|&a| a != 0.0) || cur == 0x200B || prev == 0x200B
}

/// A letter or digit for `word-break` (a typographic letter unit of any script).
fn letter(c: u32) -> bool {
    char::from_u32(c).is_some_and(|ch| ch.is_alphanumeric()) && !extends(c)
}

/// What may come right before a `break-all` opportunity (a letter treated as an ideograph): not
/// a space, an opening bracket, a quotation mark or a no-break glue character (UAX #14 OP, QU,
/// GL), which keep the next character with them.
fn breaks_before_letter(c: u32) -> bool {
    !matches!(c,
        0x09 | 0x0A | 0x0D | 0x20 | 0x3000 | 0x22 | 0x27 | 0x28 | 0x5B | 0x7B | 0xA0 | 0xA1 | 0xAB | 0xBB | 0xBF
        | 0x2018..=0x201F | 0x2039 | 0x203A | 0x2060 | 0x202F | 0xFEFF | 0x3008 | 0x300A | 0x300C | 0x300E | 0x3010
        | 0x3014 | 0x3016 | 0x3018 | 0x301A | 0xFF08 | 0xFF3B | 0xFF5B)
        && !extends(c)
}

/// `word-break` on the soft wrap opportunities: `break-all` adds one before every
/// letter / digit (grapheme boundaries) that follows a letter, a digit or punctuation that does
/// not hold on to it (Chromium treats letters as ideographs); `keep-all` removes those between
/// two letters / digits (CJK and Hangul words then break only at spaces and punctuation).
fn word_break(text: &[u16], advances: &[f64], mode: WordBreak, breaks: &mut Vec<usize>) {
    match mode {
        WordBreak::Normal => {}
        WordBreak::BreakAll => {
            for i in 1..text.len() {
                let (prev, cur) = (char_before(text, i), char_at(text, i));
                // A hyphen may also start the next line after a letter (Chromium's break-all).
                let hyphen = cur == 0x2D && letter(prev);
                if cluster_boundary(text, advances, i) && (letter(cur) && breaks_before_letter(prev) || hyphen) {
                    breaks.push(i);
                }
            }
            breaks.sort_unstable();
            breaks.dedup();
        }
        WordBreak::KeepAll => {
            breaks.retain(|&p| !(p > 0 && p < text.len() && letter(char_before(text, p)) && letter(char_at(text, p))));
        }
    }
}

pub fn soft_wrap_opportunities(text: &[u16], uax14: Vec<usize>) -> Vec<usize> {
    wrap_opportunities(text, uax14, WhiteSpace::Normal)
}

fn wrap_opportunities(text: &[u16], uax14: Vec<usize>, white_space: WhiteSpace) -> Vec<usize> {
    let length = text.len();
    let ascii_space = |c| matches!(c, 0x20 | 0x09);
    let space = |c| ascii_space(c) || is_other_space_separator(c);
    let indented = |i: usize| text[..i].iter().rposition(|&c| !ascii_space(c)).is_none_or(|p| text[p] == 0x0A);
    let mut set: Vec<usize> = uax14.into_iter().filter(|&p| {
        p > 0 && p < length
            && !space(text[p]) && (!ascii_space(text[p - 1]) || indented(p)) && text[p] != 0x0A
            // Chromium's ASCII tailoring keeps slashes attached to following ASCII words.
            && !(text[p - 1] == b'/' as u16 && text[p] <= 0x7F)
    }).collect();
    for i in 1..length {
        let previous = text[i - 1];
        let current = text[i];
        if current == 0x0A {
            continue; // Include the forced break on the preceding line.
        }
        if white_space == WhiteSpace::BreakSpaces && space(previous) {
            set.push(i);
        } else if ascii_space(previous) && !space(current) {
            if white_space == WhiteSpace::PreWrap || !indented(i) {
                set.push(i);
            }
        } else if previous == b'-' as u16 && current <= 0x7F {
            // Blink breaks before ASCII letters and before ASCII digits in word-internal
            // hyphenated forms. A leading minus sign stays attached to its number.
            let first = current as u8;
            let word_internal = i >= 2 && text[i - 2] <= 0x7F && (text[i - 2] as u8).is_ascii_alphanumeric();
            if first.is_ascii_alphabetic() || first.is_ascii_digit() && word_internal {
                set.push(i);
            } else if first.is_ascii_digit() {
                set.retain(|&p| p != i);
            }
        }
    }
    set.sort_unstable();
    set.dedup();
    set
}

/// Rounds up to the layout unit (1/64 px, WebKit's LayoutUnit).
pub fn ceil_px(v: f64) -> f64 {
    (v * 64.0).ceil() / 64.0
}

/// One LayoutUnit (1/64 px).
pub(crate) const LAYOUT_UNIT: f64 = 1.0 / 64.0;
