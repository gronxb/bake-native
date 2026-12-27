//! 2D hit-testing, hover/active/focus state tracking, sequential keyboard Tab focus traversal,
//! and pointer capture for BakeNative.

use bake_css::ElementState;

use crate::doc::has_fixed_cb_ancestor;
use crate::focus_visible::{FocusCause, TouchPress};
use crate::node::{mark_dirty, Node, DIRTY_STYLE};
use crate::overlay::OverlayStack;
use crate::place::OffsetSum;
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
    /// Last focus delivered to a mounted view. Cleared before the node is freed.
    pub(crate) host_focused: *mut Node,
    pub focus_visible: bool,
    /// A layer gave `focused` the focus back and had opened without the keyboard. The host has not heard of it yet.
    /// Any later focus call ends it, so `ref.focus()` still opens the keyboard.
    pub(crate) keyboard_stays_closed: bool,
    pub(crate) cause: FocusCause,
    /// The touch that may count as a press for `:focus-visible`.
    pub(crate) focus_press: Option<TouchPress>,
    pub pointer_capture: *mut Node,
    /// The mouse press or borrowed touch, until its click.
    pub press: crate::press::Press,
    /// A borrowed touch's binding ID, surface and down time in milliseconds.
    pub(crate) relay: Option<(u64, u8, u64)>,
    pub(crate) arena: crate::gesture::Arena<*mut Node>,
    /// The touch press: whose it is and when it shows.
    pub(crate) touch_press: crate::press_intent::PressIntent<*mut Node>,
    /// Someone was told that the press shows, so its end is owed too.
    pub(crate) press_told: bool,
    /// The list slot the touch landed in and the row it showed then.
    pub(crate) pressed_row: Option<(*mut Node, u32)>,
    /// A slot whose row was replaced under the finger, and when to forget it once the finger left.
    pub(crate) dead_slot: Option<(*mut Node, Option<u64>)>,
}

impl InputState {
    pub unsafe fn clear_node(&mut self, node: *mut Node) {
        self.arena.remove(node);
        if self.touch_press.owner() == Some(node) {
            // Children go first, so the nodes around it are still there.
            let heir = crate::doc::press_listener((*node).parent);
            self.touch_press.remove(node, (!heir.is_null()).then_some(heir));
        }
        if self.pressed_row.is_some_and(|(slot, _)| slot == node) {
            self.pressed_row = None;
        }
        if self.dead_slot.is_some_and(|(slot, _)| slot == node) {
            self.dead_slot = None;
        }
        if self.hovered == node {
            self.hovered = std::ptr::null_mut();
        }
        if self.active == node {
            // The parent chain is still intact during detach. Clear it before losing the hit.
            self.set_active(std::ptr::null_mut());
        }
        if self.host_focused == node {
            self.host_focused = std::ptr::null_mut();
        }
        if self.focused == node {
            self.focused = std::ptr::null_mut();
            self.focus_visible = false;
        }
        self.press.forget(u64::from((*node).layout_id));
        if self.pointer_capture == node {
            self.pointer_capture = std::ptr::null_mut();
        }
    }

    pub unsafe fn set_focus(&mut self, target: *mut Node, visible: bool) -> (*mut Node, *mut Node) {
        let prev = self.focused;
        // Detach already cleared this node's references. A retained handle
        // must not put it back into the document before its final release.
        if !target.is_null() && (*target).removed {
            return (prev, prev);
        }
        self.keyboard_stays_closed = false;
        // A text field always shows the focus. A host report repeats what is so already, and a style
        // must not become dirty for that.
        let effective_visible = visible || is_text_entry(target);
        if prev == target && self.focus_visible == effective_visible {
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
        self.focused = target;
        self.focus_visible = effective_visible;
        if !target.is_null() {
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

/// A field that takes typing, which shows focus however it got it.
pub(crate) unsafe fn is_text_entry(node: *const Node) -> bool {
    !node.is_null()
        && (*node).kind == Tag::TextInput
        && (*node).effective_view_kind() != crate::tags::VIEW_KIND_CONTROL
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
use crate::paint_order::{host_parent, passed_scroll};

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
            let hit = hit_test_node::<false>(entry.node, x - ox, y - oy, 0.0, 0.0, overlays);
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
    hit_test_node::<false>(root, x, y, 0.0, 0.0, overlays)
}

pub(crate) unsafe fn outside_at(overlays: &OverlayStack, blocker: *mut Node, x: f32, y: f32) -> bool {
    for entry in overlays.entries.iter().rev() {
        let (ox, oy) = absolute_origin(entry.node);
        let hit = hit_test_node::<true>(entry.node, x - ox, y - oy, 0., 0., overlays);
        if !hit.is_null() && hit != blocker {
            return false;
        }
        if entry.node == blocker {
            return true;
        }
    }
    false
}

#[inline]
fn inverse_transform_local(n: &Node, f: Frame, rel_x: f32, rel_y: f32) -> Option<(f32, f32)> {
    let tf = n.presented_transform();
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

/// Whether a point in border-box coordinates is inside the border: `overflow` clips there (CSS
/// Overflow 3 §3), and the border takes its own touches. A spread ring lies outside the box.
fn in_padding_box(s: &crate::style::StyleComputed, f: Frame, x: f32, y: f32) -> bool {
    s.border_is_ring
        || (x >= s.border_width_left
            && y >= s.border_width_top
            && x < f.w - s.border_width_right
            && y < f.h - s.border_width_bottom)
}

// Both viewport hits and host-placed surfaces arrive here in pre-transform box coordinates.
unsafe fn hit_test_local<const ANY: bool>(
    node: *mut Node,
    x: f32,
    y: f32,
    acc_sx: f32,
    acc_sy: f32,
    overlays: &OverlayStack,
) -> *mut Node {
    #[cfg(test)]
    let sorted = pre_hermes_tests::count_hit_visit();
    let n = &*node;
    if n.removed || n.computed.is_hidden() || n.computed.clip_path_empty || crate::node::is_list_slot_unbound(node) {
        return std::ptr::null_mut();
    }
    let f = n.applied.frame.unwrap_or_default();
    let Some((px, py)) = inverse_transform_local(n, f, x, y) else {
        return std::ptr::null_mut();
    };
    // Half-open CSS boxes give a shared edge to the box starting there, even
    // if the box ending there paints later. The same rule applies to clips.
    let inside = px >= 0.0 && py >= 0.0 && px < f.w && py < f.h;
    let clips = n.computed.overflow_x != 0
        || n.computed.overflow_y != 0
        || n.effective_view_kind() == VIEW_KIND_LIST;
    if clips && !inside && !n.is_root {
        return std::ptr::null_mut();
    }
    let shows_content = !clips || n.is_root || in_padding_box(&n.computed, f, px, py);
    // pointer-events: 0=auto, 1=none, 2=box-none, 3=box-only
    let pe = if n.kind == crate::tags::Tag::Modal && n.get_attr("data-bake-pass").is_some() {
        2
    } else {
        n.computed.inherited.pointer_events
    };
    if pe != 3 && shows_content && let Some(p) = &n.paragraph {
        if let Some(target) = p.hit(n, px, py) {
            return target;
        }
        return if inside && pe != 1 && pe != 2 { node } else { std::ptr::null_mut() };
    }
    let self_matches = inside && pe != 1 && pe != 2 && !n.is_root;
    if pe != 3 && shows_content && !n.children.is_empty() {
        let scroll = n.shown_scroll();
        let child_x = px + scroll.0;
        let child_y = py + scroll.1;
        let test_child = |child: *mut Node| {
            let (ox, oy) = crate::paint_order::lifted_parent_offset(child, node);
            hit_test_node::<ANY>(child, child_x - ox, child_y - oy,
                acc_sx + scroll.0, acc_sy + scroll.1, overlays)
        };
        // Outside release only asks if *any* child covers the point. Its
        // identity and paint rank cannot affect the answer.
        if ANY {
            let mut found: *mut Node = std::ptr::null_mut();
            crate::paint_order::visit_children(node, overlays, |child| {
                if found.is_null() && !overlays.is_open(child) {
                    found = test_child(child);
                }
            });
            if !found.is_null() { return found; }
        } else {
            #[cfg(test)]
            if sorted {
                return pre_hermes_tests::sorted_hit(node, overlays, self_matches, test_child);
            }
            // Both ends of a tap use this hit. Keep the frontmost hit in document order
            // with the paint comparator, without allocating and sorting a list per parent.
            let mut best: Option<(*mut Node, *mut Node)> = None;
            #[cfg(test)]
            let mut hits = Vec::new();
            crate::paint_order::visit_children(node, overlays, |child| {
                // The stack already tested every open layer in window coordinates.
                // Never retry a miss through the scrolled or transformed DOM parent.
                if overlays.is_open(child) {
                    return;
                }
                // Appendix E paints a stacking context's own box behind negative
                // children. A plain wrapper that trapped them paints in front.
                if self_matches
                    && crate::paint_order::classify_hit_layer((*child).computed.z_index)
                        == crate::paint_order::HitTestLayer::Negative
                    && !crate::paint_order::establishes_stacking_context(node, overlays)
                {
                    return;
                }
                let hit = test_child(child);
                if !hit.is_null() {
                    #[cfg(test)]
                    hits.push((child, hit));
                    if best.is_none_or(|(front, _)| {
                        !crate::paint_order::paint_cmp(child, front, node, overlays, true).is_lt()
                    }) {
                        best = Some((child, hit));
                    }
                }
            });
            // Cross-check every unit-test hit with the previous reverse paint-order walk.
            #[cfg(test)]
            assert_eq!(best, paint_children(node, overlays).into_iter().rev()
                .find_map(|c| hits.iter().copied().find(|&(child, _)| child == c)));
            if let Some((_, hit)) = best { return hit; }
        }
    }
    if self_matches { node } else { std::ptr::null_mut() }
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
    hit_test_local::<false>(node, local_x, local_y, 0., 0., overlays)
}

unsafe fn hit_test_node<const ANY: bool>(
    node: *mut Node,
    local_x: f32,
    local_y: f32,
    acc_sx: f32,
    acc_sy: f32,
    overlays: &OverlayStack,
) -> *mut Node {
    let n = &*node;
    let f = n.applied.frame.unwrap_or_default();
    let (lx, ly) = crate::node::list_slot_offset(node);
    let is_vp_fixed = n.computed.position == crate::sticky::POSITION_FIXED && !has_fixed_cb_ancestor(node);
    let (sticky_dx, sticky_dy) = if is_vp_fixed {
        (acc_sx, acc_sy)
    } else {
        sticky_offset_for_node(node)
    };

    hit_test_local::<ANY>(
        node,
        local_x - f.x - lx - sticky_dx,
        local_y - f.y - ly - sticky_dy,
        acc_sx - sticky_dx,
        acc_sy - sticky_dy,
        overlays,
    )
}

/// A sticky ancestor already carries its descendants by its own displacement.
/// Resolve from the scrollport inward so each descendant consumes only the remainder.
unsafe fn sticky_scrollport(node: *const Node) -> Frame {
    let mut anc = (*node).parent;
    while !anc.is_null() {
        let n = &*anc;
        if n.is_root || matches!(n.effective_view_kind(), VIEW_KIND_SCROLL | VIEW_KIND_LIST) {
            let vp = n.applied.frame.unwrap_or_default();
            return Frame { x: n.scroll_x, y: n.scroll_y, ..vp };
        }
        if let Some(sc) = n.applied.sticky {
            let vp = sticky_scrollport(anc);
            let (dx, dy) = sc.offset_for_scroll(vp.x, vp.y, vp.w, vp.h);
            return Frame { x: vp.x - dx, y: vp.y - dy, ..vp };
        }
        anc = host_parent(anc);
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

const TOP_LAYER_STATES: ElementState = ElementState::MODAL;

/// Absolute origin of `node`'s parent in root coordinates.
pub unsafe fn absolute_origin(node: *const Node) -> (f32, f32) {
    let mut in_top_layer = (*node).element_state.intersects(TOP_LAYER_STATES);
    let mut viewport_fixed = (*node).computed.position == crate::sticky::POSITION_FIXED && !has_fixed_cb_ancestor(node);
    let (mut x, mut y) = if in_top_layer || viewport_fixed { (0.0, 0.0) } else { passed_scroll(node) };
    let mut cur = (*node).parent;
    while !cur.is_null() {
        let f = (*cur).applied.frame.unwrap_or_default();
        let (sdx, sdy) = if viewport_fixed { (0.0, 0.0) } else { sticky_offset_for_node(cur) };
        let (lx, ly) = crate::node::list_slot_offset(cur);
        let (sx, sy) = if viewport_fixed { (0.0, 0.0) } else { (*cur).shown_scroll() };
        // The stored frame is relative to the DOM parent, but a top-layer layer
        // does not inherit transforms or scroll offsets from that parent.
        if in_top_layer {
            x += f.x;
            y += f.y;
        } else {
            let tf = (*cur).presented_transform();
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
        if !in_top_layer && !viewport_fixed {
            let (px, py) = passed_scroll(cur);
            x += px;
            y += py;
        }
        cur = (*cur).parent;
    }
    (x, y)
}

/// Transform of `node` around its local `transform-origin` in `node`'s own border-box coordinates.
#[inline]
fn node_local_transform(n: &Node, w: f32, h: f32) -> Transform2D {
    let tf = n.presented_transform();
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
/// scroll offsets, sticky offsets, virtualized list slot offsets, overlays, and fixed positioning.
unsafe fn local_to_root_transform(node: *const Node) -> Transform2D {
    let f = (*node).applied.frame.unwrap_or_default();
    // The offsets since the last transform.
    let mut offsets = OffsetSum::new(node);
    let (x, y) = offsets.add(node);
    let (sdx, sdy) = sticky_offset_for_node(node);
    let (lx, ly) = crate::node::list_slot_offset(node);
    let at = |tx: f32, ty: f32| Transform2D { tx, ty, ..Transform2D::IDENTITY };

    let mut in_top_layer = (*node).element_state.intersects(TOP_LAYER_STATES);
    let mut viewport_fixed = (*node).computed.position == crate::sticky::POSITION_FIXED && !has_fixed_cb_ancestor(node);
    let (px, py) = if in_top_layer || viewport_fixed { (0.0, 0.0) } else { passed_scroll(node) };
    let mut m = Transform2D::multiply(
        at(x + sdx + lx + px, y + sdy + ly + py),
        node_local_transform(&*node, f.w, f.h),
    );
    let mut cur = (*node).parent;
    while !cur.is_null() {
        if (*cur).computed.display == crate::tags::DISPLAY_NONE {
            return Transform2D::IDENTITY;
        }
        let cf = (*cur).applied.frame.unwrap_or_default();
        if in_top_layer {
            let (x, y) = offsets.add(cur);
            m = Transform2D::multiply(at(x, y), m);
        } else {
            let (csdx, csdy) = if viewport_fixed { (0.0, 0.0) } else { sticky_offset_for_node(cur) };
            let (clx, cly) = crate::node::list_slot_offset(cur);
            let (sx, sy) = if viewport_fixed { (0.0, 0.0) } else { (*cur).shown_scroll() };
            if sx != 0.0 || sy != 0.0 {
                m = Transform2D::multiply(at(-sx, -sy), m);
            }
            let cur_tf = node_local_transform(&*cur, cf.w, cf.h);
            if !cur_tf.is_identity() {
                let (x, y) = offsets.take();
                m = Transform2D::multiply(cur_tf, Transform2D::multiply(at(x, y), m));
            }
            let (x, y) = offsets.add(cur);
            m = Transform2D::multiply(at(x + csdx + clx, y + csdy + cly), m);
            in_top_layer = (*cur).element_state.intersects(TOP_LAYER_STATES);
        }
        if !viewport_fixed
            && (*cur).computed.position == crate::sticky::POSITION_FIXED
            && !has_fixed_cb_ancestor(cur)
        {
            viewport_fixed = true;
        }
        if !in_top_layer && !viewport_fixed {
            let (px, py) = passed_scroll(cur);
            if px != 0.0 || py != 0.0 {
                m = Transform2D::multiply(at(px, py), m);
            }
        }
        cur = (*cur).parent;
    }
    let (x, y) = offsets.take();
    Transform2D::multiply(at(x, y), m)
}

/// Absolute bounding rect of `node` in root logical coordinates (internal engine geometry).
/// Use [`bounding_client_rect_in_window`] (or `DocCore::measure_in_window`)
/// for JS-facing `getBoundingClientRect()` and `measureInWindow()` OS window coordinates.
pub unsafe fn bounding_client_rect(node: *const Node) -> Frame {
    if node.is_null() || (*node).computed.display == crate::tags::DISPLAY_NONE {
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

/// Absolute bounding rect of `node` in OS window logical coordinates (`getBoundingClientRect` /
/// `measureInWindow`). Adds `(root_origin_x, root_origin_y)` for page nodes; nodes inside a
/// hoisted `<Modal>` overlay already lay out in OS window coordinates and are not shifted.
pub unsafe fn bounding_client_rect_in_window(
    node: *const Node,
    in_modal_overlay: bool,
    root_origin_x: f32,
    root_origin_y: f32,
) -> Frame {
    if node.is_null() || (*node).computed.display == crate::tags::DISPLAY_NONE {
        return Frame::default();
    }
    let mut rect = bounding_client_rect(node);
    if !in_modal_overlay {
        rect.x += root_origin_x;
        rect.y += root_origin_y;
    }
    rect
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
    matches!(n.kind, Tag::TextInput | Tag::Switch | Tag::Slider | Tag::WebView)
        || n.handlers & (crate::style_keys::HANDLER_PRESS | crate::style_keys::HANDLER_BUTTON) != 0
            && !n.a11y.has_role_none()
        || n.effective_view_kind() == crate::tags::VIEW_KIND_CONTROL
            && !matches!(n.control.as_ref().map(|c| c.kind),
                Some(crate::controls::ControlKind::Spinner | crate::controls::ControlKind::Progress | crate::controls::ControlKind::Meter))
}

/// Collect sequential keyboard focus order inside `scope` (positive `tabindex` first, then
/// [`crate::reading_order::reading_order`]).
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
        for &c in crate::reading_order::reading_order(&*n).iter() {
            walk(c, positive, zero, counter);
        }
    }

    walk(scope, &mut positive, &mut zero, &mut counter);
    positive.sort_by_key(|&(ti, idx, _)| (ti, idx));
    let mut out: Vec<*mut Node> = positive.into_iter().map(|(_, _, n)| n).collect();
    out.extend(zero);
    out
}

/// Find the focus-trap scope when no open layer traps the focus: any enclosing or topmost
/// visible `aria-modal="true"` / `role="alertdialog"` node.
unsafe fn aria_modal_focus_scope(root: *mut Node, focused: *mut Node) -> *mut Node {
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

/// Move focus forward (`reverse = false`) or backward (`reverse = true`): on the page, or
/// in a modal and the layers above it.
pub unsafe fn move_focus_next(
    root: *mut Node,
    overlays: &OverlayStack,
    input: &mut InputState,
    reverse: bool,
) -> *mut Node {
    let order = overlays.focus_order()
        .unwrap_or_else(|| collect_focus_order(aria_modal_focus_scope(root, input.focused)));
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
    input.cause.navigate();
    next
}

#[cfg(test)]
#[path = "events_tests.rs"]
mod pre_hermes_tests;
