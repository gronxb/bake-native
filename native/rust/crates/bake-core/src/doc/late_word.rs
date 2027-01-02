//! A new word for `text-align` in a style object that moves nothing, as `start` for `left` where all reads from left to
//! right. No commit has to run for it.
use super::*;
use crate::style::TextAlignWord;

impl DocCore {
    /// Whether no text stands on another side with this number on `node`. The word itself counts as soon as something
    /// below reads the other way or comes new, and what does that restyles `node` too (`Node::late_style`).
    ///
    /// # Safety
    /// `node` and all below it must be live and owned by this exclusively accessed document.
    pub(super) unsafe fn moves_no_text(&self, node: *const Node, number: f64) -> bool {
        // What restyles anyway needs no look at all below it. A container query restyles from its container on, in the layout.
        (*node).dirty & DIRTY_STYLE == 0
            && (*node).computed.inherited.stays_at_an_edge(number)
            && !self.css.has_container_queries()
            && !moves_a_text(node, number)
    }
}

unsafe fn moves_a_text(node: *const Node, number: f64) -> bool {
    let n = &*node;
    let stays = n.computed.inherited.stands_as(number);
    // A plain box may have another side: only what is in it stands there.
    if !stays && n.kind != Tag::View {
        return true;
    }
    // The stylesheet is asked last, for a child that would move. `match-parent` takes the side of `node`, which is new only
    // where `node` has another one.
    n.children.iter().any(|&child| {
        (moves_a_text(child, number) && takes_the_word(&*child, stays)) || (!stays && matches_its_parent(&*child))
    })
}

fn takes_the_word(child: &Node, parent_stays: bool) -> bool {
    if child.style.get(StyleKey::TextAlign).is_some() || (parent_stays && matches_its_parent(child)) {
        return false;
    }
    match child.css_computed.as_deref() {
        Some(css) => TextAlignWord::comes_from_parent(css.declared.get("text-align").map(String::as_str)),
        None => child.kind != Tag::TextInput,
    }
}

fn matches_its_parent(child: &Node) -> bool {
    child.style.get(StyleKey::TextAlign).is_none()
        && child
            .css_computed
            .as_deref()
            .and_then(|css| css.declared.get("text-align"))
            .is_some_and(|word| word.trim().eq_ignore_ascii_case("match-parent"))
}
