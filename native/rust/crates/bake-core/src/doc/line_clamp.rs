//! Line limits and ellipsis for text runs and nested Text.

use crate::node::Node;
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED};
use crate::style::StyleComputed;
use crate::style_keys::StyleKey;
use crate::tags::{Tag, DISPLAY_CONTENTS, DISPLAY_INLINE, DISPLAY_NONE};

/// Non-inherited block clamping state propagated from an enclosing block container down to its
/// in-flow inline descendants.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct ClampContext {
    /// Active `-webkit-line-clamp` / `numberOfLines` (`0` = unclamped).
    pub number_of_lines: u8,
    /// Active `text-overflow: ellipsis` (`1`) from an enclosing clipping block (`0` = clip).
    pub text_overflow: u8,
}

/// Only in-flow text and transparent wrappers forward the parent clamp.
#[inline]
pub(crate) fn participates(
    is_text_run: bool,
    display: u8,
    position: u8,
    text_host: bool,
    is_nested_rn_text: bool,
) -> bool {
    if is_text_run {
        return true;
    }
    if matches!(position, POSITION_ABSOLUTE | POSITION_FIXED) || display == DISPLAY_NONE {
        return false;
    }
    display == DISPLAY_CONTENTS || (display == DISPLAY_INLINE && text_host) || is_nested_rn_text
}

/// Preserve explicit overrides, including an explicit reset to zero.
#[inline]
pub(crate) fn apply_parent_clamp(
    computed: &mut StyleComputed,
    parent_clamp: ClampContext,
    participates: bool,
    has_explicit_line_clamp: bool,
    has_explicit_text_overflow: bool,
) {
    if !participates {
        return;
    }
    if parent_clamp.text_overflow == 1 && !has_explicit_text_overflow {
        computed.text_overflow = 1;
    }
    if parent_clamp.number_of_lines > 0
        && !has_explicit_line_clamp
        && computed.number_of_lines == 0
    {
        computed.number_of_lines = parent_clamp.number_of_lines;
    }
}

#[inline]
pub(crate) fn child_clamp_context(
    computed: &StyleComputed,
    parent_clamp: ClampContext,
    participates_as_inline: bool,
) -> ClampContext {
    let clipped = if participates_as_inline {
        parent_clamp.text_overflow == 1
    } else {
        computed.overflow_x != 0
    };
    ClampContext {
        number_of_lines: computed.number_of_lines,
        text_overflow: u8::from(clipped && computed.text_overflow == 1),
    }
}

/// Thin `Node` adapter checking whether `node` participates in its parent's clamping context.
///
/// # Safety
/// `node` and its parent (if any) must be live.
pub(crate) unsafe fn node_participates_in_parent_clamp(
    node: &Node,
    computed: &StyleComputed,
) -> bool {
    let nested_rn_text = !node.parent.is_null()
        && (*node.parent).kind == Tag::Text
        && node.kind == Tag::Text
        && !node
            .css_computed
            .as_deref()
            .is_some_and(|c| c.declared.contains_key("display"))
        && node.style.get(StyleKey::Display).is_none();
    participates(
        crate::doc::is_text_run(node),
        computed.display,
        computed.position,
        node.kind.is_text_host(),
        nested_rn_text,
    )
}

pub(super) fn declares_clamp(node: &Node) -> bool {
    node.style.get(StyleKey::NumberOfLines).is_some()
        || node
            .css_computed
            .as_deref()
            .is_some_and(|c| c.declared.contains_key("-webkit-line-clamp"))
}

/// Taffy measures flex items repeatedly, sometimes out of order. Share the budget only
/// after it has placed the runs, so siblings on the same row consume that row just once.
pub(super) unsafe fn share_lines(
    layout: &mut crate::layout::TaffyLayout,
    node: &Node,
    remaining: u8,
    line_height: &mut impl FnMut(&Node) -> f32,
) -> bool {
    use crate::layout::LayoutEngine;
    if node.paragraph.is_some() || node.children.is_empty() || !node.children.iter().all(|&ptr| {
        let child = &*ptr;
        child.kind.is_text_host() && !declares_clamp(child)
            && node_participates_in_parent_clamp(child, &child.computed)
    }) {
        return false;
    }
    let mut changed = false;
    let mut row_bottom = 0.0_f32;
    let mut row_lines = 0;
    let mut available = remaining;
    for &ptr in &node.children {
        let child = &*ptr;
        let frame = layout.frame(child.layout_id);
        if frame.y >= row_bottom - 0.01 {
            available = available.saturating_sub(row_lines);
            row_lines = 0;
        }
        row_bottom = row_bottom.max(frame.y + frame.h);
        if node.children.len() > 1 && available > 0 && frame.h > 0.0 {
            let [top, _, bottom, _] = layout.content_insets(child.layout_id);
            let lines = ((frame.h - top - bottom) / line_height(child)).round() as u8;
            row_lines = row_lines.max(lines);
        }
        if !child.children.is_empty() {
            changed |= share_lines(layout, child, available, line_height);
        } else if available < child.computed.number_of_lines {
            layout.mark_dirty(child.layout_id);
            (*ptr).shared_line_limit = Some(available);
            changed = true;
        }
    }
    changed
}

/// Thin `Node` adapter applying `parent_clamp` onto `computed` during restyle.
///
/// # Safety
/// `node` and its parent (if any) must be live.
pub(crate) unsafe fn apply_node_parent_clamp(
    node: &Node,
    computed: &mut StyleComputed,
    parent_clamp: ClampContext,
) {
    let participates = node_participates_in_parent_clamp(node, computed);
    if !participates {
        return;
    }
    let has_explicit_text_overflow = node.style.get(StyleKey::TextOverflow).is_some()
        || node
            .css_computed
            .as_deref()
            .is_some_and(|c| c.declared.contains_key("text-overflow"));
    apply_parent_clamp(
        computed,
        parent_clamp,
        true,
        declares_clamp(node),
        has_explicit_text_overflow,
    );
}

/// Thin `Node` adapter computing the `ClampContext` passed from `node` to its children.
///
/// # Safety
/// `node` and its parent (if any) must be live.
pub(crate) unsafe fn node_child_clamp_context(
    node: &Node,
    computed: &StyleComputed,
    parent_clamp: ClampContext,
) -> ClampContext {
    let participates = node_participates_in_parent_clamp(node, computed);
    child_clamp_context(computed, parent_clamp, participates)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sticky::POSITION_STATIC;
    use crate::style::{InheritedStyle, StyleSpecified};
    use crate::tags::{DISPLAY_BLOCK, DISPLAY_FLEX, DISPLAY_INLINE_BLOCK};

    fn style_with(display: u8) -> StyleComputed {
        let mut s = StyleComputed::resolve(
            Tag::Text,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        );
        s.display = display;
        s
    }

    #[test]
    fn clamp_follows_text_runs_and_in_flow_text_only() {
        assert!(participates(true, DISPLAY_BLOCK, POSITION_STATIC, true, false));
        assert!(participates(false, DISPLAY_INLINE, POSITION_STATIC, true, false));
        assert!(participates(false, DISPLAY_CONTENTS, POSITION_STATIC, false, false));
        assert!(participates(false, DISPLAY_FLEX, POSITION_STATIC, true, true));
        assert!(!participates(false, DISPLAY_INLINE, POSITION_STATIC, false, false));
        for display in [DISPLAY_NONE, DISPLAY_BLOCK, DISPLAY_FLEX, DISPLAY_INLINE_BLOCK] {
            assert!(!participates(false, display, POSITION_STATIC, true, false));
        }
        for position in [POSITION_ABSOLUTE, POSITION_FIXED] {
            assert!(!participates(false, DISPLAY_INLINE, position, true, true));
        }
    }

    #[test]
    fn apply_and_forward_respect_explicit_overrides_and_block_boundaries() {
        let block_ctx = ClampContext { number_of_lines: 2, text_overflow: 1 };

        // Participating inline receives clamp and forwards it through non-clipping wrapper
        let mut span = style_with(DISPLAY_INLINE);
        apply_parent_clamp(&mut span, block_ctx, true, false, false);
        assert_eq!(span.number_of_lines, 2);
        assert_eq!(span.text_overflow, 1);
        assert_eq!(child_clamp_context(&span, block_ctx, true), block_ctx);

        // Explicit `-webkit-line-clamp: none` on inline suppresses clamp for self and descendants
        let mut none_span = style_with(DISPLAY_INLINE);
        apply_parent_clamp(&mut none_span, block_ctx, true, true, false);
        assert_eq!(none_span.number_of_lines, 0);
        assert_eq!(
            child_clamp_context(&none_span, block_ctx, true),
            ClampContext { number_of_lines: 0, text_overflow: 1 }
        );

        // Nested block without its own clamp resets context to zero
        let mut nested_block = style_with(DISPLAY_BLOCK);
        apply_parent_clamp(&mut nested_block, block_ctx, false, false, false);
        assert_eq!(nested_block.number_of_lines, 0);
        assert_eq!(nested_block.text_overflow, 0);
        assert_eq!(child_clamp_context(&nested_block, block_ctx, false), ClampContext::default());

        // Non-clipping inline with author `text-overflow: ellipsis` does not fabricate clip context
        let mut author_span = style_with(DISPLAY_INLINE);
        author_span.text_overflow = 1;
        assert_eq!(
            child_clamp_context(&author_span, ClampContext::default(), true),
            ClampContext::default()
        );
    }
}
