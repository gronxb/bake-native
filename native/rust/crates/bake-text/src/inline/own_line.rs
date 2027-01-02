//! Blocks between the lines of a paragraph, as in CSS 2.2 §9.2.1.1: where each one starts, and which vertical margins
//! collapse (§8.3.1).
use super::InlineParagraph;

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
}

impl<'a> Flow<'a> {
    pub fn new(blocks: &'a [Block]) -> Flow<'a> {
        Flow { blocks: blocks.iter(), next: blocks.first().map_or(usize::MAX, |b| b.at), waiting: Margin::default(), first: None }
    }

    /// The block whose line starts at `start`.
    #[inline]
    pub fn block_at(&mut self, start: usize) -> Option<&'a Block> {
        if start != self.next {
            return None;
        }
        let block = self.blocks.next();
        self.next = self.blocks.as_slice().first().map_or(usize::MAX, |b| b.at);
        block
    }

    /// Places a block `height` high below `top`, which moves to its end. Returns where it starts.
    pub fn place(&mut self, block: &Block, height: f64, top: &mut f64) -> f64 {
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

    /// A line of text comes next.
    #[inline]
    pub fn line(&mut self, top: &mut f64) {
        self.first.get_or_insert(self.waiting);
        *top += std::mem::take(&mut self.waiting).px();
    }

    /// The height of the paragraph, and the margins in it at its two ends.
    pub fn end(self, top: f64) -> (f64, BlockMargins) {
        let margins = match self.first {
            Some(first) => BlockMargins { top: first, bottom: self.waiting, through: false },
            None => BlockMargins { top: self.waiting, bottom: Margin::default(), through: true },
        };
        (top + self.waiting.px(), margins)
    }
}

impl InlineParagraph {
    /// Whether the end of a box at `at` is not on the line from `s` to `e` that it would be on, because a block comes
    /// right before it: it is on the line below the block.
    #[cold]
    pub(super) fn goes_below_a_block(&self, at: usize, s: usize, e: usize, last: bool) -> bool {
        (at == s || (at == e && !last)) && self.blocks.binary_search_by_key(&at, |b| b.at + 1).is_ok()
    }
}
