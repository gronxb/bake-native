// Included once for each commit. `bt` is its bake-text.
use crate::{shapers as sh, spec as sp};
use bt::inline::*;
use bt::*;
use std::sync::Arc;

pub struct Back {
    pub s: Arc<dyn sh::Shaper>,
    pub log: Arc<sh::Log>,
}

impl TextBackend for Back {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        self.log.shape(text.len());
        let runs: Vec<sh::SRun> = runs
            .iter()
            .map(|r| sh::SRun { range: r.range.clone(), font: r.style.font_weight as usize, size: r.style.font_size, ls: r.style.letter_spacing })
            .collect();
        let adv = if text.is_empty() || runs.is_empty() { vec![0.0; text.len()] } else { self.s.adv(text, &runs) };
        Shaped { advances: adv.clone(), paragraph: Paragraph(Box::new(sh::Para { text: text.to_vec(), runs, adv })) }
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        let mut breaks = FixedBackend.line_breaks(text);
        if sh::NO_FLAG_BREAKS.load(std::sync::atomic::Ordering::Relaxed) {
            breaks.retain(|&i| !(sh::half(text, i) && i >= 2 && sh::half(text, i - 2)));
        }
        breaks
    }
    fn line_width(&self, p: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        self.log.line(start, end);
        let typographic = self.s.line(p.downcast_ref::<sh::Para>()?, start, end)?;
        Some(LineWidth { typographic, trailing_whitespace: 0.0 })
    }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}

/// The core's backend has no callback at all.
pub struct Plain(pub Arc<dyn sh::Shaper>);
impl TextBackend for Plain {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        let runs: Vec<sh::SRun> =
            runs.iter().map(|r| sh::SRun { range: r.range.clone(), font: 0, size: r.style.font_size, ls: r.style.letter_spacing }).collect();
        Shaped { advances: self.0.adv(text, &runs), paragraph: Paragraph::none() }
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}

fn style(r: &sp::Font, scale: f64) -> TextStyle {
    TextStyle { font_size: r.size, letter_spacing: r.ls, font_weight: r.font as i64, scale, ..Default::default() }
}

pub fn block(b: &sp::Blk) -> BlockStyle {
    BlockStyle {
        text: style(&b.font, b.scale),
        line_height: LineHeight::Normal,
        white_space: [WhiteSpace::Normal, WhiteSpace::Nowrap, WhiteSpace::Pre, WhiteSpace::PreWrap, WhiteSpace::PreLine, WhiteSpace::BreakSpaces][b.ws],
        text_align: [TextAlign::Start, TextAlign::Center, TextAlign::Right][b.align],
        word_break: [WordBreak::Normal, WordBreak::BreakAll, WordBreak::KeepAll][b.wb],
        overflow_wrap: [OverflowWrap::Normal, OverflowWrap::BreakWord, OverflowWrap::Anywhere][b.ow],
        rtl: b.rtl,
    }
}

/// The texts of the paragraph in one [`TextLayout`]. A forced break is a line feed.
pub fn layout(s: &sp::Spec, backend: Arc<dyn TextBackend>) -> TextLayout {
    let runs = s
        .items
        .iter()
        .filter_map(|it| match it {
            sp::It::Text { text, font, .. } => Some(TextRun::new(text.clone(), style(font, s.blk.scale))),
            sp::It::Break { .. } => Some(TextRun::new("\n", style(&s.blk.font, s.blk.scale))),
            _ => None,
        })
        .collect();
    TextLayout::new(backend, runs, block(&s.blk))
}

pub fn para(s: &sp::Spec, backend: Arc<dyn TextBackend>) -> InlineParagraph {
    let scale = s.blk.scale;
    let items: Vec<InlineItem> = s
        .items
        .iter()
        .map(|it| match it {
            sp::It::Text { text, font, parent, nowrap } => InlineItem::Text { text: text.clone(), style: style(font, scale), parent: *parent, nowrap: *nowrap },
            sp::It::Open(b) => InlineItem::Open(*b),
            sp::It::Close(b) => InlineItem::Close(*b),
            sp::It::Atomic { parent, breaks } => InlineItem::Atomic { parent: *parent, vertical_align: VerticalAlign::Baseline, breaks: *breaks },
            sp::It::Break { parent } => InlineItem::Break { parent: *parent },
        })
        .collect();
    let boxes = s
        .boxes
        .iter()
        .map(|b| InlineBox {
            parent: b.parent,
            style: style(&s.blk.font, scale),
            line_height: LineHeight::Normal,
            vertical_align: VerticalAlign::Baseline,
            shaped_apart: false,
            rtl: b.rtl,
            margin: b.margin,
            border: [0.0; 2],
            padding: b.padding,
            block_edges: [0.0; 2],
        })
        .collect();
    let p = InlineParagraph::new(backend, items, boxes, block(&s.blk));
    if s.kerning.is_empty() { p } else { p.with_kerning(s.kerning.clone()) }
}

pub fn atomics(s: &sp::Spec) -> Vec<AtomicMetrics> {
    s.atomics.iter().map(|&width| AtomicMetrics { width, height: 10.0, baseline: 8.0 }).collect()
}

/// Start, end, and the bits of the width.
pub fn lines(t: &TextLayout, w: Option<f64>) -> Vec<(usize, usize, u64)> {
    t.lines(w).iter().map(|l| (l.start, l.end, l.width.to_bits())).collect()
}

pub fn backend(s: &Arc<dyn sh::Shaper>, log: &Arc<sh::Log>) -> Arc<dyn TextBackend> {
    Arc::new(Back { s: s.clone(), log: log.clone() })
}

pub fn plain(s: &Arc<dyn sh::Shaper>) -> Arc<dyn TextBackend> {
    Arc::new(Plain(s.clone()))
}
