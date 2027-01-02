//! Blocks between the lines of a paragraph, as in CSS 2.2 §9.2.1.1: where each one starts, and which vertical margins
//! collapse (§8.3.1).
use super::{AtomicMetrics, InlineLayout, InlineLine, InlineParagraph};

/// Vertical margins that touch: the largest of those above zero and the smallest of those below.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Margin {
    above_zero: f64,
    below_zero: f64,
}

impl Margin {
    pub fn new(px: f64) -> Margin {
        Margin { above_zero: px.max(0.0), below_zero: px.min(0.0) }
    }

    pub fn join(self, other: Margin) -> Margin {
        Margin { above_zero: self.above_zero.max(other.above_zero), below_zero: self.below_zero.min(other.below_zero) }
    }

    /// How far it keeps two blocks apart, in px.
    pub fn px(self) -> f64 {
        self.above_zero + self.below_zero
    }
}

/// The vertical margins of a block, with those of its first and last content that reach through its edges.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BlockMargins {
    pub top: Margin,
    pub bottom: Margin,
    /// Nothing is between the two: no line, no height and no edge. So they collapse with each other.
    pub through: bool,
}

/// An `InlineItem::Block` of a paragraph.
#[derive(Clone, Copy, Debug)]
pub(super) struct Block {
    /// The UTF-16 offset of its one unit.
    pub at: usize,
    pub atomic: usize,
    pub margins: BlockMargins,
}

/// Goes down the lines of a paragraph and keeps the margin that still waits for what comes next.
pub(super) struct Flow<'a> {
    blocks: std::slice::Iter<'a, Block>,
    next: usize,
    waiting: Margin,
    /// The margin above the first line or the first block with a height, once there is one.
    first: Option<Margin>,
    /// Of the widest block.
    width: f64,
}

impl<'a> Flow<'a> {
    pub fn new(blocks: &'a [Block]) -> Flow<'a> {
        Flow { blocks: blocks.iter(), next: blocks.first().map_or(usize::MAX, |b| b.at), waiting: Margin::default(), first: None, width: 0.0 }
    }

    /// The line `[s, e)` comes next, below `top`. The one of a block goes to `out`, and the answer is true.
    #[inline(never)]
    pub fn next_line(&mut self, (s, e): (usize, usize), atomics: &[AtomicMetrics], top: &mut f64, out: &mut InlineLayout) -> bool {
        if s != self.next {
            self.first.get_or_insert(self.waiting);
            *top += std::mem::take(&mut self.waiting).px();
            return false;
        }
        let Some(block) = self.blocks.next() else { return false };
        self.next = self.blocks.as_slice().first().map_or(usize::MAX, |b| b.at);
        let AtomicMetrics { width, height, baseline } = atomics.get(block.atomic).copied().unwrap_or_default();
        let y = self.place(block, height, top);
        out.atomics[block.atomic] = (0.0, y);
        out.lines.push(InlineLine { start: s, end: e, top: y, height, baseline: y + baseline, x: 0.0, width });
        self.width = self.width.max(width);
        true
    }

    /// Places a block `height` high below `top`, which moves to its end. Returns where it starts.
    fn place(&mut self, block: &Block, height: f64, top: &mut f64) -> f64 {
        let BlockMargins { top: above, bottom, through } = block.margins;
        let margin = self.waiting.join(above);
        let y = *top + margin.px();
        if through {
            self.waiting = margin.join(bottom);
        } else {
            self.first.get_or_insert(margin);
            self.waiting = bottom;
            *top = y + height;
        }
        y
    }

    /// The paragraph ends: its height gets the last margin. Returns how wide the widest block is.
    #[inline(never)]
    pub fn end(self: Box<Self>, out: &mut InlineLayout) -> f64 {
        out.height += self.waiting.px();
        out.block_margins = Some(Box::new(match self.first {
            Some(first) => BlockMargins { top: first, bottom: self.waiting, through: false },
            None => BlockMargins { top: self.waiting, bottom: Margin::default(), through: true },
        }));
        self.width
    }
}

impl InlineLayout {
    /// The margins at the top and the bottom that `height` has in it. They collapse with the ones around a block that has
    /// no edge there.
    pub fn margins(&self) -> BlockMargins {
        let none = BlockMargins { through: self.lines.is_empty(), ..Default::default() };
        self.block_margins.as_deref().copied().unwrap_or(none)
    }
}

impl InlineParagraph {
    /// None without a block: then no line pays for it.
    pub(super) fn flow(&self) -> Option<Box<Flow<'_>>> {
        (!self.blocks.is_empty()).then(|| Box::new(Flow::new(&self.blocks)))
    }

    /// Whether the end of a box at `at` is not on the line from `s` to `e` that it would be on, because a block comes
    /// right before it: it is on the line below the block.
    #[cold]
    pub(super) fn goes_below_a_block(&self, at: usize, s: usize, e: usize, last: bool) -> bool {
        (at == s || (at == e && !last)) && self.blocks.binary_search_by_key(&at, |b| b.at + 1).is_ok()
    }
}
