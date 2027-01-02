//! The parts of a text that are laid out as a paragraph of their own: inline-blocks, and blocks (`own_line`).
use super::*;

pub(super) struct Atom {
    pub index: usize,
    pub item: usize,
    pub offset: usize,
    pub geometry: geometry::AtomicBox,
    /// How wide it is in a text of its own width: as narrow as it can be, and on one line.
    pub content_widths: [f64; 2],
    /// Its own lines, kept for the layout dump. A fragment in `boxes` names one of them.
    pub lines: Vec<InlineLine>,
    pub boxes: Vec<BoxFragment>,
    pub paint: Vec<PaintFragment>,
    /// A block: its lines are lines of the paragraph, from `first_line` on.
    pub own_line: bool,
    pub first_line: usize,
    /// How wide the place of each of `lines` is (`ParagraphState::rooms`).
    pub rooms: Vec<f32>,
}

/// What measures the text inside.
pub(super) struct InnerText<'a, 'm, H: NativeHostConfig> {
    pub metrics: &'a mut Measurement<'m, H>,
    pub styled: Option<StyledMeasureFn>,
    pub font: Option<StyledFontMetricsFn>,
}

impl<H: NativeHostConfig> InnerText<'_, '_, H> {
    pub unsafe fn prepare(&mut self, node: *mut Node, basis: f32, room: MeasureWidth) -> ParagraphState {
        prepare(node, self.metrics, self.styled, self.font, basis, room, false)
    }
}

/// Lays out an inline-block. It is as wide as its text, but not wider than the line, unless it has
/// something that cannot wrap. Also how wide the line must be for that, and the content widths.
unsafe fn lay_out_inline_block<H: NativeHostConfig>(
    child: *mut Node,
    bx: &InlineBox,
    basis: f32,
    room: MeasureWidth,
    inside: bool,
    text: &mut InnerText<'_, '_, H>,
) -> (ParagraphState, geometry::AtomicBox, f32, [f64; 2]) {
    let s = &(*child).computed;
    let mut inner = text.prepare(child, basis, MeasureWidth::MaxContent);
    layout_lines(&mut inner, MeasureWidth::MaxContent, 0);
    let natural = inner.layout.width;
    let (edges, declared) = (bx.margin.iter().chain(&bx.border).chain(&bx.padding).sum::<f64>(), s.width != Dim::Auto);
    let whole = (natural + edges) as f32;
    let least = |inner: &ParagraphState| inner.content_widths()[0].min(natural);
    let (width, needs, least) = match room {
        _ if declared => (natural, 0., natural),
        MeasureWidth::Definite(w) if !bake_text::line_fits(whole.into(), w.into(), text.metrics.dpr.into()) => {
            let least = least(&inner);
            ((f64::from(w) - edges).max(least), whole, least)
        }
        _ => (natural, whole, if inside { least(&inner) } else { natural }),
    };
    if width < natural || inner.holds_blocks {
        let room = MeasureWidth::Definite(width as f32);
        if inner.follows(room) {
            Letters::give_back(child, &mut inner);
            inner = text.prepare(child, basis, room);
        }
        layout_lines(&mut inner, room, 0);
    }
    let geometry = geometry::atomic(s, bx, basis, width, &inner.layout);
    let used = geometry.metrics.width;
    (inner, geometry, needs, [least, natural].map(|w| used - width + w))
}

impl ParagraphState {
    /// Whether the parts that are laid out on their own have other lines when the text has `room`.
    pub(super) fn follows(&self, room: MeasureWidth) -> bool {
        let px = |room| match room {
            Some(MeasureWidth::Definite(w)) => w,
            _ => f32::INFINITY,
        };
        self.room != Some(room) && (self.holds_blocks || px(self.room).min(px(Some(room))) < self.atoms_need)
    }
}

impl Builder {
    /// Takes in `child`, the box `index`, which is laid out on its own.
    pub(super) unsafe fn atom<H: NativeHostConfig>(
        &mut self,
        child: *mut Node,
        index: usize,
        parent: Option<usize>,
        own_line: bool,
        mut text: InnerText<'_, '_, H>,
    ) {
        let (basis, room) = (self.state.basis, self.state.room.unwrap_or(MeasureWidth::MaxContent));
        if let Some(i) = self.pending_space.take() {
            self.state.runs[i].text.push(' ');
        }
        let (mut inner, geometry, content_widths) = if own_line {
            let (inner, geometry, margins, content_widths) = own_line::lay_out(child, &self.boxes[index], room, &mut text);
            if self.line_has_content() {
                self.items.push(InlineItem::Break { parent });
            }
            self.items.push(InlineItem::Block { parent, margins });
            self.state.holds_blocks = true;
            (inner, geometry, content_widths)
        } else {
            let (inner, geometry, needs, content_widths) = lay_out_inline_block(child, &self.boxes[index], basis, room, self.inside, &mut text);
            self.items.push(InlineItem::Atomic { parent, vertical_align: self.boxes[index].vertical_align, breaks: [true; 2] });
            self.state.atoms_need = self.state.atoms_need.max(needs);
            (inner, geometry, content_widths)
        };
        inner.position();
        self.boxes.extend_from_slice(inner.shaped.as_ref().unwrap().boxes());
        Letters::give_back(child, &mut inner);
        self.has_text = !own_line;
        self.after_block = own_line;
        let item = self.items.len() - 1;
        if own_line {
            self.line_from = self.items.len();
        }
        self.state.relative_basis |= inner.relative_basis;
        self.state.blocks_inside |= own_line || inner.blocks_inside;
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
        self.state.nested.extend(inner.nested.into_iter().map(|(base, a)| (base + start, a)));
        self.state.nested.extend(inner.atoms.into_iter().map(|a| (start, Atom { paint: Vec::new(), ..a })));
        let rooms = match inner.width {
            _ if !inner.rooms.is_empty() => inner.rooms,
            Some(MeasureWidth::Definite(w)) => vec![w; inner.layout.lines.len()],
            _ => vec![f32::INFINITY; inner.layout.lines.len()],
        };
        self.state.atoms.push(Atom {
            index, item, offset: 0, geometry, content_widths, lines: inner.layout.lines, boxes: inner.layout.boxes, paint: inner.paint,
            own_line, first_line: 0, rooms,
        });
    }

    /// No line has this space. It keeps the words apart where the text is read as a whole.
    #[cold]
    pub(super) fn space_after_block(&mut self, run: usize) {
        self.after_block = false;
        if run > 0 {
            self.state.runs[run - 1].text.push(' ');
        }
    }

    /// The edges of an inline box after the last block have a line of their own.
    pub(super) fn end_line(&mut self) {
        if self.state.holds_blocks && !self.has_text && self.line_has_content() {
            self.items.push(InlineItem::Break { parent: None });
        }
    }

    /// Whether the line that a block ends has something on it. The edges of an inline box count, its end alone does not.
    fn line_has_content(&self) -> bool {
        self.has_text
            || self.items[self.line_from..].iter().any(|item| match item {
                InlineItem::Open(i) => has_edge(&self.boxes[*i], 0),
                InlineItem::Close(i) => has_edge(&self.boxes[*i], 1),
                _ => false,
            })
    }
}

fn has_edge(b: &InlineBox, side: usize) -> bool {
    b.margin[side] != 0. || b.border[side] != 0. || b.padding[side] != 0.
}
