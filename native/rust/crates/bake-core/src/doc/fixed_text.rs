//! A new text in a box of fixed width and height keeps the last layout, unless it runs out of the box by another amount
//! than the text before it: what runs out is in the scroll range, the sticky limit and the height of what is around it.
use super::text_measure::measurer;
use super::*;
use crate::tags::VIEW_KIND_VIEW;
use std::cell::RefCell;

/// The most lines that `text` can get in any font: each has a character, and one more can follow a line break. `None`
/// for a tab, which the engine writes as spaces. `limit`: 0 for none.
fn most_lines(text: &str, limit: u8) -> Option<usize> {
    if text.contains('\t') {
        return None;
    }
    // `text-transform` can make more characters of one outside ASCII, but not more than twice its bytes.
    let lines = if text.is_ascii() { text.len() } else { 2 * text.len() } + 1;
    Some(if limit > 0 { lines.min(limit.into()) } else { lines })
}

impl DocCore {
    /// Whether nobody can scroll further or less far when `node` has the text and the font that it has now, however
    /// many lines that makes. `line`: the height of a line when it is `normal`, if it is known.
    pub(super) unsafe fn text_ends_inside(&self, node: *const Node, line: Option<f32>) -> bool {
        let n = &*node;
        let font = &n.computed.inherited;
        if !sized_by_text(node) || n.paragraph.is_some() || !n.children.is_empty() {
            return false;
        }
        // Nothing runs out of a text that clips itself.
        if self.layout.scrolls(n.layout_id) {
            return true;
        }
        // Only a text that wraps is measured as wide as its box at most.
        if font.white_space == 1 {
            return false;
        }
        let line = if font.line_height > 0.0 { Some(font.line_height) } else { line };
        let limit = n.shared_line_limit.unwrap_or(n.computed.number_of_lines);
        let lines = most_lines(n.text.as_deref().unwrap_or(""), limit);
        let height = line.zip(lines).map(|(line, lines)| line * lines as f32);
        self.layout.ends_inside(n.layout_id, height, |page| self.sticks_in(page))
    }

    /// Whether a box in the page can be sticky: its limit is the end of what the page holds, with all that runs out.
    /// Deeper boxes have the limit of their parent.
    unsafe fn sticks_in(&self, page: LayoutNodeId) -> bool {
        let root = &*self.root;
        page != root.layout_id
            || root.children.iter().any(|&child| {
                let style = &(*child).computed;
                style.position == POSITION_STICKY || style.display == DISPLAY_CONTENTS
            })
    }

    /// Whether the size of `node` does not depend on its text. Not for a text in a line: that one has no size of its
    /// own, and its paragraph draws it.
    pub(super) unsafe fn has_fixed_box(&self, node: *const Node) -> bool {
        let n = &*node;
        matches!(n.computed.width, Dim::Point(_) | Dim::Percent(_))
            && matches!(n.computed.height, Dim::Point(_))
            && n.applied.place.is_some()
            && n.dirty & DIRTY_LAYOUT == 0
    }
}

/// Whether layout measures the text of `node`. The size of a control comes from what it is.
unsafe fn sized_by_text(node: *const Node) -> bool {
    let n = &*node;
    n.control.is_none()
        && match n.effective_view_kind() {
            VIEW_KIND_TEXT => true,
            VIEW_KIND_VIEW | VIEW_KIND_SCROLL => n.children.is_empty(),
            _ => false,
        }
}

/// Whether `node` or a box around it has `display: none`. Such a box has no size, and showing it lays it out.
unsafe fn is_not_shown(mut node: *const Node) -> bool {
    while !node.is_null() {
        if (*node).computed.display == DISPLAY_NONE {
            return true;
        }
        node = (*node).parent;
    }
    false
}

impl<H: NativeHostConfig> Doc<H> {
    /// Whether no layout has to run for the text that `node` has now, instead of one that was ASCII or not
    /// (`was_ascii`). Most texts end where nobody can scroll to them, which the last layout tells. The others are
    /// measured once, for the cache that a layout asks too.
    pub(super) unsafe fn text_keeps_layout(&mut self, node: *mut Node, was_ascii: bool) -> bool {
        if !self.has_fixed_box(node) {
            return false;
        }
        let id = (*node).layout_id;
        if self.layout_dirty() {
            // The layout that runs anyway measures the new text.
            self.layout.mark_dirty(id);
            return true;
        }
        if !sized_by_text(node) || (self.layout.has_no_size(id) && is_not_shown(node)) {
            return true;
        }
        if (*node).paragraph.is_some() || !(*node).children.is_empty() {
            return false;
        }
        let text = (*node).text.as_deref().unwrap_or("");
        let (mut line, mut known) = (None, true);
        if (*node).computed.inherited.line_height <= 0.0 {
            // The last layout measured a text of the same kind, so its height has at least one line of this font.
            let height = self.layout.leaf_content_height(id);
            known = was_ascii == text.is_ascii() && (height > 0.0 || text.is_empty());
            line = (known && text.is_ascii()).then_some(height);
        }
        if self.text_ends_inside(node, line) {
            // A later layout has to measure the text: then something else can end elsewhere.
            self.layout.mark_dirty(id);
            return true;
        }
        if !known {
            return false;
        }
        let width = MeasureWidth::Definite(self.layout.leaf_width(id));
        let (styled, fonts) = (self.styled_measure, self.styled_font_metrics);
        let content = measurer(&mut self.measurement(), styled, fonts, &RefCell::default())(node, width);
        self.layout.runs_out_alike(id, content)
    }
}

#[cfg(test)]
mod tests {
    use super::most_lines;

    #[test]
    fn a_text_has_no_more_lines_than_characters_and_one() {
        assert_eq!(most_lines("", 0), Some(1));
        assert_eq!(most_lines("$1.50", 0), Some(6));
        assert_eq!(most_lines("a\n\n", 0), Some(4));
        assert_eq!(most_lines("$1.50", 2), Some(2));
        assert_eq!(most_lines("a\tb", 0), None);
        // It is written "\u{399}\u{308}\u{301}" in capitals.
        assert_eq!("\u{390}".to_uppercase().chars().count(), 3);
        assert_eq!(most_lines("\u{390}", 0), Some(5));
    }
}
