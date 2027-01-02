//! What the lines of a text with blocks were made from. A new class marks a part as changed although only a color is new,
//! and then the lines stay as they are.
use super::*;

/// The text and its parts, each one before what is in it.
pub(super) struct Inputs {
    parts: Vec<Part>,
    /// Other fonts make other lines.
    fonts: u32,
}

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
    pub unsafe fn of(text: *mut Node, dpr: f32, fonts: u32) -> Option<Box<Self>> {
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
        read(text, dpr, &mut parts).then(|| Box::new(Self { parts, fonts }))
    }

    /// Whether the text would get the same lines again.
    pub unsafe fn are_the_same(&self, text: *mut Node, dpr: f32, fonts: u32) -> bool {
        unsafe fn compare(node: *mut Node, dpr: f32, parts: &mut std::slice::Iter<Part>) -> bool {
            let n = &*node;
            parts.next().is_some_and(|part| part.node == node && part.parent == n.parent && part.is_same(n, dpr))
                && n.children.iter().filter(|&&child| (*child).computed.display != DISPLAY_NONE).all(|&child| compare(child, dpr, parts))
        }
        let mut parts = self.parts.iter();
        self.fonts == fonts && compare(text, dpr, &mut parts) && parts.next().is_none()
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
pub(super) unsafe fn has_its_lines(ptr: *mut Node, metrics: &Measurement<impl NativeHostConfig>) -> bool {
    let state = (*ptr).paragraph.as_ref().unwrap();
    // A part that left is null (`forget_in_texts`). A new one can have its address.
    state.runs.iter().all(|run| !run.node.is_null())
        && state.boxes.iter().all(|(node, _)| !node.is_null())
        && (!state.joined_edge || state.measured_apart == boxes::any_child_has_inline_box_paint(state, ptr))
        && state.inputs.as_ref().is_some_and(|inputs| inputs.are_the_same(ptr, metrics.dpr, metrics.fonts.borrow().generation))
}
