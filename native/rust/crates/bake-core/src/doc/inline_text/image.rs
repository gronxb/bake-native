//! An `Image` in a line of text is an atomic inline box (CSS 2.2 §9.2.2). The paragraph gives it its place, and its
//! view is a child of the paragraph's view. For the rest it is a box like any other.
use super::*;

/// An image of a paragraph, also one inside a span or an inline-block of it.
pub(super) struct InlineImage {
    /// Its entry in `ParagraphState::boxes`.
    pub(super) index: usize,
    /// The width that its percentages count from: of the text or of the inline-block around it.
    basis: f32,
    /// `None`: no line has it, or the ellipsis hides it.
    drawn: Option<Drawn>,
}

#[derive(Clone, Copy)]
struct Drawn {
    /// In its DOM parent.
    frame: Frame,
    /// From the border box of the paragraph.
    offset: (f32, f32),
}

/// Whether the display and the position of `image` put it in a line. A block or a floating layer is a box between
/// the texts.
pub(super) fn is_inline(image: &Node) -> bool {
    image.kind == Tag::Image
        && matches!(image.computed.display, DISPLAY_INLINE | DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
        && matches!(image.computed.position, POSITION_STATIC | POSITION_RELATIVE)
}

/// Whether `child` can be in the lines of `n`. The children of an inline-flex box are its items, not a line.
pub(super) fn fits(n: &Node, child: &Node) -> bool {
    child.kind == Tag::Image
        && n.computed.display != DISPLAY_INLINE_FLEX
        && (child.computed.display == DISPLAY_NONE || is_inline(child))
}

/// A text in a text has no view, and its images are in the view of the outer one. This one keeps its view and its images,
/// for it is no box of a line, or it clips, hides or transforms what is in it, or a direct write or an animation can.
pub(super) unsafe fn needs_own_view(n: &Node) -> bool {
    unsafe fn holds_image(n: &Node) -> bool {
        n.children.iter().any(|&c| (*c).computed.display != DISPLAY_NONE && ((*c).kind == Tag::Image || holds_image(&*c)))
    }
    let c = &n.computed;
    let changes_content = c.overflow_x != 0 || c.overflow_y != 0 || c.establishes_fixed_cb() || n.transforms_without_commit();
    let has_own_box = match c.display {
        DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX => changes_content,
        DISPLAY_BLOCK | DISPLAY_FLEX | DISPLAY_GRID => has_own_display(n),
        _ => false,
    };
    // As long as the style names it, also after its end: the first frame needs the view, and the end moves nothing.
    let is_animated = n.css_computed.as_ref().is_some_and(|s| s.motion.animations.iter().any(|a| !a.frames.is_empty()));
    (has_own_box || c.clip_path_empty || is_animated || !matches!(c.position, POSITION_STATIC | POSITION_RELATIVE)) && holds_image(n)
}

/// The text whose view holds the view of `node`: the outermost paragraph around an image in a line.
pub(crate) unsafe fn paragraph_of_image(node: &Node) -> Option<*mut Node> {
    if node.kind != Tag::Image {
        return None;
    }
    let (mut found, mut at) = (None, node.parent);
    while !at.is_null() && (*at).paragraph.is_some() {
        found = Some(at);
        at = (*at).parent;
    }
    found
}

/// Calls `visit` for the images in the view of the paragraph `text`, in the order of the text. They come from the live
/// tree, not from the paragraph: an image can be removed or moved before the next commit.
pub(crate) unsafe fn visit_images(text: *const Node, visit: &mut impl FnMut(*mut Node)) {
    unsafe fn walk(text: *const Node, node: &Node, visit: &mut impl FnMut(*mut Node)) {
        for &child in &node.children {
            let c = &*child;
            if c.computed.display == DISPLAY_NONE {
                continue;
            }
            if c.kind != Tag::Image {
                walk(text, c, visit);
            } else if c.view_attached && std::ptr::eq(crate::paint_order::host_parent(child), text) {
                visit(child);
            }
        }
    }
    walk(text, &*text, visit);
}

/// The spans around an image have no view that could fade it: their opacity goes into its own.
pub(in crate::doc) unsafe fn opacity_of_spans(node: &Node) -> f32 {
    paragraph_of_image(node).map_or(1., |p| boxes::effective_span_opacity(node.parent, p))
}

/// Whether the host has `node`, an image, with another opacity than it must have: a span has a new one, or another text
/// draws the image now, or none.
pub(in crate::doc) unsafe fn has_new_opacity(node: &Node) -> bool {
    node.kind == Tag::Image
        && node.applied.visual.as_ref().is_some_and(|v| v.opacity != super::super::paint::host_opacity(node))
}

/// The padding and the border of an image in a line. The layout tree has no box for it.
pub(in crate::doc) unsafe fn image_insets(node: &Node) -> Option<[f32; 4]> {
    let paragraph = (*paragraph_of_image(node)?).paragraph.as_deref()?;
    let c = &node.computed;
    let relative = [c.padding_top, c.padding_right, c.padding_bottom, c.padding_left].iter().any(|d| d.is_relative());
    let own = |image: &&InlineImage| std::ptr::eq(paragraph.boxes[image.index].0, node);
    let basis = if relative { paragraph.images.iter().find(own)?.basis } else { 0. };
    Some(geometry::insets(c, basis).map(|v| v as f32))
}

impl Builder {
    pub(super) unsafe fn push_image(&mut self, node: *mut Node, index: usize, parent: Option<usize>, nowrap: bool, dpr: f32) {
        let Space { own, .. } = self.state.space;
        let c = &(*node).computed;
        let size = crate::layout::replaced_size(node, own, dpr);
        let basis = geometry::basis_of(own);
        self.state.relative_image |= geometry::depends_on_width(c) || c.min_width.is_relative() || c.max_width.is_relative();
        self.state.images.push(InlineImage { index, basis, drawn: None });
        let geometry = geometry::replaced(c, basis, size);
        let item = self.push_atomic(parent, self.boxes[index].vertical_align, nowrap);
        self.state.atoms.push(Atom {
            index, item, offset: 0, geometry, lines: Vec::new(), boxes: Vec::new(), paint: Vec::new(),
        });
    }
}

impl ParagraphState {
    pub(crate) fn has_images(&self) -> bool {
        !self.images.is_empty()
    }

    /// Takes over the images of an inline-block whose boxes start at `start` here.
    pub(super) fn add_images(&mut self, inner: Vec<InlineImage>, start: usize) {
        self.images.extend(inner.into_iter().map(|image| InlineImage { index: image.index + start, ..image }));
    }

    /// Notes where the image `boxes[index]` is drawn. False when it is not.
    pub(super) fn place_image(&mut self, index: usize, bounds: Option<Frame>, frame: Frame) -> bool {
        // In the order of `boxes`, as `collect` visits them.
        let Ok(at) = self.images.binary_search_by_key(&index, |image| image.index) else { return false };
        // The ellipsis stands in its place.
        let is_hidden = self.hidden_boxes.iter().any(|&b| self.layout.boxes[b].inline_box == index);
        let drawn = bounds.filter(|_| !is_hidden).map(|b| Drawn { frame, offset: (b.x, b.y) });
        self.images[at].drawn = drawn;
        drawn.is_some()
    }

    /// Whether a touch finds `boxes[index]` at its place in the line. An image on the screen is found as a box of its
    /// own (`events.rs`), and one that the ellipsis hides gets no touch under the ellipsis.
    pub(super) fn finds_in_line(&self, index: usize, on_ellipsis: bool) -> bool {
        self.images
            .binary_search_by_key(&index, |image| image.index)
            .map_or(true, |at| self.images[at].drawn.is_none() && !on_ellipsis)
    }

    /// The images on the screen, in the order of the text.
    pub(crate) fn drawn_images(&self) -> impl Iterator<Item = *mut Node> + '_ {
        self.images.iter().filter(|image| image.drawn.is_some()).map(|image| self.boxes[image.index].0)
    }

    /// Whether the name of the paragraph can have changed with an image or a span in it.
    pub(in crate::doc) unsafe fn has_new_name(&self) -> bool {
        self.has_images() && self.boxes.iter().any(|&(node, _)| (*node).dirty & DIRTY_A11Y != 0)
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// After a direct write to `node`: an image in a text can have another place among the others in the next commit. Only
    /// the way to it is marked. The image stays clean, so the next direct writes go to the host at once too.
    pub(in crate::doc) unsafe fn note_new_level(&self, node: *mut Node) {
        if let Some(text) = paragraph_of_image(&*node)
            && crate::paint_order::has_new_level(node, text, &self.overlays)
        {
            mark_dirty(node, 0);
        }
    }

    /// Brings the images of a paragraph to the host after its text. `placed`: the lines were laid out again.
    pub(in crate::doc) unsafe fn apply_images(
        &mut self,
        ptr: *mut Node,
        placed: bool,
        snapped_origin: (f32, f32),
        in_scroll: Frame,
        stats: &mut CommitStats,
    ) {
        let count = (*ptr).paragraph.as_ref().map_or(0, |p| p.images.len());
        if count == 0 {
            return;
        }
        let grid = self.layout.grid();
        (*ptr).applied.has_lift_candidate = false;
        for i in 0..count {
            let p = (*ptr).paragraph.as_ref().unwrap();
            let InlineImage { index, drawn, .. } = p.images[i];
            let node = p.boxes[index].0;
            // Between the paragraph and an image in a span or an inline-block is no other view.
            let mut around = (*node).parent;
            while around != ptr {
                (*around).applied.has_lift_candidate = true;
                (*ptr).applied.has_lift_candidate = true;
                around = (*around).parent;
            }
            let Some(Drawn { frame, offset: (x, y) }) = drawn else {
                (*node).dirty = 0;
                continue;
            };
            if crate::paint_order::has_new_level(node, ptr, &self.overlays) {
                (*node).dirty |= DIRTY_VISUAL;
            }
            let place = (*ptr).applied.place.at((grid.device(x).into(), grid.device(y).into()));
            let scroll_origin = (in_scroll.x + x - frame.x, in_scroll.y + y - frame.y);
            self.apply_inline_box(node, (frame, place), placed, snapped_origin, scroll_origin, in_scroll, stats);
        }
        self.attach_host_children(ptr, stats);
    }
}
