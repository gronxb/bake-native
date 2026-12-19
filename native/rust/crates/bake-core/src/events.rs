//! 2D hit-testing, hover/active/focus state tracking, sequential keyboard Tab focus traversal,
//! and pointer capture for BakeNative.

use bake_css::ElementState;

use crate::doc::has_fixed_cb_ancestor;
use crate::node::{mark_dirty, Node, DIRTY_STYLE};
use crate::overlay::OverlayStack;
use crate::style::{Frame, Transform2D};
use crate::tags::{Tag, VIEW_KIND_LIST, VIEW_KIND_SCROLL};

// The host owns payloads and checks node liveness immediately before each replay.
// A full queue keeps the earliest inputs but must still wake a deferred runtime.
#[repr(i32)]
#[derive(Debug, PartialEq, Eq)]
pub enum PreHermesInput {
    Ignore = 0,
    Wake = 1,
    QueueAndWake = 2,
}

pub fn pre_hermes_input(name: &str, queued: usize, baked: bool, held: bool, pending: bool) -> PreHermesInput {
    if !baked || held || !pending || !matches!(
        name,
        "press" | "click" | "input" | "beforeinput" | "change" | "keydown" | "keyup"
            | "submit" | "select" | "valuechange" | "isonchange"
    ) {
        PreHermesInput::Ignore
    } else if queued < 64 {
        PreHermesInput::QueueAndWake
    } else {
        PreHermesInput::Wake
    }
}

pub fn can_replay_pre_hermes(views_created: i32) -> bool {
    views_created == 0
}

#[derive(Debug, Default)]
pub struct InputState {
    pub hovered: *mut Node,
    pub active: *mut Node,
    pub focused: *mut Node,
    pub focus_visible: bool,
    pub pointer_capture: *mut Node,
}

impl InputState {
    pub unsafe fn clear_node(&mut self, node: *mut Node) {
        if self.hovered == node {
            self.hovered = std::ptr::null_mut();
        }
        if self.active == node {
            // The parent chain is still intact during detach. Clear it before losing the hit.
            self.set_active(std::ptr::null_mut());
        }
        if self.focused == node {
            self.focused = std::ptr::null_mut();
            self.focus_visible = false;
        }
        if self.pointer_capture == node {
            self.pointer_capture = std::ptr::null_mut();
        }
    }

    pub unsafe fn set_focus(&mut self, target: *mut Node, visible: bool) -> (*mut Node, *mut Node) {
        let prev = self.focused;
        if prev == target && self.focus_visible == visible {
            return (prev, target);
        }
        if !prev.is_null() && !(*prev).removed {
            clear_ancestor_flag(prev, ElementState::FOCUS_WITHIN);
            (*prev).element_state = (*prev)
                .element_state
                .without(ElementState::FOCUS)
                .without(ElementState::FOCUS_VISIBLE);
            mark_dirty(prev, DIRTY_STYLE);
        }
        let is_text_input = !target.is_null()
            && !(*target).removed
            && (matches!((*target).kind, crate::tags::Tag::TextInput | crate::tags::Tag::Textarea)
                || ((*target).kind == crate::tags::Tag::Input
                    && (*target).control.as_ref().map_or(true, |c| {
                        matches!(
                            c.kind,
                            crate::controls::ControlKind::None
                                | crate::controls::ControlKind::TextInput
                                | crate::controls::ControlKind::TextArea
                        )
                    })));
        let effective_visible = visible || is_text_input;
        self.focused = target;
        self.focus_visible = effective_visible;
        if !target.is_null() && !(*target).removed {
            let mut flags = ElementState::FOCUS;
            if effective_visible {
                flags = flags.union(ElementState::FOCUS_VISIBLE);
            }
            (*target).element_state = (*target).element_state.union(flags);
            set_ancestor_flag(target, ElementState::FOCUS_WITHIN);
            mark_dirty(target, DIRTY_STYLE);
        }
        (prev, target)
    }

    pub unsafe fn set_hover(&mut self, target: *mut Node) {
        if self.hovered == target {
            return;
        }
        if !self.hovered.is_null() && !(*self.hovered).removed {
            clear_ancestor_flag(self.hovered, ElementState::HOVER);
        }
        self.hovered = target;
        if !target.is_null() && !(*target).removed {
            set_ancestor_flag(target, ElementState::HOVER);
        }
    }

    pub unsafe fn set_active(&mut self, target: *mut Node) {
        if self.active == target {
            return;
        }
        if !self.active.is_null() && !(*self.active).removed {
            clear_ancestor_flag(self.active, ElementState::ACTIVE);
        }
        self.active = target;
        if !target.is_null() && !(*target).removed {
            set_ancestor_flag(target, ElementState::ACTIVE);
        }
    }
}

unsafe fn set_ancestor_flag(mut node: *mut Node, flag: ElementState) {
    while !node.is_null() {
        if !(*node).element_state.contains(flag) {
            (*node).element_state = (*node).element_state.union(flag);
            mark_dirty(node, DIRTY_STYLE);
        }
        node = (*node).parent;
    }
}

unsafe fn clear_ancestor_flag(mut node: *mut Node, flag: ElementState) {
    while !node.is_null() {
        if (*node).element_state.contains(flag) {
            (*node).element_state = (*node).element_state.without(flag);
            mark_dirty(node, DIRTY_STYLE);
        }
        node = (*node).parent;
    }
}

pub(crate) use crate::paint_order::paints_above_flow;
pub use crate::paint_order::paint_children;

/// 2D hit-test at `(x, y)` in root logical coordinates.
/// Respects top-layer modals, z-index stacking, overflow clipping, 2D transforms,
/// and `pointer-events: none | box-none | box-only`.
pub unsafe fn hit_test(
    root: *mut Node,
    overlays: &OverlayStack,
    x: f32,
    y: f32,
) -> *mut Node {
    // Check top-layer entries in reverse order first
    for entry in overlays.entries.iter().rev() {
        if !entry.node.is_null() && !(*entry.node).removed {
            let (ox, oy) = absolute_origin(entry.node);
            let hit = hit_test_node(entry.node, x - ox, y - oy, 0.0, 0.0, overlays);
            if !hit.is_null() {
                return hit;
            }
            if entry.is_modal {
                // Modal blocks hits behind it
                return entry.node;
            }
        }
    }
    if root.is_null() {
        return std::ptr::null_mut();
    }
    hit_test_node(root, x, y, 0.0, 0.0, overlays)
}

#[inline]
fn inverse_transform_local(n: &Node, f: Frame, rel_x: f32, rel_y: f32) -> Option<(f32, f32)> {
    let tf = n.direct_transform.unwrap_or(n.computed.transform);
    let rx = rel_x - tf.tx;
    let ry = rel_y - tf.ty;
    if tf.is_identity() {
        return Some((rx, ry));
    }
    let det = tf.a * tf.d - tf.b * tf.c;
    if det.abs() < 1e-6 {
        return None;
    }
    let inv_det = 1.0 / det;
    let (opx, opy) = n.computed.transform_origin_pct(f.w, f.h);
    let ox = f.w * (opx * 0.01);
    let oy = f.h * (opy * 0.01);
    let dx = rx - ox;
    let dy = ry - oy;
    Some((
        (tf.d * dx - tf.c * dy) * inv_det + ox,
        (-tf.b * dx + tf.a * dy) * inv_det + oy,
    ))
}

unsafe fn hit_test_children_and_self(
    node: *mut Node,
    px: f32,
    py: f32,
    inside: bool,
    next_sx: f32,
    next_sy: f32,
    overlays: &OverlayStack,
) -> *mut Node {
    let n = &*node;
    // pointer-events: 0=auto, 1=none, 2=box-none, 3=box-only
    let pe = n.computed.inherited.pointer_events;
    let ordered = if pe != 3 {
        paint_children(node, overlays)
    } else {
        Vec::new()
    };
    let child_x = px + n.scroll_x;
    let child_y = py + n.scroll_y;
    let test_child = |child: *mut Node| -> *mut Node {
        if (*child).parent == node {
            hit_test_node(child, child_x, child_y, next_sx, next_sy, overlays)
        } else if overlays.is_open(child) {
            let (ox, oy) = absolute_origin(child);
            hit_test_node(child, px - ox, py - oy, 0.0, 0.0, overlays)
        } else {
            let (ox, oy) = crate::paint_order::lifted_parent_offset(child, node);
            hit_test_node(child, child_x - ox, child_y - oy, next_sx, next_sy, overlays)
        }
    };

    // 1. Test non-negative z-index and normal-flow children front-to-back.
    for &child in ordered.iter().rev() {
        if crate::paint_order::classify_hit_layer((*child).computed.z_index)
            != crate::paint_order::HitTestLayer::NonNegative
        {
            continue;
        }
        let hit = test_child(child);
        if !hit.is_null() {
            return hit;
        }
    }

    // 2. Per CSS 2.2 Appendix E, a stacking context paints its own background/borders (Step 1)
    //    behind its `z-index < 0` children (Step 2). So inside a stacking context (or root),
    //    uncovered `z-index < 0` children are hit-tested BEFORE `node` itself.
    //    For a non-stacking container (e.g. `overflow: hidden` that kept a `z-index < 0` child
    //    from lifting), test `node` itself BEFORE `z-index < 0` children so an opaque wrapper
    //    blocks hits to negative-z children behind it.
    let self_matches = inside && pe != 1 && pe != 2 && !n.is_root;
    let is_sc = crate::paint_order::establishes_stacking_context(node, overlays);
    if !is_sc && self_matches {
        return node;
    }

    // 3. Test negative z-index children front-to-back.
    for &child in ordered.iter().rev() {
        if crate::paint_order::classify_hit_layer((*child).computed.z_index)
            != crate::paint_order::HitTestLayer::Negative
        {
            continue;
        }
        let hit = test_child(child);
        if !hit.is_null() {
            return hit;
        }
    }

    if is_sc && self_matches {
        return node;
    }
    std::ptr::null_mut()
}

/// 2D hit-test inside a subtree root `node` at `(local_x, local_y)` relative to `node`'s
/// host-placed origin (e.g. a centered `<dialog open>` sheet positioned by the desktop host).
/// Applies `node`'s own 2D transform and respects `overflow: visible` vs clip, descendant
/// transforms, z-index/paint order, and `pointer-events`.
pub unsafe fn hit_test_subtree_local(
    node: *mut Node,
    local_x: f32,
    local_y: f32,
    overlays: &OverlayStack,
) -> *mut Node {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    let n = &*node;
    if n.removed || n.computed.is_hidden() || crate::node::is_list_slot_unbound(node) {
        return std::ptr::null_mut();
    }
    let f = n.applied.frame.unwrap_or_default();
    let Some((px, py)) = inverse_transform_local(n, f, local_x, local_y) else {
        return std::ptr::null_mut();
    };
    let inside = px >= 0.0 && py >= 0.0 && px <= f.w && py <= f.h;
    let clips = n.computed.overflow_x != 0
        || n.computed.overflow_y != 0
        || n.effective_view_kind() == VIEW_KIND_LIST;
    if clips && !inside && !n.is_root {
        return std::ptr::null_mut();
    }
    hit_test_children_and_self(node, px, py, inside, n.scroll_x, n.scroll_y, overlays)
}

unsafe fn hit_test_node(
    node: *mut Node,
    local_x: f32,
    local_y: f32,
    acc_sx: f32,
    acc_sy: f32,
    overlays: &OverlayStack,
) -> *mut Node {
    let n = &*node;
    if n.removed || n.computed.is_hidden() || crate::node::is_list_slot_unbound(node) {
        return std::ptr::null_mut();
    }
    let f = n.applied.frame.unwrap_or_default();
    let (lx, ly) = crate::node::list_slot_offset(node);
    let is_vp_fixed = n.computed.position == crate::sticky::POSITION_FIXED && !has_fixed_cb_ancestor(node);
    let (sticky_dx, sticky_dy) = if is_vp_fixed {
        (acc_sx, acc_sy)
    } else {
        sticky_offset_for_node(node)
    };

    // Inverse transform point relative to node frame (compensating sticky/fixed/list-slot offsets)
    let Some((px, py)) = inverse_transform_local(
        n,
        f,
        local_x - f.x - lx - sticky_dx,
        local_y - f.y - ly - sticky_dy,
    ) else {
        return std::ptr::null_mut();
    };

    let inside = px >= 0.0 && py >= 0.0 && px <= f.w && py <= f.h;
    let clips = n.computed.overflow_x != 0
        || n.computed.overflow_y != 0
        || n.effective_view_kind() == VIEW_KIND_LIST;
    if clips && !inside && !n.is_root {
        return std::ptr::null_mut();
    }

    let next_sx = acc_sx - sticky_dx + n.scroll_x;
    let next_sy = acc_sy - sticky_dy + n.scroll_y;
    hit_test_children_and_self(node, px, py, inside, next_sx, next_sy, overlays)
}

/// A sticky ancestor already carries its descendants by its own displacement.
/// Resolve from the scrollport inward so each descendant consumes only the remainder.
unsafe fn sticky_scrollport(node: *const Node) -> Frame {
    let mut anc = (*node).parent;
    while !anc.is_null() {
        let n = &*anc;
        if n.is_root || matches!(n.effective_view_kind(), VIEW_KIND_SCROLL | VIEW_KIND_LIST) {
            // The root is the host window and has no applied child frame.
            let vp = if n.is_root && !n.doc.is_null() {
                let doc = &*n.doc;
                Frame { w: doc.viewport_w, h: doc.viewport_h, ..Frame::default() }
            } else {
                n.applied.frame.unwrap_or_default()
            };
            return Frame { x: n.scroll_x, y: n.scroll_y, ..vp };
        }
        if let Some(sc) = n.applied.sticky {
            let vp = sticky_scrollport(anc);
            let (dx, dy) = sc.offset_for_scroll(vp.x, vp.y, vp.w, vp.h);
            return Frame { x: vp.x - dx, y: vp.y - dy, ..vp };
        }
        anc = n.parent;
    }
    Frame::default()
}

pub(crate) unsafe fn sticky_offset_for_node(node: *const Node) -> (f32, f32) {
    let Some(sc) = (*node).applied.sticky else {
        return (0.0, 0.0);
    };
    if sc.edge_mask & 16 != 0 {
        return (0.0, 0.0);
    }
    let vp = sticky_scrollport(node);
    sc.offset_for_scroll(vp.x, vp.y, vp.w, vp.h)
}

const TOP_LAYER_STATES: ElementState = ElementState::POPOVER_OPEN.union(ElementState::MODAL);

/// Absolute origin of `node`'s parent in root coordinates.
pub unsafe fn absolute_origin(node: *const Node) -> (f32, f32) {
    let mut x = 0.0f32;
    let mut y = 0.0f32;
    let mut in_top_layer = (*node).element_state.intersects(TOP_LAYER_STATES);
    let mut viewport_fixed = (*node).computed.position == crate::sticky::POSITION_FIXED && !has_fixed_cb_ancestor(node);
    let mut cur = (*node).parent;
    while !cur.is_null() {
        let f = (*cur).applied.frame.unwrap_or_default();
        let (sdx, sdy) = if viewport_fixed { (0.0, 0.0) } else { sticky_offset_for_node(cur) };
        let (lx, ly) = crate::node::list_slot_offset(cur);
        let sx = if viewport_fixed { 0.0 } else { (*cur).scroll_x };
        let sy = if viewport_fixed { 0.0 } else { (*cur).scroll_y };
        // The stored frame is relative to the DOM parent, but a top-layer popover or modal
        // does not inherit transforms or scroll offsets from that parent.
        if in_top_layer {
            x += f.x;
            y += f.y;
        } else {
            let tf = (*cur).direct_transform.unwrap_or((*cur).computed.transform);
            x += f.x + sdx + lx + tf.tx - sx;
            y += f.y + sdy + ly + tf.ty - sy;
            in_top_layer = (*cur).element_state.intersects(TOP_LAYER_STATES);
        }
        if !viewport_fixed
            && (*cur).computed.position == crate::sticky::POSITION_FIXED
            && !has_fixed_cb_ancestor(cur)
        {
            viewport_fixed = true;
        }
        cur = (*cur).parent;
    }
    (x, y)
}

/// Transform of `node` around its local `transform-origin` in `node`'s own border-box coordinates.
#[inline]
fn node_local_transform(n: &Node, w: f32, h: f32) -> Transform2D {
    let tf = n.direct_transform.unwrap_or(n.computed.transform);
    if tf.is_identity() {
        return Transform2D::IDENTITY;
    }
    let (opx, opy) = n.computed.transform_origin_pct(w, h);
    let px = w * opx / 100.0;
    let py = h * opy / 100.0;
    let at = |tx: f32, ty: f32| Transform2D { tx, ty, ..Transform2D::IDENTITY };
    Transform2D::multiply(at(px, py), Transform2D::multiply(tf, at(-px, -py)))
}

/// Composes `node`'s local border-box coordinates `[0, w] x [0, h]` into root logical coordinates,
/// including ancestor and self 2D affine transforms (`rotate()`, `scale()`, `skew()`, `translate()`),
/// scroll offsets, sticky offsets, virtualized list slot offsets, top-layer popovers, and fixed positioning.
unsafe fn local_to_root_transform(node: *const Node) -> Transform2D {
    let f = (*node).applied.frame.unwrap_or_default();
    let (sdx, sdy) = sticky_offset_for_node(node);
    let (lx, ly) = crate::node::list_slot_offset(node);
    let at = |tx: f32, ty: f32| Transform2D { tx, ty, ..Transform2D::IDENTITY };

    let mut m = Transform2D::multiply(
        at(f.x + sdx + lx, f.y + sdy + ly),
        node_local_transform(&*node, f.w, f.h),
    );

    let mut in_top_layer = (*node).element_state.intersects(TOP_LAYER_STATES);
    let mut viewport_fixed = (*node).computed.position == crate::sticky::POSITION_FIXED && !has_fixed_cb_ancestor(node);
    let mut cur = (*node).parent;
    while !cur.is_null() {
        let cf = (*cur).applied.frame.unwrap_or_default();
        if in_top_layer {
            m = Transform2D::multiply(at(cf.x, cf.y), m);
        } else {
            let (csdx, csdy) = if viewport_fixed { (0.0, 0.0) } else { sticky_offset_for_node(cur) };
            let (clx, cly) = crate::node::list_slot_offset(cur);
            let sx = if viewport_fixed { 0.0 } else { (*cur).scroll_x };
            let sy = if viewport_fixed { 0.0 } else { (*cur).scroll_y };
            if sx != 0.0 || sy != 0.0 {
                m = Transform2D::multiply(at(-sx, -sy), m);
            }
            let cur_tf = node_local_transform(&*cur, cf.w, cf.h);
            if !cur_tf.is_identity() {
                m = Transform2D::multiply(cur_tf, m);
            }
            m = Transform2D::multiply(at(cf.x + csdx + clx, cf.y + csdy + cly), m);
            in_top_layer = (*cur).element_state.intersects(TOP_LAYER_STATES);
        }
        if !viewport_fixed
            && (*cur).computed.position == crate::sticky::POSITION_FIXED
            && !has_fixed_cb_ancestor(cur)
        {
            viewport_fixed = true;
        }
        cur = (*cur).parent;
    }
    m
}

/// Absolute bounding rect of `node` in root logical coordinates (`getBoundingClientRect`).
pub unsafe fn bounding_client_rect(node: *const Node) -> Frame {
    if node.is_null() {
        return Frame::default();
    }
    let f = (*node).applied.frame.unwrap_or_default();
    let m = local_to_root_transform(node);
    // Fast path for pure translation (including identity).
    if (m.a - 1.0).abs() <= f32::EPSILON
        && m.b.abs() <= f32::EPSILON
        && m.c.abs() <= f32::EPSILON
        && (m.d - 1.0).abs() <= f32::EPSILON
    {
        return Frame {
            x: m.tx,
            y: m.ty,
            w: f.w,
            h: f.h,
        };
    }
    let pts = [(0.0f32, 0.0f32), (f.w, 0.0), (0.0, f.h), (f.w, f.h)]
        .map(|(px, py)| (m.a * px + m.c * py + m.tx, m.b * px + m.d * py + m.ty));
    let (x0, x1) = pts.iter().fold((f32::MAX, f32::MIN), |(lo, hi), p| (lo.min(p.0), hi.max(p.0)));
    let (y0, y1) = pts.iter().fold((f32::MAX, f32::MIN), |(lo, hi), p| (lo.min(p.1), hi.max(p.1)));
    Frame {
        x: x0,
        y: y0,
        w: x1 - x0,
        h: y1 - y0,
    }
}

/// Returns true if `node` is keyboard-focusable (button/input/link/pressable or tabindex >= 0).
pub unsafe fn is_focusable(node: *const Node) -> bool {
    if node.is_null()
        || (*node).removed
        || (*node).computed.is_hidden()
        || crate::node::is_in_unbound_list_slot(node)
    {
        return false;
    }
    let n = &*node;
    if n.a11y.disabled || n.control.as_ref().is_some_and(|c| c.disabled) {
        return false;
    }
    if let Some(ti) = n.tab_index {
        return ti >= 0;
    }
    matches!(
        n.kind,
        Tag::Button
            | Tag::Pressable
            | Tag::A
            | Tag::Input
            | Tag::TextInput
            | Tag::Textarea
            | Tag::Select
            | Tag::Switch
    )
}

/// Collect sequential keyboard focus order inside `scope` (respecting positive `tabindex` first, then tree order).
pub unsafe fn collect_focus_order(scope: *mut Node) -> Vec<*mut Node> {
    let mut positive: Vec<(i32, usize, *mut Node)> = Vec::new();
    let mut zero: Vec<*mut Node> = Vec::new();
    let mut counter = 0usize;

    unsafe fn walk(
        n: *mut Node,
        positive: &mut Vec<(i32, usize, *mut Node)>,
        zero: &mut Vec<*mut Node>,
        counter: &mut usize,
    ) {
        if n.is_null()
            || (*n).removed
            || (*n).computed.is_hidden()
            || crate::node::is_list_slot_unbound(n)
        {
            return;
        }
        if is_focusable(n) {
            let ti = (*n).tab_index.unwrap_or(0);
            if ti > 0 {
                positive.push((ti, *counter, n));
            } else {
                zero.push(n);
            }
            *counter += 1;
        }
        for &c in &(*n).children {
            walk(c, positive, zero, counter);
        }
    }

    walk(scope, &mut positive, &mut zero, &mut counter);
    positive.sort_by_key(|&(ti, idx, _)| (ti, idx));
    let mut out: Vec<*mut Node> = positive.into_iter().map(|(_, _, n)| n).collect();
    out.extend(zero);
    out
}

/// Find the active modal focus-trap scope: native top-layer modal first, then any enclosing
/// or topmost visible `aria-modal="true"` / `role="alertdialog"` node.
unsafe fn active_modal_focus_scope(
    root: *mut Node,
    overlays: &OverlayStack,
    focused: *mut Node,
) -> *mut Node {
    if let Some(m) = overlays.top_modal() {
        return m;
    }
    let mut cur = focused;
    while !cur.is_null() {
        if !(*cur).removed && !(*cur).computed.is_hidden() && (*cur).a11y.modal {
            return cur;
        }
        cur = (*cur).parent;
    }
    unsafe fn find_topmost_aria_modal(n: *mut Node, best: &mut *mut Node) {
        if n.is_null()
            || (*n).removed
            || (*n).computed.is_hidden()
            || crate::node::is_list_slot_unbound(n)
        {
            return;
        }
        if (*n).a11y.modal {
            *best = n;
        }
        for &c in &(*n).children {
            find_topmost_aria_modal(c, best);
        }
    }
    let mut modal = std::ptr::null_mut();
    find_topmost_aria_modal(root, &mut modal);
    if !modal.is_null() {
        modal
    } else {
        root
    }
}

/// Move focus forward (`reverse = false`) or backward (`reverse = true`) in `scope` (trapping inside modal if present).
pub unsafe fn move_focus_next(
    root: *mut Node,
    overlays: &OverlayStack,
    input: &mut InputState,
    reverse: bool,
) -> *mut Node {
    let scope = active_modal_focus_scope(root, overlays, input.focused);
    let order = collect_focus_order(scope);
    if order.is_empty() {
        return std::ptr::null_mut();
    }
    let next = match order.iter().position(|&n| n == input.focused) {
        Some(idx) => {
            if reverse {
                order[(idx + order.len() - 1) % order.len()]
            } else {
                order[(idx + 1) % order.len()]
            }
        }
        None => {
            if reverse {
                *order.last().unwrap()
            } else {
                order[0]
            }
        }
    };
    input.set_focus(next, true);
    next
}

#[cfg(test)]
#[path = "events_tests.rs"]
mod pre_hermes_tests;
