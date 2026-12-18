//! CSS 2.2 Appendix E stacking-context lifting and back-to-front painting order.
//!
//! Positioned descendants (`position: relative | absolute | fixed`) and open top-layer popovers
//! lift past transparent non-stacking-context wrappers to their enclosing stacking context (or
//! positioned container for `z-index: auto / 0`), so both painting (`paint_children`), hit-testing,
//! and native host view hierarchies (UIKit / Android) paint and route hits in CSS tree order.

use bake_css::ElementState;

use crate::node::Node;
use crate::overlay::OverlayStack;
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC, POSITION_STICKY};
use crate::style_keys::{StyleKey, UNIT_AUTO};
use crate::tags::{
    Tag, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE_FLEX, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER,
    VIEW_KIND_LIST, VIEW_KIND_MODAL, VIEW_KIND_SCROLL, VIEW_KIND_TABBAR,
};

/// CSS stack level zero paints positioned boxes and stacking contexts after normal flow.
pub(crate) fn paints_above_flow(node: &Node) -> bool {
    let style = &node.computed;
    style.position != POSITION_STATIC
        || style.opacity < 1.0
        || style.establishes_fixed_cb()
        || node.css_computed.as_ref().is_some_and(|css| {
            css.c1.isolation == bake_css::CssIsolation::Isolate
        })
}

/// Whether `node` can lift out of transparent wrappers into an enclosing stacking context.
pub(crate) fn can_lift(node: &Node) -> bool {
    if node.element_state.contains(ElementState::POPOVER_OPEN) {
        return true;
    }
    if matches!(
        node.kind,
        Tag::NativeHeader | Tag::NativeTabBar | Tag::Dialog | Tag::Modal
    ) {
        return false;
    }
    matches!(
        node.computed.position,
        POSITION_FIXED | POSITION_ABSOLUTE | POSITION_RELATIVE
    )
}

unsafe fn is_stacking_barrier(node: *const Node, overlays: &OverlayStack, fixed: bool) -> bool {
    let n = &*node;
    let style = &n.computed;
    style.establishes_fixed_cb()
        || n.direct_transform.is_some()
        || style.opacity < 1.0
        || style.z_index != 0
        || n.style.get(StyleKey::ZIndex).is_some_and(|e| e.unit != UNIT_AUTO)
        || style.clip_path_empty
        || style.inherited.pointer_events == 3
        || matches!(style.position, POSITION_FIXED | POSITION_STICKY)
        || n.css_computed.as_ref().is_some_and(|css| {
            css.z_index.is_some()
                || css.c1.isolation == bake_css::CssIsolation::Isolate
                || !css.fx.filter.is_empty()
                || !css.fx.backdrop_filter.is_empty()
        })
        || (!fixed
            && (style.overflow_x != 0
                || style.overflow_y != 0
                || n.effective_view_kind() == VIEW_KIND_SCROLL))
        || (!n.parent.is_null() && (*n.parent).effective_view_kind() == VIEW_KIND_LIST)
        || matches!(
            n.effective_view_kind(),
            VIEW_KIND_LIST
                | VIEW_KIND_CUSTOM
                | VIEW_KIND_HEADER
                | VIEW_KIND_TABBAR
                | VIEW_KIND_MODAL
        )
        || matches!(
            n.kind,
            Tag::Dialog | Tag::Modal | Tag::NativeHeader | Tag::NativeTabBar
        )
        || overlays.is_open(node)
}

/// For `z-index: auto / 0` positioned descendants, stop at any ancestor that already paints in
/// Step 8 (its entire subtree is contiguous in tree order right after it) or owns native
/// accessibility/control grouping (`<button>`, `<Pressable>`, `<a>`, `<label>`).
fn is_zero_level_stop(anc: &Node) -> bool {
    paints_above_flow(anc)
        || matches!(anc.kind, Tag::Button | Tag::Pressable | Tag::A | Tag::Label)
}

/// Returns the enclosing paint/host ancestor (`target != node.parent`) that `node` lifts into,
/// or `None` when `node` stays attached to its immediate DOM parent.
pub(crate) unsafe fn lift_target(node: *const Node, overlays: &OverlayStack) -> Option<*mut Node> {
    let n = &*node;
    if !can_lift(n) || n.parent.is_null() {
        return None;
    }
    let dom_parent = n.parent;
    // A popover belongs to the top layer, even in a clipping or transformed stacking context.
    // A native modal owns a separate window and its contents.
    if overlays.is_open(node) && !overlays.is_modal(node) {
        let mut p = dom_parent;
        while !p.is_null() && !(*p).is_root {
            if (*p).removed || (*p).computed.is_hidden() || overlays.is_modal(p) {
                return None;
            }
            p = (*p).parent;
        }
        return (!p.is_null() && p != dom_parent).then_some(p);
    }

    let fixed = n.computed.position == POSITION_FIXED;
    let zero_level = !fixed && n.computed.z_index == 0;
    let mut p = dom_parent;
    while !p.is_null() {
        if (*p).is_root {
            return (p != dom_parent).then_some(p);
        }
        if (*p).removed || (*p).computed.is_hidden() || (fixed && overlays.is_modal(p)) {
            return None;
        }
        if is_stacking_barrier(p, overlays, fixed) || (zero_level && is_zero_level_stop(&*p)) {
            return (p != dom_parent).then_some(p);
        }
        p = (*p).parent;
    }
    None
}

/// Sum of layout frame origins for DOM ancestors strictly between `child` and `host_ancestor`.
/// Every skipped ancestor on a non-top-layer lift path has no transform, scroll, or sticky offset.
pub unsafe fn lifted_parent_offset(child: *const Node, host_ancestor: *const Node) -> (f32, f32) {
    let mut ox = 0.0f32;
    let mut oy = 0.0f32;
    let mut cur = (*child).parent;
    while !cur.is_null() && cur as *const Node != host_ancestor {
        let f = (*cur).applied.frame.unwrap_or_default();
        ox += f.x;
        oy += f.y;
        cur = (*cur).parent;
    }
    (ox, oy)
}

/// Host subview attachment order for `parent`: direct non-lifted children plus descendants whose
/// `applied.lifted` targets `parent`, in pre-order tree order (respecting flex/grid `order`).
/// Keeping subviews in tree order lets UIKit (`zPosition`) and Android (`translationZ`) sort by
/// paint level while breaking ties by subview index across dynamic style mutations.
pub(crate) unsafe fn host_children(parent: *const Node, overlays: &OverlayStack) -> Vec<*mut Node> {
    unsafe fn collect(
        cur: *const Node,
        target: *const Node,
        overlays: &OverlayStack,
        out: &mut Vec<(*mut Node, i32)>,
        order: i32,
    ) {
        for &child in &(*cur).children {
            if (*child).applied.lifted.is_some_and(|(p, _)| p as *const Node == target) {
                out.push((child, order));
            }
            if (*child).applied.has_lift_candidate
                && (!overlays.entries.is_empty() || !is_stacking_barrier(child, overlays, true))
            {
                collect(child, target, overlays, out, order);
            }
        }
    }

    let ordered = matches!(
        (*parent).computed.display,
        DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID
    );
    let mut items: Vec<(*mut Node, i32)> = Vec::with_capacity((*parent).children.len());
    for &child in &(*parent).children {
        let order = if ordered { (*child).computed.order } else { 0 };
        if (*child).applied.lifted.is_none() {
            items.push((child, order));
        }
        if (*child).applied.has_lift_candidate
            && (!overlays.entries.is_empty() || !is_stacking_barrier(child, overlays, true))
        {
            collect(child, parent, overlays, &mut items, order);
        }
    }
    if ordered && items.iter().any(|&(_, ord)| ord != 0) {
        items.sort_by_key(|&(_, ord)| ord);
    }
    items.into_iter().map(|(n, _)| n).collect()
}

/// Painting and hit testing use the same back-to-front order (CSS 2.2 Appendix E).
/// Plain wrappers do not trap a positioned element; viewport-fixed content and the top layer
/// also escape overflow clips.
pub unsafe fn paint_children(parent: *const Node, overlays: &OverlayStack) -> Vec<*mut Node> {
    unsafe fn collect(
        cur: *const Node,
        target: *const Node,
        overlays: &OverlayStack,
        out: &mut Vec<(*mut Node, i32)>,
        order: i32,
    ) {
        for &child in &(*cur).children {
            if lift_target(child, overlays).is_some_and(|t| t as *const Node == target) {
                out.push((child, order));
            }
            if (*child).applied.has_lift_candidate
                && (!overlays.entries.is_empty() || !is_stacking_barrier(child, overlays, true))
            {
                collect(child, target, overlays, out, order);
            }
        }
    }

    let ordered = matches!(
        (*parent).computed.display,
        DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID
    );
    let mut items: Vec<(*mut Node, i32)> = Vec::with_capacity((*parent).children.len());
    for &child in &(*parent).children {
        let order = if ordered { (*child).computed.order } else { 0 };
        if lift_target(child, overlays).is_none() {
            items.push((child, order));
        }
        if (*child).applied.has_lift_candidate
            && (!overlays.entries.is_empty() || !is_stacking_barrier(child, overlays, true))
        {
            collect(child, parent, overlays, &mut items, order);
        }
    }
    // At stack level zero, positioned boxes and stacking contexts paint after
    // in-flow content. Flex and grid use order-modified document order for ties.
    items.sort_by_key(|&(c, order)| {
        let style = &(*c).computed;
        let is_direct = (*c).parent as *const Node == parent;
        let positioned = paints_above_flow(&*c)
            || (ordered
                && is_direct
                && (*c)
                    .css_computed
                    .as_ref()
                    .is_some_and(|css| css.z_index.is_some()));
        (style.z_index, style.z_index == 0 && positioned, order)
    });
    items.into_iter().map(|(n, _)| n).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::Frame;

    fn make_node(tag: Tag, is_root: bool) -> Node {
        Node::new(
            std::ptr::null_mut(),
            std::sync::Arc::new(std::sync::Mutex::new(Vec::new())),
            tag,
            is_root,
            taffy::NodeId::from(0u64),
            1,
            true,
        )
    }

    #[test]
    fn lifted_parent_offset_sums_intermediate_frames_only() {
        let mut sc = make_node(Tag::Div, false);
        sc.applied.frame = Some(Frame { x: 100.0, y: 200.0, w: 300.0, h: 300.0 });
        let mut w1 = make_node(Tag::Div, false);
        w1.parent = &mut sc;
        w1.applied.frame = Some(Frame { x: 10.0, y: 20.0, w: 200.0, h: 200.0 });
        let mut w2 = make_node(Tag::Div, false);
        w2.parent = &mut w1;
        w2.applied.frame = Some(Frame { x: 5.0, y: 7.0, w: 100.0, h: 100.0 });
        let mut inner = make_node(Tag::Div, false);
        inner.parent = &mut w2;
        inner.applied.frame = Some(Frame { x: 3.0, y: 4.0, w: 50.0, h: 50.0 });

        let (ox, oy) = unsafe { lifted_parent_offset(&inner, &sc) };
        assert_eq!((ox, oy), (15.0, 27.0));
    }

    #[test]
    fn can_lift_excludes_chrome_and_dialog_tags_unless_popover_open() {
        for tag in [Tag::NativeHeader, Tag::NativeTabBar, Tag::Dialog, Tag::Modal] {
            let mut n = make_node(tag, false);
            n.computed.position = POSITION_RELATIVE;
            assert!(!can_lift(&n), "{tag:?} must not lift");
        }
        let mut pop = make_node(Tag::Dialog, false);
        pop.element_state = ElementState::POPOVER_OPEN;
        assert!(can_lift(&pop));
    }
}
