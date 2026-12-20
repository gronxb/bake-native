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
    if node.is_chrome() || node.kind == Tag::Modal {
        return false;
    }
    matches!(
        node.computed.position,
        POSITION_FIXED | POSITION_ABSOLUTE | POSITION_RELATIVE
    )
}

/// CSS 2.2 Appendix E hit-test layer relative to a container's own box.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HitTestLayer {
    /// Positive or zero stack level (`z-index >= 0` / normal flow): tested before `node` itself.
    NonNegative,
    /// Negative stack level (`z-index < 0`): inside a stacking context tested after `z >= 0`
    /// children and before `node` itself (CSS 2.2 Appendix E Steps 1–2); inside a non-stacking
    /// container that trapped an unlifted negative-z child, tested only if `node` itself did not match.
    Negative,
}

/// Classifies a child's `z_index` into its CSS 2.2 Appendix E hit-test layer.
#[inline]
pub(crate) fn classify_hit_layer(z_index: i32) -> HitTestLayer {
    if z_index < 0 {
        HitTestLayer::Negative
    } else {
        HitTestLayer::NonNegative
    }
}

/// Returns true when `node` establishes a CSS stacking context (including the document root).
///
/// Per CSS 2.2 Appendix E, a stacking context paints its own background/borders (Step 1) behind
/// its `z-index < 0` children (Step 2), whereas a non-stacking container (such as a plain
/// `overflow: hidden` wrapper that prevented lifting) paints in front of negative-z descendants.
pub(crate) unsafe fn establishes_stacking_context(node: *const Node, overlays: &OverlayStack) -> bool {
    let n = &*node;
    let style = &n.computed;
    n.is_root
        || style.establishes_fixed_cb()
        || n.direct_transform.is_some()
        || style.opacity < 1.0
        || style.z_index != 0
        || n.style.get(StyleKey::ZIndex).is_some_and(|e| e.unit != UNIT_AUTO)
        || matches!(style.position, POSITION_FIXED | POSITION_STICKY)
        || n.css_computed.as_ref().is_some_and(|css| {
            css.z_index.is_some()
                || css.c1.isolation == bake_css::CssIsolation::Isolate
                || !css.fx.filter.is_empty()
                || !css.fx.backdrop_filter.is_empty()
        })
        || n.kind == Tag::Modal
        || overlays.is_open(node)
}

unsafe fn is_stacking_barrier(node: *const Node, overlays: &OverlayStack, fixed: bool) -> bool {
    let n = &*node;
    let style = &n.computed;
    establishes_stacking_context(node, overlays)
        || style.clip_path_empty
        || style.inherited.pointer_events == 3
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
        || n.is_chrome()
}

/// For `z-index: auto / 0` positioned descendants, stop at any ancestor that already paints in
/// Step 8 (its entire subtree is contiguous in tree order right after it) or owns native
/// accessibility/control grouping (`<button>`, `<Pressable>`, `<a>`, `<label>`).
fn is_zero_level_stop(anc: &Node) -> bool {
    paints_above_flow(anc)
        || matches!(anc.a11y.role_override, Some(crate::a11y::AxRole::Button | crate::a11y::AxRole::Link))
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
            Default::default(),
            tag,
            is_root,
            taffy::NodeId::from(0u64),
            1,
            true,
        )
    }

    #[test]
    fn lifted_parent_offset_sums_intermediate_frames_only() {
        let mut sc = make_node(Tag::View, false);
        sc.applied.frame = Some(Frame { x: 100.0, y: 200.0, w: 300.0, h: 300.0 });
        let mut w1 = make_node(Tag::View, false);
        w1.parent = &mut sc;
        w1.applied.frame = Some(Frame { x: 10.0, y: 20.0, w: 200.0, h: 200.0 });
        let mut w2 = make_node(Tag::View, false);
        w2.parent = &mut w1;
        w2.applied.frame = Some(Frame { x: 5.0, y: 7.0, w: 100.0, h: 100.0 });
        let mut inner = make_node(Tag::View, false);
        inner.parent = &mut w2;
        inner.applied.frame = Some(Frame { x: 3.0, y: 4.0, w: 50.0, h: 50.0 });

        let (ox, oy) = unsafe { lifted_parent_offset(&inner, &sc) };
        assert_eq!((ox, oy), (15.0, 27.0));
    }

    #[test]
    fn can_lift_excludes_chrome_and_dialog_tags_unless_popover_open() {
        use crate::custom_view::*;
        for (tag, id) in [(Tag::Custom, CUSTOM_TYPE_HEADER), (Tag::Custom, CUSTOM_TYPE_TABBAR), (Tag::Modal, 0)] {
            let mut n = make_node(tag, false);
            n.custom = Some(CustomViewData { type_id: id, ..Default::default() });
            n.computed.position = POSITION_RELATIVE;
            assert!(!can_lift(&n), "{tag:?} must not lift");
        }
        let mut pop = make_node(Tag::Modal, false);
        pop.element_state = ElementState::POPOVER_OPEN;
        assert!(can_lift(&pop));
    }

    fn make_range_node() -> Node {
        let mut range = make_node(Tag::Slider, false);
        range.control = Some(crate::controls::ControlState {
            kind: crate::controls::ControlKind::Slider,
            value: "20".to_owned(),
            numeric_value: 20.0,
            min: 0.0,
            max: 100.0,
            step: 1.0,
            ..Default::default()
        });
        range.computed.position = POSITION_ABSOLUTE;
        range.computed.z_index = -1;
        range
    }

    fn make_isolated_stacking_context(tag: Tag) -> Node {
        let mut node = make_node(tag, false);
        node.computed.position = POSITION_RELATIVE;
        let mut css = bake_css::ComputedStyle::default();
        css.c1.write().isolation = bake_css::CssIsolation::Isolate;
        node.css_computed = Some(std::sync::Arc::new(css));
        node
    }

    #[test]
    fn classify_hit_layer_separates_negative_and_non_negative_z() {
        assert_eq!(classify_hit_layer(-10), HitTestLayer::Negative);
        assert_eq!(classify_hit_layer(-1), HitTestLayer::Negative);
        assert_eq!(classify_hit_layer(0), HitTestLayer::NonNegative);
        assert_eq!(classify_hit_layer(1), HitTestLayer::NonNegative);
    }

    #[test]
    fn sibling_front_div_blocks_negative_z_range_behind_it() {
        let mut root = make_node(Tag::View, true);
        root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 300.0, h: 200.0 });

        let mut container = make_node(Tag::View, false);
        container.parent = &mut root as *mut Node;
        container.applied.frame = Some(Frame { x: 10.0, y: 10.0, w: 200.0, h: 48.0 });
        container.computed.position = POSITION_RELATIVE;

        let mut front = make_node(Tag::View, false);
        front.parent = &mut container as *mut Node;
        front.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 200.0, h: 48.0 });

        let mut range = make_range_node();
        range.parent = &mut container as *mut Node;
        range.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 200.0, h: 48.0 });

        // Place range AFTER front in DOM order so only z-index keeps it behind.
        container.children.push(&mut front as *mut Node);
        container.children.push(&mut range as *mut Node);
        root.children.push(&mut container as *mut Node);

        let overlays = OverlayStack::default();
        let hit = unsafe { crate::events::hit_test(&mut root as *mut Node, &overlays, 110.0, 34.0) };
        assert_eq!(hit, &mut front as *mut Node, "front sibling must absorb the hit");
    }

    #[test]
    fn stacking_context_parent_allows_hitting_its_uncovered_negative_z_range_child() {
        let mut root = make_node(Tag::View, true);
        root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 300.0, h: 200.0 });

        let mut parent = make_isolated_stacking_context(Tag::View);
        parent.parent = &mut root as *mut Node;
        parent.applied.frame = Some(Frame { x: 10.0, y: 10.0, w: 200.0, h: 48.0 });

        let mut range = make_range_node();
        range.parent = &mut parent as *mut Node;
        range.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 200.0, h: 48.0 });

        parent.children.push(&mut range as *mut Node);
        root.children.push(&mut parent as *mut Node);

        let overlays = OverlayStack::default();
        let hit = unsafe { crate::events::hit_test(&mut root as *mut Node, &overlays, 110.0, 34.0) };
        assert_eq!(
            hit,
            &mut range as *mut Node,
            "per CSS 2.2 Appendix E, a stacking context paints its z-index: -1 child in front of its own background"
        );
    }

    #[test]
    fn non_stacking_clipping_wrapper_blocks_unlifted_negative_z_range_child_unless_pass_through() {
        let mut root = make_node(Tag::View, true);
        root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 300.0, h: 200.0 });

        // overflow: hidden does not establish a stacking context, yet keeps the child from lifting.
        let mut wrapper = make_node(Tag::View, false);
        wrapper.parent = &mut root as *mut Node;
        wrapper.applied.frame = Some(Frame { x: 10.0, y: 10.0, w: 200.0, h: 48.0 });
        wrapper.computed.position = POSITION_RELATIVE;
        wrapper.computed.overflow_x = 1;
        wrapper.computed.overflow_y = 1;

        let mut range = make_range_node();
        range.parent = &mut wrapper as *mut Node;
        range.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 200.0, h: 48.0 });

        wrapper.children.push(&mut range as *mut Node);
        root.children.push(&mut wrapper as *mut Node);

        let overlays = OverlayStack::default();
        let hit_opaque = unsafe { crate::events::hit_test(&mut root as *mut Node, &overlays, 110.0, 34.0) };
        assert_eq!(
            hit_opaque,
            &mut wrapper as *mut Node,
            "opaque non-stacking wrapper must block its unlifted z-index: -1 child"
        );

        // With pointer-events: none on the wrapper and pointer-events: auto on the range, hit reaches range.
        wrapper.computed.inherited.pointer_events = 1;
        range.computed.inherited.pointer_events = 0;
        let hit_pass = unsafe { crate::events::hit_test(&mut root as *mut Node, &overlays, 110.0, 34.0) };
        assert_eq!(
            hit_pass,
            &mut range as *mut Node,
            "pointer-events: none wrapper must pass hit through to z-index: -1 child"
        );
    }

    #[test]
    fn pointer_events_none_non_stacking_parent_allows_lifted_negative_z_range_child_to_be_hit() {
        let mut root = make_node(Tag::View, true);
        root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 300.0, h: 200.0 });

        let mut plain = make_node(Tag::View, false);
        plain.parent = &mut root as *mut Node;
        plain.applied.frame = Some(Frame { x: 10.0, y: 10.0, w: 200.0, h: 48.0 });
        plain.computed.position = POSITION_RELATIVE;
        plain.computed.inherited.pointer_events = 1;
        plain.applied.has_lift_candidate = true;

        let mut range_lifted = make_range_node();
        range_lifted.parent = &mut plain as *mut Node;
        range_lifted.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 200.0, h: 48.0 });
        range_lifted.computed.inherited.pointer_events = 0;

        plain.children.push(&mut range_lifted as *mut Node);
        root.children.push(&mut plain as *mut Node);

        let overlays = OverlayStack::default();
        let hit = unsafe { crate::events::hit_test(&mut root as *mut Node, &overlays, 110.0, 34.0) };
        assert_eq!(
            hit,
            &mut range_lifted as *mut Node,
            "pointer-events: none non-stacking parent must let lifted z-index: -1 child be hit"
        );
    }

    #[test]
    fn negative_z_child_inside_static_wrapper_lifts_behind_wrapper_and_siblings() {
        let mut root = make_node(Tag::View, true);
        root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 300.0, h: 200.0 });

        let mut earlier_sibling = make_node(Tag::View, false);
        earlier_sibling.parent = &mut root as *mut Node;
        earlier_sibling.applied.frame = Some(Frame { x: 10.0, y: 10.0, w: 200.0, h: 48.0 });

        let mut wrapper = make_node(Tag::View, false);
        wrapper.parent = &mut root as *mut Node;
        wrapper.applied.frame = Some(Frame { x: 10.0, y: 10.0, w: 200.0, h: 48.0 });
        wrapper.applied.has_lift_candidate = true;

        let mut range = make_range_node();
        range.parent = &mut wrapper as *mut Node;
        range.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 200.0, h: 48.0 });

        wrapper.children.push(&mut range as *mut Node);
        root.children.push(&mut earlier_sibling as *mut Node);
        root.children.push(&mut wrapper as *mut Node);

        let overlays = OverlayStack::default();
        let ordered = unsafe { paint_children(&root as *const Node, &overlays) };
        assert_eq!(
            ordered,
            vec![
                &mut range as *mut Node,
                &mut earlier_sibling as *mut Node,
                &mut wrapper as *mut Node,
            ],
            "negative z-index child inside static wrapper must lift to root and paint behind earlier siblings and wrapper"
        );
        let hit = unsafe { crate::events::hit_test(&mut root as *mut Node, &overlays, 110.0, 34.0) };
        assert_eq!(hit, &mut wrapper as *mut Node);
    }
}
