//! Pure `-webkit-line-clamp` and `text-overflow: ellipsis` propagation across in-flow inline
//! descendants (`<span>`, `<strong>`, `<em>`, `<a>`, `#text`, nested RN `<Text>`, etc.).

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

/// Whether a node participates in its parent block's inline formatting context for line-clamp
/// and `text-overflow: ellipsis` propagation.
///
/// Out-of-flow elements, blocks, flex/grid containers, and atomic inlines (`inline-block`,
/// `inline-flex`, inline replaced elements like `<img>`/`<svg>`) establish independent boxes and
/// do not inherit the enclosing block's line clamp.
#[inline]
pub(crate) fn is_clamp_participating_inline(
    is_text_run: bool,
    display: u8,
    position: u8,
    is_inline_replaced: bool,
    is_nested_rn_text: bool,
) -> bool {
    if is_text_run {
        return true;
    }
    if matches!(position, POSITION_ABSOLUTE | POSITION_FIXED) || display == DISPLAY_NONE {
        return false;
    }
    if display == DISPLAY_CONTENTS {
        return true;
    }
    if display == DISPLAY_INLINE && !is_inline_replaced {
        return true;
    }
    is_nested_rn_text
}

/// Applies `parent_clamp` onto `computed` when the node participates in the enclosing block's
/// inline formatting context and did not explicitly override `-webkit-line-clamp` / `text-overflow`.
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

/// Computes the `ClampContext` that `node` passes down to its own children.
///
/// - In-flow non-atomic inline elements forward their post-propagation `number_of_lines` and
///   any active enclosing clipping `text_overflow: ellipsis` down to deeper inline descendants
///   (e.g. `<span><strong>text</strong></span>`).
/// - Block/flex/grid/atomic/out-of-flow containers start a fresh context from their own
///   `number_of_lines` and clipping `overflow_x != 0 && text_overflow == 1`.
#[inline]
pub(crate) fn child_clamp_context(
    computed: &StyleComputed,
    parent_clamp: ClampContext,
    participates_as_inline: bool,
) -> ClampContext {
    if participates_as_inline {
        ClampContext {
            number_of_lines: computed.number_of_lines,
            text_overflow: if parent_clamp.text_overflow == 1 && computed.text_overflow == 1 {
                1
            } else {
                0
            },
        }
    } else {
        ClampContext {
            number_of_lines: computed.number_of_lines,
            text_overflow: if computed.overflow_x != 0 && computed.text_overflow == 1 {
                1
            } else {
                0
            },
        }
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
    let text_run = crate::doc::is_text_run(node);
    let replaced = computed.display == DISPLAY_INLINE
        && matches!(
            node.kind,
            Tag::Img | Tag::Image | Tag::Svg | Tag::Video | Tag::Canvas
        );
    let nested_rn_text = !node.parent.is_null()
        && (*node.parent).kind == Tag::Text
        && node.kind == Tag::Text
        && !node
            .css_computed
            .as_deref()
            .is_some_and(|c| c.declared.contains_key("display"))
        && node.style.get(StyleKey::Display).is_none();
    is_clamp_participating_inline(
        text_run,
        computed.display,
        computed.position,
        replaced,
        nested_rn_text,
    )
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
    let has_explicit_line_clamp = node.style.get(StyleKey::NumberOfLines).is_some()
        || node
            .css_computed
            .as_deref()
            .is_some_and(|c| c.declared.contains_key("-webkit-line-clamp"));
    let has_explicit_text_overflow = node.style.get(StyleKey::TextOverflow).is_some()
        || node
            .css_computed
            .as_deref()
            .is_some_and(|c| c.declared.contains_key("text-overflow"));
    apply_parent_clamp(
        computed,
        parent_clamp,
        true,
        has_explicit_line_clamp,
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
            Tag::Span,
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
    fn participation_rules_distinguish_inline_vs_block_atomic_and_oof() {
        assert!(is_clamp_participating_inline(true, DISPLAY_BLOCK, POSITION_STATIC, false, false));
        assert!(is_clamp_participating_inline(false, DISPLAY_INLINE, POSITION_STATIC, false, false));
        assert!(is_clamp_participating_inline(false, DISPLAY_CONTENTS, POSITION_STATIC, false, false));
        assert!(is_clamp_participating_inline(false, DISPLAY_FLEX, POSITION_STATIC, false, true));

        assert!(!is_clamp_participating_inline(false, DISPLAY_BLOCK, POSITION_STATIC, false, false));
        assert!(!is_clamp_participating_inline(false, DISPLAY_FLEX, POSITION_STATIC, false, false));
        assert!(!is_clamp_participating_inline(false, DISPLAY_INLINE_BLOCK, POSITION_STATIC, false, false));
        assert!(!is_clamp_participating_inline(false, DISPLAY_INLINE, POSITION_STATIC, true, false));
        assert!(!is_clamp_participating_inline(false, DISPLAY_INLINE, POSITION_ABSOLUTE, false, false));
        assert!(!is_clamp_participating_inline(false, DISPLAY_INLINE, POSITION_FIXED, false, false));
        assert!(!is_clamp_participating_inline(false, DISPLAY_NONE, POSITION_STATIC, false, false));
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
