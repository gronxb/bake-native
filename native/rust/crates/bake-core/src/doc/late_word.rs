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
        let word = TextAlignWord::of_number(number);
        // What restyles anyway needs no look at all below it. `center` and `justify` always had a number of their own. A
        // container query restyles from its container on, in the layout. Below an older number a paragraph can ask its
        // stylesheet, which follows this word even where the paragraph has a number itself.
        (*node).dirty & DIRTY_STYLE == 0
            && !word.1.is_old()
            && matches!((word.0, (*node).computed.inherited.text_align), (0 | 2, 0 | 2))
            && !self.css.has_container_queries()
            && !moves_a_text(node, word)
    }
}

unsafe fn moves_a_text(node: *const Node, word: (u8, TextAlignWord)) -> bool {
    let n = &*node;
    let stays = n.computed.inherited.stands_as(word);
    // A plain box may have another side: only what is in it stands there. A part of a paragraph stands where the paragraph
    // puts it.
    if !stays && n.kind != Tag::View && !is_part_of_a_paragraph(n) {
        return true;
    }
    // The stylesheet is asked last, for a child that would move. `match-parent` takes the side of `node`, which is new only
    // where `node` has another one.
    n.children.iter().any(|&child| {
        (moves_a_text(child, word) && takes_the_word(&*child, stays)) || (!stays && matches_its_parent(&*child))
    })
}

/// Whether a paragraph that the core places holds this text, also inside another part.
pub(super) unsafe fn is_part_of_a_paragraph(n: &Node) -> bool {
    let mut parent = n.parent;
    while let Some(node) = parent.as_ref().filter(|node| node.kind.is_text_host()) {
        if let Some(paragraph) = &node.paragraph {
            return !paragraph.plain;
        }
        parent = node.parent;
    }
    false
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
