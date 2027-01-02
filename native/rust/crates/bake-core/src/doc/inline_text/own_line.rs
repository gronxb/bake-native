//! A part of a text that the app gives `display: block`: it has lines of its own, between the lines before and after it
//! (CSS 2.2 §9.2.1.1). It is laid out as a paragraph, and its lines become lines of the text around it. So a line clamp, the
//! line counts and the host see one list of lines.
use super::atoms::{Atom, InnerText};
use super::placement::{SpanBox, union};
use super::*;
use crate::sticky::dim_px;
use bake_css::CssDisplay;
use bake_text::inline::{BlockMargins, Margin};

/// Whether a style sheet gives an element `display: block`.
#[inline]
pub(in crate::doc) fn sheet_says_block(css: Option<&bake_css::ComputedStyle>) -> bool {
    // The value alone also comes from `position: absolute`. It is read first, since most parts of a text have another.
    css.is_some_and(|css| matches!(css.display, CssDisplay::Block | CssDisplay::ListItem) && css.declared.contains_key("display"))
}

/// Whether `n`, a part of a text, starts on a line of its own. A `Text` without a `display` computes to `block` too, and
/// is part of the line. Flex items are laid out apart.
#[inline]
pub(in crate::doc) unsafe fn is_block(n: &Node) -> bool {
    n.computed.display == DISPLAY_BLOCK
        && (sheet_says_block(n.css_computed.as_deref()) || n.style.get(StyleKey::Display).is_some())
        && !is_text_run(n)
        && (*n.parent).computed.display != DISPLAY_INLINE_FLEX
}

/// Lays out the block `child` in `room`, and gives its box, the margins that its neighbours see and its content widths.
pub(super) unsafe fn lay_out<H: NativeHostConfig>(
    child: *mut Node,
    bx: &InlineBox,
    room: MeasureWidth,
    text: &mut InnerText<'_, '_, H>,
) -> (ParagraphState, geometry::AtomicBox, BlockMargins, [f64; 2]) {
    let s = &(*child).computed;
    let around = match room {
        MeasureWidth::Definite(w) => Some(f64::from(w)),
        _ => None,
    };
    let basis = around.unwrap_or(0.) as f32;
    let px = |d| f64::from(dim_px(d, basis));
    let border = |w| if s.border_is_ring { 0. } else { f64::from(w) };
    let left = px(s.padding_left) + border(s.border_width_left);
    let right = px(s.padding_right) + border(s.border_width_right);
    let [top, bottom] = bx.block_edges;
    // The size of the content for a `width` or a `height`. A percentage of a size that is not known counts as `auto`.
    let content = |d: Dim, edges: f64, known: bool| match d {
        Dim::Auto => None,
        Dim::Point(_) => Some(px(d)),
        _ => known.then(|| px(d)),
    }
    .map(|size| if s.box_sizing == 0 { size } else { size - edges }.max(0.));
    let limited = |size: f64, [least, most]: [Dim; 2], edges: f64, known: bool| {
        let size = content(most, edges, known).map_or(size, |most| size.min(most));
        size.max(content(least, edges, known).unwrap_or(0.))
    };
    let (edges, margins) = (left + right, [px(s.margin_left), px(s.margin_right)]);
    let (widths, known) = ([s.min_width, s.max_width], around.is_some());
    let width = content(s.width, edges, known)
        .or_else(|| around.map(|w| (w - edges - margins[0] - margins[1]).max(0.)))
        .map(|w| limited(w, widths, edges, known));
    let inner_room = width.map_or(room, |w| MeasureWidth::Definite(w as f32));
    let mut inner = text.prepare(child, width.unwrap_or(0.) as f32, inner_room);
    layout_lines(&mut inner, inner_room, 0);
    let width = width.unwrap_or_else(|| limited(inner.layout.width, widths, edges, known)) + edges;

    // A percentage counts as `auto` here: it is one of the width that is asked for (CSS Sizing 3 §5.2.1).
    let own = content(s.width, edges, false);
    let widths = inner.content_widths().map(|w| (limited(own.unwrap_or(w), widths, edges, false) + edges + margins[0] + margins[1]).max(0.));

    // What is left of the line goes to an `auto` margin, and in a line from right to left to the left margin.
    let rest = around.map_or(0., |w| w - width - margins[0] - margins[1]);
    let from_right = (*(*child).parent).computed.inherited.direction == 1;
    let x = margins[0]
        + match (s.margin_left == Dim::Auto, s.margin_right == Dim::Auto) {
            (true, true) => rest.max(0.) / 2.,
            (true, false) => rest.max(0.),
            (false, false) if from_right => rest,
            _ => 0.,
        };

    // §8.3.1: a margin of the first or the last content goes through an edge without padding and border.
    let inside = inner.layout.margins();
    let open = s.overflow_y == 0;
    let auto_height = content(s.height, top + bottom, false).is_none();
    let zero = |d| content(d, top + bottom, false).unwrap_or(0.) == 0.;
    let through = inside.through && open && top == 0. && bottom == 0. && zero(s.height) && zero(s.min_height);
    let above = if open && top == 0. { inside.top } else { Margin::default() };
    let below = match (open && bottom == 0. && auto_height, inside.through) {
        (false, _) => Margin::default(),
        (true, false) => inside.bottom,
        (true, true) if through || top == 0. => Margin::default(),
        (true, true) => inside.top,
    };
    let natural = inner.layout.height - above.px() - below.px();
    let height = content(s.height, top + bottom, false).unwrap_or(natural);
    let height = limited(height, [s.min_height, s.max_height], top + bottom, false) + top + bottom;
    let content_top = top - above.px();
    let baseline = inner.layout.last_baseline().map_or(height, |baseline| content_top + baseline);
    let geometry = geometry::AtomicBox {
        metrics: AtomicMetrics { width: (x + width + margins[1]).max(0.), height, baseline },
        rect: Frame { x: x as f32, y: 0., w: width as f32, h: height as f32 },
        content: (x + left, content_top),
    };
    let margins = BlockMargins {
        top: Margin::new(px(s.margin_top)).join(above),
        bottom: Margin::new(px(s.margin_bottom)).join(below),
        through,
    };
    (inner, geometry, margins, widths)
}

impl ParagraphState {
    /// How wide the text is when it has blocks: as narrow as its content lets it be, and without a line that wraps.
    /// A block fills the room it gets, so this does not follow from `layout`.
    pub(super) fn content_widths(&self) -> [f64; 2] {
        let widths = || {
            #[cfg(test)]
            own_line_tests::SIZED.with(|n| n.set(n.get() + 1));
            let shaped = self.shaped.as_ref().unwrap();
            let sizes = |i: usize| -> Vec<AtomicMetrics> {
                self.atoms.iter().map(|a| AtomicMetrics { width: a.content_widths[i], ..a.geometry.metrics }).collect()
            };
            [shaped.layout_min_content(&sizes(0)).width, shaped.layout(None, &sizes(1)).width]
        };
        self.apart.as_ref().map_or_else(widths, |apart| *apart.content_widths.get_or_init(widths))
    }

    /// The width that the text asks for when it gets `room`: with blocks the fit-content size (CSS Sizing 3 §5.1).
    pub(super) fn fitting_width(&self, room: MeasureWidth) -> f64 {
        match room {
            MeasureWidth::Definite(w) if self.holds_blocks() => {
                let [least, most] = self.content_widths();
                most.min(least.max(w.into()))
            }
            _ => self.layout.width,
        }
    }
}

/// Puts the lines of the blocks in place of the one line that each has in `layout`. Returns how wide the place of each line is.
pub(super) fn splice_lines(atoms: &mut [Atom], layout: &mut InlineLayout, width: f32) -> Vec<f32> {
    let whole = std::mem::take(&mut layout.lines);
    let (mut first, mut rooms) = (Vec::with_capacity(whole.len()), Vec::with_capacity(whole.len()));
    let mut blocks = atoms.iter_mut().zip(&layout.atomics).filter(|(atom, _)| atom.own_line).peekable();
    for line in whole {
        first.push(layout.lines.len());
        let Some((atom, &(x, y))) = blocks.next_if(|(atom, _)| atom.offset == line.start) else {
            layout.lines.push(line);
            rooms.push(width);
            continue;
        };
        atom.first_line = layout.lines.len();
        let (dx, dy) = (x + atom.geometry.content.0, y + atom.geometry.content.1);
        layout.lines.extend(atom.lines.iter().map(|l| InlineLine {
            top: dy + l.top,
            baseline: dy + l.baseline,
            x: dx + l.x,
            start: line.start,
            end: line.end,
            ..*l
        }));
        rooms.extend_from_slice(&atom.rooms);
    }
    layout.fragments.iter_mut().for_each(|f| f.line = first[f.line]);
    layout.boxes.iter_mut().for_each(|b| b.line = first[b.line]);
    rooms
}

/// An inline box around a block reaches from its first piece to its last, and over the whole lines of the block. A piece
/// without width and a block without height do not count (`getBoundingClientRect`). `content`: where the text is, and
/// `frame` where a piece of it is.
pub(super) unsafe fn hold_blocks(
    boxes: &[(*mut Node, Option<usize>)],
    edges: &[InlineBox],
    pieces: &[BoxFragment],
    spans: &mut [SpanBox],
    content: Frame,
    frame: impl Fn(&BoxFragment) -> Frame,
) {
    let on_its_own = |i: usize| is_block(&*boxes[i].0) || matches!((*boxes[i].0).computed.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX);
    let mut seen = vec![false; boxes.len()];
    for (block, &(node, parent)) in boxes.iter().enumerate() {
        let Some(rect) = spans[block].bounds.filter(|_| is_block(&*node)) else { continue };
        let Some(first) = parent.filter(|&i| !on_its_own(i)) else { continue };
        let around = std::iter::successors(boxes[first].1, |&i| boxes[i].1).find(|&i| on_its_own(i));
        let line = around.and_then(|i| Some((spans[i].bounds?, &edges[i]))).map_or(content, |(outer, b)| {
            let [left, right] = [usize::from(b.rtl), usize::from(!b.rtl)].map(|side| (b.border[side] + b.padding[side]) as f32);
            Frame { x: outer.x + left, w: outer.w - left - right, ..outer }
        });
        // `position: relative` moves the block, and not the line it has.
        let rect = Frame { x: line.x, y: rect.y - geometry::offset(&(*node).computed, line.w).1 as f32, w: line.w, h: rect.h };
        for i in std::iter::successors(Some(first), |&i| boxes[i].1).take_while(|&i| Some(i) != around) {
            if !std::mem::replace(&mut seen[i], true) {
                let own = pieces.iter().filter(|f| f.inline_box == i && f.width > 0.).map(&frame);
                spans[i].bounds = own.fold(None, |all, f| Some(union(all, f))).or(spans[i].bounds.filter(|_| rect.h == 0.));
            }
            if rect.h > 0. {
                spans[i].bounds = Some(union(spans[i].bounds, rect));
            }
        }
    }
}
