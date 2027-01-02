//! What a text with parts that are laid out on their own was made from. A new class marks a part as changed although only a
//! color is new, and then the lines stay as they are (`Inputs`). With a new width, or a new word in another part, the
//! letters keep their shapes (`Letters`). Other fonts clear both, with the whole state (`invalidate_font_metrics`).
use super::*;

/// The text and its parts, each one before what is in it.
pub(super) struct Inputs(Vec<Part>);

struct Part {
    node: *mut Node,
    parent: *mut Node,
    text: Option<String>,
    style: BlockStyle,
    computed: StyleComputed,
    shaped_apart: bool,
    own_line: bool,
}

impl Inputs {
    /// `None`: a view in the text has a size that its style does not tell.
    pub unsafe fn of(text: *mut Node, dpr: f32) -> Option<Box<Self>> {
        unsafe fn read(node: *mut Node, dpr: f32, parts: &mut Vec<Part>) -> bool {
            let n = &*node;
            if n.kind != Tag::Text {
                return false;
            }
            parts.push(Part {
                node,
                parent: n.parent,
                text: n.text_outside_children().map(str::to_owned),
                style: style(n, dpr),
                computed: n.computed,
                shaped_apart: is_shaped_apart(n),
                own_line: own_line::is_block(n),
            });
            n.children.iter().filter(|&&child| (*child).computed.display != DISPLAY_NONE).all(|&child| read(child, dpr, parts))
        }
        let mut parts = Vec::new();
        read(text, dpr, &mut parts).then(|| Box::new(Self(parts)))
    }

    /// Whether the text would get the same lines again.
    pub unsafe fn are_the_same(&self, text: *mut Node, dpr: f32) -> bool {
        unsafe fn compare(node: *mut Node, dpr: f32, parts: &mut std::slice::Iter<Part>) -> bool {
            let n = &*node;
            parts.next().is_some_and(|part| part.node == node && part.parent == n.parent && part.is_same(n, dpr))
                && n.children.iter().filter(|&&child| (*child).computed.display != DISPLAY_NONE).all(|&child| compare(child, dpr, parts))
        }
        let mut parts = self.0.iter();
        compare(text, dpr, &mut parts) && parts.next().is_none()
    }
}

impl Part {
    unsafe fn is_same(&self, n: &Node, dpr: f32) -> bool {
        let inherited = InheritedStyle { color: n.computed.inherited.color, ..self.computed.inherited };
        self.text.as_deref() == n.text_outside_children()
            && inherited == n.computed.inherited
            && !self.computed.layout_differs(&n.computed)
            && self.shaped_apart == is_shaped_apart(n)
            && self.own_line == own_line::is_block(n)
            && self.style == style(n, dpr)
    }
}

/// The build refuses `vertical-align`, and such a text stands on the baseline. It still ends the shaping.
pub(super) fn is_shaped_apart(n: &Node) -> bool {
    n.css_computed.as_deref().is_some_and(|css| css.vertical_align != bake_css::CssVerticalAlign::Baseline)
}

/// Whether the lines of a text with blocks are still right after a change of its parts.
#[cold]
pub(super) unsafe fn has_its_lines(ptr: *mut Node, dpr: f32) -> bool {
    let state = (*ptr).paragraph.as_ref().unwrap();
    // A part that left is null (`forget_in_texts`). A new one can have its address.
    state.runs.iter().all(|run| !run.node.is_null())
        && state.boxes.iter().all(|(node, _)| !node.is_null())
        && (!state.joined_edge || state.measured_apart == boxes::any_child_has_inline_box_paint(state, ptr))
        && state.apart.as_ref().and_then(|apart| apart.inputs.as_ref()).is_some_and(|inputs| inputs.are_the_same(ptr, dpr))
}

/// What the letters of a text were shaped from, beside its boxes and its own style.
pub(super) struct Letters {
    pub items: Vec<InlineItem>,
    /// Of a part that is laid out on its own. The text around it has the lines, so the part keeps this for the next time.
    shaped: Option<InlineParagraph>,
    widths: Option<Widths>,
    #[cfg(test)]
    _alive: own_line_tests::Alive,
}

impl Letters {
    pub fn of(items: Vec<InlineItem>) -> Option<Self> {
        Some(Self {
            items,
            shaped: None,
            widths: None,
            #[cfg(test)]
            _alive: Default::default(),
        })
    }

    /// The letters that `text` had, when they were shaped from the same. With `atoms` as wide as before, it is as wide, too.
    pub unsafe fn again(
        text: *mut Node, items: &[InlineItem], boxes: &[InlineBox], block: &BlockStyle, atoms: &[Atom],
    ) -> Option<(InlineParagraph, Option<[f64; 2]>)> {
        let state = (*text).paragraph.as_mut()?;
        let letters = state.apart.as_mut()?.letters.take().filter(|letters| letters.items == items)?;
        let widths = letters.widths.or_else(|| Widths::of(state));
        let shaped = letters.shaped.or_else(|| state.shaped.take()).filter(|shaped| shaped.block() == block && shaped.boxes() == boxes)?;
        let widths = widths.filter(|known| known.atoms.iter().eq(atoms.iter().map(|atom| &atom.content_widths)));
        Some((shaped, widths.map(|known| known.text)))
    }

    /// Gives `part` the letters of `state`, which the text around it is done with.
    pub unsafe fn give_back(part: *mut Node, state: &mut ParagraphState) {
        let letters = state.apart.as_mut().and_then(|apart| apart.letters.take());
        if let (Some(own), Some(mut letters)) = ((*part).paragraph.as_mut(), letters) {
            letters.widths = Widths::of(state);
            letters.shaped = state.shaped.take();
            own.apart_mut().letters = Some(letters);
        }
    }
}

/// The content widths of a text, and those of its atoms that they follow from.
struct Widths {
    text: [f64; 2],
    atoms: Vec<[f64; 2]>,
}

impl Widths {
    fn of(state: &ParagraphState) -> Option<Self> {
        let text = *state.apart.as_ref()?.content_widths.get()?;
        Some(Self { text, atoms: state.atoms.iter().map(|atom| atom.content_widths).collect() })
    }
}
