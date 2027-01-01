//! CSS 2.2 Appendix E stacking-context lifting and back-to-front painting order.
//!
//! Positioned descendants (`position: relative | absolute | fixed`) and open overlays
//! lift past transparent non-stacking-context wrappers to their enclosing stacking context (or
//! positioned container for `z-index: auto / 0`), so both painting (`paint_children`), hit-testing,
//! and native host view hierarchies (UIKit / Android) paint and route hits in CSS tree order.
//!
//! A static box lifts too when its style at rest makes it a stacking context (`opacity: .9`). Known
//! limits, where Chromium paints it above and this does not:
//! - A pressed, hovered or focused look, a transition or animation and a direct setter move no view, so
//!   the order can differ while they last.
//! - It stays in a box that clips or scrolls: outside of that view nothing would clip it.
//! - It stays in a box that can fade or move itself, see `DocCore::keeps_resting_child`.


use std::cmp::Ordering;

use crate::node::{KeyboardCarries, Node};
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
        || node.transforms_without_commit()
        || node.css_computed.as_ref().is_some_and(|css| {
            css.c1.isolation == bake_css::CssIsolation::Isolate || !css.fx.filter.is_empty()
        })
}

/// Whether `node` can lift out of transparent wrappers into an enclosing stacking context.
pub(crate) fn can_lift(node: &Node) -> bool {
    if node.is_chrome() || node.kind == Tag::Modal {
        return false;
    }
    match node.computed.position {
        POSITION_FIXED | POSITION_ABSOLUTE | POSITION_RELATIVE => true,
        POSITION_STATIC => node.lifts_at_rest,
        _ => false,
    }
}

/// Whether the style of `node`, without running motion and direct values, makes a static box a stacking
/// context. A pressed, hovered or focused look is still in it.
pub(crate) fn style_lifts(node: &Node) -> bool {
    let css = node.css_computed.as_deref();
    crate::motion_policy::resolve_inline_opacity(&node.style).or(css.map(|css| css.opacity as f32)).is_some_and(|o| o < 1.0)
        || crate::css_bridge::inline_has_transform(&node.style)
        || node.style.get(StyleKey::BackdropBlur).is_some_and(|blur| blur.value > 0.0)
        || css.is_some_and(css_lifts)
}

fn css_lifts(css: &bake_css::ComputedStyle) -> bool {
    !css.transform.is_empty()
        || css.c1.isolation == bake_css::CssIsolation::Isolate
        || !css.fx.filter.is_empty()
        || !css.fx.backdrop_filter.is_empty()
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
        || n.transforms_without_commit()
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

/// `passes`: the overflow and the scrolling of `node` do not reach the box that asks.
unsafe fn is_stacking_barrier(node: *const Node, overlays: &OverlayStack, passes: bool) -> bool {
    let n = &*node;
    let style = &n.computed;
    establishes_stacking_context(node, overlays)
        || style.clip_path_empty
        || style.inherited.pointer_events == 3
        || (!passes
            && (style.overflow_x != 0
                || style.overflow_y != 0
                || n.effective_view_kind() == VIEW_KIND_SCROLL
                || matches!(n.keyboard_carries, KeyboardCarries::Contained | KeyboardCarries::Scrolled)))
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

/// Whether `node` is the containing block of an absolute box in it that no nearer box contains.
fn contains_absolute(node: &Node) -> bool {
    node.computed.position != POSITION_STATIC || node.computed.establishes_fixed_cb()
}

/// Returns the enclosing paint/host ancestor (`target != node.parent`) that `node` lifts into,
/// or `None` when `node` stays attached to its immediate DOM parent.
///
/// CSS Overflow 3 §3: a box clips and scrolls only what it contains, so a box whose containing block
/// lies outside `p` passes the overflow of `p`. A stacking context that is no containing block
/// (`opacity`, `isolation`, `z-index` on a flex item) still holds, clips and scrolls all that is in it.
///
/// A static box hangs where the last commit put it, or nearer when a box between became a barrier since.
pub(crate) unsafe fn lift_target(node: *const Node, overlays: &OverlayStack) -> Option<*mut Node> {
    let placed = ((*node).computed.position == POSITION_STATIC).then(|| host_parent(node));
    find_target(node, overlays, |p| placed == Some(p))
}

/// [`lift_target`] with `stops`, which says what else holds the box.
pub(crate) unsafe fn find_target(
    node: *const Node,
    overlays: &OverlayStack,
    stops: impl Fn(*mut Node) -> bool,
) -> Option<*mut Node> {
    let n = &*node;
    if !can_lift(n) || n.parent.is_null() || (n.computed.position == POSITION_STATIC && overlays.is_open(node)) {
        return None;
    }
    let dom_parent = n.parent;
    // A pass-through overlay belongs to the top layer, even in a clipping or transformed stacking context.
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
    // Whether what is carried up here is laid out by a positioned box further out.
    let mut absolute = n.computed.position == POSITION_ABSOLUTE;
    let mut p = dom_parent;
    while !p.is_null() {
        if (*p).is_root {
            return (p != dom_parent).then_some(p);
        }
        if (*p).removed || (*p).computed.is_hidden() || (fixed && overlays.is_modal(p)) {
            return None;
        }
        let style = &(*p).computed;
        let contains = !absolute || contains_absolute(&*p);
        // The content of a scroll view has no position of its own, but it moves all that the view scrolls.
        let scrolled = (*p).keyboard_carries == KeyboardCarries::Scrolled
            && !fixed && !(*p).parent.is_null() && contains_absolute(&*(*p).parent);
        if scrolled || is_stacking_barrier(p, overlays, fixed || !contains) || (zero_level && is_zero_level_stop(&*p)) || stops(p) {
            return (p != dom_parent).then_some(p);
        }
        if contains {
            absolute = style.position == POSITION_ABSOLUTE;
        }
        p = (*p).parent;
    }
    None
}

/// Sum of layout frame origins for DOM ancestors strictly between `child` and `host_ancestor`.
/// Outside the top layer a skipped ancestor has no transform and no sticky offset. It can be scrolled,
/// but then it does not contain `child` and does not move it, so its scroll offset is left out here.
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

/// Whether a descendant has to move when `node` becomes a stacking context or stops being one: a positioned
/// one, or a static one that was lifted out of `node`.
pub(crate) unsafe fn holds_movers(node: *const Node) -> bool {
    unsafe fn lifted_out(mut at: *const Node, host: *const Node, node: *const Node) -> bool {
        while at != host {
            if at == node {
                return true;
            }
            at = (*at).parent;
        }
        false
    }
    unsafe fn any(cur: *const Node, node: *const Node) -> bool {
        (*cur).applied.has_lift_candidate
            && (*cur).children.iter().any(|&child| {
                let moves = can_lift(&*child)
                    && ((*child).computed.position != POSITION_STATIC
                        || (*child).applied.lifted.is_some_and(|(host, _)| lifted_out((*child).parent, host, node)));
                moves || any(child, node)
            })
    }
    any(node, node)
}

/// The node whose host view holds the view of `node`, as the last commit placed it.
pub unsafe fn host_parent(node: *const Node) -> *mut Node {
    (*node).applied.lifted.map_or((*node).parent, |(p, _)| p)
}

/// Whether the content of `scroller` holds `node`, so that scrolling it moves `node`.
pub(crate) unsafe fn scrolls_with(node: *const Node, scroller: *const Node) -> bool {
    let mut at = host_parent(node);
    while !at.is_null() && at as *const Node != scroller {
        at = host_parent(at);
    }
    !at.is_null()
}

/// The scroll offsets that move the DOM parent's content but not `node`: those of the boxes it was
/// lifted out of. A sum of `frame - parent scroll` along the DOM parents adds this for each node.
pub unsafe fn passed_scroll(node: *const Node) -> (f32, f32) {
    let (mut x, mut y) = (0., 0.);
    let Some((host, _)) = (*node).applied.lifted else { return (x, y) };
    let mut at = (*node).parent;
    while !at.is_null() && at != host {
        let scroll = (*at).shown_scroll();
        x += scroll.0;
        y += scroll.1;
        // What a skipped box was lifted out of itself does not move it either. This never jumps over
        // `host`: a skipped box stops, from there up, wherever `node` stops.
        at = host_parent(at);
    }
    (x, y)
}

/// Painting and hit testing use the same back-to-front order (CSS 2.2 Appendix E).
/// Plain wrappers do not trap a positioned element; the top layer and what a clipping box does not
/// contain also escape overflow clips.
pub unsafe fn paint_children(parent: *const Node, overlays: &OverlayStack) -> Vec<*mut Node> {
    let mut items = Vec::new();
    collect_order(parent, overlays, &mut items);
    items.into_iter().map(|(n, _)| n).collect()
}

pub(crate) unsafe fn stack_key(c: *mut Node, parent: *const Node, overlays: &OverlayStack) -> (i32, bool) {
    let style = &(*c).computed;
    let positioned = paints_above_flow(&*c)
        || (*c).lifts_at_rest
        || (matches!((*parent).computed.display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID)
            && (*c).parent as *const Node == parent
            && (*c).css_computed.as_ref().is_some_and(|css| css.z_index.is_some()));
    let z = overlays.top_layer_rank(c).map_or(style.z_index, |rank| 100_000 + rank as i32 * 10);
    (z, z == 0 && positioned)
}

pub(crate) unsafe fn collect_order(parent: *const Node, overlays: &OverlayStack, items: &mut Vec<(*mut Node, usize)>) {
    items.clear();
    let reordered = visit_children(parent, overlays, |child| items.push((child, items.len())));
    // At stack level zero, positioned boxes and stacking contexts paint after
    // in-flow content. Ties use order-modified document order.
    items.sort_unstable_by(|&(a, at), &(b, bt)| {
        let level = stack_key(a, parent, overlays).cmp(&stack_key(b, parent, overlays));
        let level = if reordered { level.then_with(|| flex_order(a, b, parent)) } else { level };
        level.then(at.cmp(&bt))
    });
}

/// The `order` that counts for painting. A box out of the flow is painted as with `order: 0`
/// (CSS Display 3 §3).
pub(crate) fn paint_order_value(node: &Node) -> i32 {
    // What the page paints itself lies below its children.
    if node.page_box().is_some() {
        return i32::MIN;
    }
    if matches!(node.computed.position, POSITION_ABSOLUTE | POSITION_FIXED) { 0 } else { node.computed.order }
}

/// How `order` places two descendants of `top`: by the two children that hold them in the closest box
/// that holds both. `Equal` when that box does not reorder its children, or when one holds the other.
unsafe fn flex_order(mut a: *const Node, mut b: *const Node, top: *const Node) -> Ordering {
    let depth = |mut node: *const Node| {
        let mut depth = 0u32;
        while node != top {
            node = (*node).parent;
            depth += 1;
        }
        depth
    };
    let (da, db) = (depth(a), depth(b));
    for _ in db..da { a = (*a).parent; }
    for _ in da..db { b = (*b).parent; }
    if a == b {
        return Ordering::Equal;
    }
    while (*a).parent != (*b).parent {
        (a, b) = ((*a).parent, (*b).parent);
    }
    if (*(*a).parent).layout_reordered { paint_order_value(&*a).cmp(&paint_order_value(&*b)) } else { Ordering::Equal }
}

/// Visit paint children including lifted descendants in document order, without sorting or allocating.
/// Returns whether a box on the way reorders its children.
pub(crate) unsafe fn visit_children(
    parent: *const Node,
    overlays: &OverlayStack,
    mut visit: impl FnMut(*mut Node),
) -> bool {
    unsafe fn collect(
        cur: *const Node,
        target: *const Node,
        overlays: &OverlayStack,
        visit: &mut impl FnMut(*mut Node),
    ) -> bool {
        let mut reordered = (*cur).layout_reordered;
        for &child in &(*cur).children {
            if lift_target(child, overlays).is_some_and(|t| t as *const Node == target) {
                visit(child);
            }
            if (*child).applied.has_lift_candidate
                && (!overlays.entries.is_empty() || !is_stacking_barrier(child, overlays, true))
            {
                reordered |= collect(child, target, overlays, visit);
            }
        }
        reordered
    }

    let mut reordered = (*parent).layout_reordered;
    for &child in &(*parent).children {
        if lift_target(child, overlays).is_none() {
            visit(child);
        }
        if (*child).applied.has_lift_candidate
            && (!overlays.entries.is_empty() || !is_stacking_barrier(child, overlays, true))
        {
            reordered |= collect(child, parent, overlays, &mut visit);
        }
    }
    reordered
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
    fn can_lift_excludes_chrome_and_dialog_tags() {
        use crate::custom_view::*;
        for (tag, id) in [(Tag::Custom, CUSTOM_TYPE_HEADER), (Tag::Custom, CUSTOM_TYPE_TABBAR), (Tag::Modal, 0)] {
            let mut n = make_node(tag, false);
            n.custom = Some(CustomViewData { type_id: id, ..Default::default() });
            n.computed.position = POSITION_RELATIVE;
            assert!(!can_lift(&n), "{tag:?} must not lift");
        }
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
