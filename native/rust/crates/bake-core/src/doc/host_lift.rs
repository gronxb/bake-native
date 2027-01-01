//! Host view lifting, detaching, and tree-order attachment for CSS stacking contexts.
use super::*;
use super::child_order::{place, Slot};
use bake_css::ElementState;

impl<H: NativeHostConfig> Doc<H> {
    /// Views lifted out of a node that gets a new place move with it. `keep`: it stays under the same
    /// parent. Returns the removals, for parents that own the slots of their children.
    pub(super) unsafe fn reorder_lifted_descendants(&mut self, moved: *mut Node, keep: bool) -> u32 {
        self.reorder_lifted_in(moved, moved, keep)
    }

    unsafe fn reorder_lifted_in(&mut self, node: *mut Node, moved: *mut Node, keep: bool) -> u32 {
        let mut removed = 0;
        if (*node).applied.has_lift_candidate {
            for &child in &(*node).children {
                // A host parent inside the moved node keeps the order of its children.
                if (*child).applied.lifted.is_some_and(|(host, _)| !(keep && contains_node(moved, host)))
                    && !(keep && self.reorder_view(child))
                    && !self.park_view(child)
                {
                    removed += self.detach_view(child);
                }
                removed += self.reorder_lifted_in(child, moved, keep);
            }
        }
        removed
    }

    /// Gives an attached view a new place among its siblings in the next commit, without a detach:
    /// focus, scroll offset, touches and running native animations stay. False when the host
    /// parent orders its children another way (list slots, custom views) and needs a detach.
    pub(super) unsafe fn reorder_view(&mut self, node: *mut Node) -> bool {
        let parent = (*node).applied.lifted.map_or((*node).parent, |(p, _)| p);
        if parent.is_null() || !(*node).view_attached || !self.moves_children(parent) {
            return false;
        }
        (*node).reordered = true;
        (*parent).children_reordered = true;
        (*parent).paint_order_dirty = true;
        true
    }

    pub(super) unsafe fn detach_views_lifted_to(&mut self, host: *mut Node, cur: *mut Node, stats: &mut CommitStats) {
        if !(*cur).applied.has_lift_candidate {
            return;
        }
        for &child in &(*cur).children {
            if (*child).applied.lifted.is_some_and(|(p, _)| p == host) {
                stats.host_calls += self.detach_view(child);
            }
            self.detach_views_lifted_to(host, child, stats);
        }
    }

    /// Nothing holds `node` at the edge of its scroller any more, and its view knows it. Returns the host calls.
    pub(super) unsafe fn clear_sticky(&mut self, node: *mut Node) -> u32 {
        if (*node).applied.sticky.is_none() {
            return 0;
        }
        (*node).applied.sticky = None;
        if (*node).view.is_null() || !self.host.supports(|h| h.set_sticky.is_some()) {
            return 0;
        }
        self.host.set_sticky(H::view_from_raw((*node).view), None);
        1
    }

    pub(super) unsafe fn sync_lifted_frame(
        &mut self,
        node: *mut Node,
        my_snapped_origin: (f32, f32),
        emit_frame: Frame,
        exact_frame: Frame,
        stats: &mut CommitStats,
    ) {
        self.settle_rest(node);
        let target = if (*node).computed.position == POSITION_STATIC {
            crate::paint_order::find_target(node, &self.overlays, |p| self.keeps_resting_child(p))
        } else {
            crate::paint_order::lift_target(node, &self.overlays)
        };
        let lifted = target
            .filter(|&target| !(*target).view.is_null())
            .map(|target| {
                let to = self.snapped_origin(target);
                (target, (my_snapped_origin.0 - to.0, my_snapped_origin.1 - to.1))
            });
        let previous = (*node).applied.lifted;
        // A view that left its host parent, or waits for a new one, no longer knows if its frame was a lifted one.
        let frame_unknown = !(*node).view_attached;
        let parent = lifted.map_or((*node).parent, |(p,_)| p);
        if !parent.is_null() && (!(*node).view_attached || (*node).dirty &
            (DIRTY_VISUAL | DIRTY_STYLE | DIRTY_TRANSFORM | DIRTY_INHERIT) != 0) {
            let key = (crate::paint_order::stack_key(node, parent, &self.overlays), crate::paint_order::paint_order_value(&*node));
            if (*node).stack_key != Some(key) {
                if (*node).stack_key.is_some_and(|k| k.1 != key.1) {
                    stats.host_calls += self.reorder_lifted_descendants(node, true);
                }
                if !(*node).parked && !self.reorder_view(node) {
                    stats.host_calls += self.detach_view(node);
                }
                (*node).stack_key = Some(key);
            }
        }
        if previous.map(|(p, _)| p) != lifted.map(|(p, _)| p) && !self.park_view(node) {
            stats.host_calls += self.detach_view(node);
        }
        (*node).applied.lifted = lifted;
        if !(*node).view_attached && !parent.is_null() {
            (*parent).paint_order_dirty = true;
        }
        self.sync_frame(node, emit_frame, exact_frame, frame_unknown || previous != lifted, stats);
    }

    pub(super) unsafe fn sync_frame(
        &mut self,
        node: *mut Node,
        emit_frame: Frame,
        exact_frame: Frame,
        lift_changed: bool,
        stats: &mut CommitStats,
    ) {
        if (*node).applied.snapped_frame != Some(emit_frame) || lift_changed {
            let lifted = (*node).applied.lifted;
            if !(*node).view.is_null() {
                if self.host.supports(|h| h.set_frame.is_some()) {
                    self.host.set_frame(
                        H::view_from_raw((*node).view),
                        lifted.map_or(emit_frame.x, |(_, origin)| origin.0),
                        lifted.map_or(emit_frame.y, |(_, origin)| origin.1),
                        emit_frame.w,
                        emit_frame.h,
                    );
                    stats.host_calls += 1;
                }
            }
            let old = (*node).applied.snapped_frame.replace(emit_frame);
            self.page_frame_changed(node, old);
        }
        if (*node).applied.frame != Some(exact_frame) {
            (*node).applied.frame = Some(exact_frame);
        }
    }

    /// Attach unattached visible children to `node.view` in CSS paint order
    /// (counting only visible host views so `display: none` siblings never shift indices).
    pub(super) unsafe fn attach_host_children(
        &mut self,
        node: *mut Node,
        stats: &mut CommitStats,
    ) {
        if (*node).view.is_null() || !(*node).paint_order_dirty { return; }
        (*node).paint_order_dirty = false;
        let mut scratch = std::mem::take(&mut self.core.paint_scratch);
        crate::paint_order::collect_order(node, &self.overlays, &mut scratch);
        if !self.parked.is_empty() {
            self.settle_parked(node, &mut scratch, stats);
        }
        let custom = (*node).kind == Tag::Custom;
        let shown = move |c: *mut Node| {
            (*c).applied.lifted.is_none_or(|(p, _)| p == node)
                && ((*c).computed.display != DISPLAY_NONE || (*c).is_chrome())
                && !(*c).view.is_null()
        };
        let (view, inserts) = ((*node).view, self.host.supports(|h| h.insert_child.is_some()));
        let mut put = |(c, source_index): (*mut Node, usize), index: u32| {
            if inserts {
                let slot = if custom { source_index as u32 } else { 0 };
                self.host.with_link(
                    H::view_from_raw(view), H::view_from_raw((*c).view), index,
                    |item| display_list::link(&*c, slot, item),
                );
                stats.host_calls += 1;
            }
        };
        if std::mem::take(&mut (*node).children_reordered) {
            scratch.retain(|&(c, _)| {
                // A child that is hidden or lifted elsewhere takes its new place when it is back.
                (*node).children_reordered |= (*c).reordered && !shown(c);
                shown(c)
            });
            let slot_of = |i: usize| match &*scratch[i].0 {
                c if !c.view_attached => Slot::New,
                c if c.reordered => Slot::Moved,
                _ => Slot::Kept,
            };
            place(scratch.len(), slot_of, |i, index| put(scratch[i], index));
            for &(c, _) in &scratch {
                (*c).view_attached = true;
                (*c).parked = false;
                (*c).reordered = false;
            }
        } else {
            // Only new children: one pass, each at its final index.
            let mut index = 0;
            for &entry in &scratch {
                let c = entry.0;
                if !shown(c) {
                    continue;
                }
                if !(*c).view_attached {
                    put(entry, index);
                    (*c).view_attached = true;
                    (*c).parked = false;
                }
                index += 1;
            }
        }
        scratch.clear();
        self.core.paint_scratch = scratch;
    }
}

const INTERACTION: ElementState = ElementState::HOVER
    .union(ElementState::ACTIVE)
    .union(ElementState::FOCUS)
    .union(ElementState::FOCUS_VISIBLE)
    .union(ElementState::FOCUS_WITHIN);

/// What lifts a static box is its style at rest. A view that changes its host parent costs calls and can
/// lose its touch, so nothing that comes and goes may move one: not a pressed, hovered or focused look, not
/// a transition or animation, and not a direct setter. Paint order can differ from Chromium meanwhile.
impl DocCore {
    /// Takes over whether the style at rest lifts `node`. While a touch is in the box it waits: the end of
    /// the touch makes the box dirty again.
    unsafe fn settle_rest(&mut self, node: *mut Node) {
        let n = &mut *node;
        if n.computed.position != POSITION_STATIC
            || (n.view_attached && !n.lift_waits && n.dirty & (DIRTY_VISUAL | DIRTY_STYLE | DIRTY_TRANSFORM | DIRTY_INHERIT) == 0)
        {
            return;
        }
        let differs = crate::paint_order::style_lifts(n) != n.lifts_at_rest;
        n.lift_waits = differs && n.view_attached && n.element_state.contains(ElementState::ACTIVE);
        if differs && !n.lift_waits {
            n.lifts_at_rest = self.lifts_without_interaction(node);
        }
    }

    /// Whether the style at rest lifts `node`, or no longer does, and no commit has seen it. A transition that
    /// an ancestor starts holds the old value, so the box was not dirty then.
    pub(super) unsafe fn rest_changed(&mut self, node: *mut Node) -> bool {
        let n = &mut *node;
        if n.computed.position != POSITION_STATIC
            || !n.view_attached
            || crate::paint_order::style_lifts(n) == n.lifts_at_rest
        {
            return false;
        }
        n.lift_waits = n.element_state.contains(ElementState::ACTIVE);
        !n.lift_waits && self.lifts_without_interaction(node) != n.lifts_at_rest
    }

    /// [`crate::paint_order::style_lifts`] as if no element was pressed, hovered or focused. Only a box whose
    /// layer a state rule can change is resolved again, and its ancestors only for the variables of one. The
    /// stylesheet index keeps the result, so the same look resolves nothing the next time.
    unsafe fn lifts_without_interaction(&mut self, node: *mut Node) -> bool {
        let shown = crate::paint_order::style_lifts(&*node);
        let Some(look) = (*node).css_computed.clone() else { return shown };
        let cx = self.style_context(node);
        let Some((resolver, _)) = self.css.pick(cx) else { return shown };
        let index = resolver.invalidation();
        let variables = index.state_may_change_variables();
        let may_differ = if (*node).is_generated() {
            index.state_may_change_generated_layer()
        } else {
            index.state_may_change_layer(crate::css_bridge::NodeCssHandle(node))
        };
        if !may_differ {
            return shown;
        }
        if let Some(rest) = index.style_at_rest(&look) {
            return Self::lifts_with(node, rest);
        }
        let mut states = Vec::new();
        for start in [self.input.hovered, self.input.active, self.input.focused] {
            let mut at = start;
            while !at.is_null() {
                let state = (*at).element_state;
                if state.intersects(INTERACTION) {
                    states.push((at, state));
                    (*at).element_state = state.without(INTERACTION);
                }
                at = (*at).parent;
            }
        }
        if states.is_empty() {
            return shown;
        }
        let lifts = if (*node).is_generated() {
            // Its style comes from the element it belongs to. That one restyles it after the interaction.
            (*node).lifts_at_rest
        } else {
            match self.style_without_interaction(node, cx, variables) {
                Some(rest) => {
                    if let Some((resolver, _)) = self.css.pick(cx) {
                        resolver.invalidation().keep_style_at_rest(&look, &rest);
                    }
                    Self::lifts_with(node, rest)
                }
                None => shown,
            }
        };
        for (at, state) in states {
            (*at).element_state = state;
        }
        lifts
    }

    /// [`crate::paint_order::style_lifts`] with `css` and the inline style of now.
    unsafe fn lifts_with(node: *mut Node, css: std::sync::Arc<bake_css::ComputedStyle>) -> bool {
        let shown = (*node).css_computed.replace(css);
        let lifts = crate::paint_order::style_lifts(&*node);
        (*node).css_computed = shown;
        lifts
    }

    /// The style of `node` with the element states of now. `ancestors`: resolve those again too.
    unsafe fn style_without_interaction(
        &self,
        node: *const Node,
        cx: StyleContext,
        ancestors: bool,
    ) -> Option<std::sync::Arc<bake_css::ComputedStyle>> {
        let parent = (*node).parent;
        let inherits = !parent.is_null() && !(*parent).is_root && self.css.scope_root(node).is_none();
        let parent_css = if !inherits {
            None
        } else if ancestors && !(*parent).is_generated() {
            self.style_without_interaction(parent, self.style_context(parent), true)
        } else {
            (*parent).css_computed.clone()
        };
        let rtl = !parent.is_null() && (*parent).computed.inherited.direction == 1;
        self.css.resolve_node_with_direction(node, parent_css.as_ref(), rtl, cx)
    }

    unsafe fn style_context(&self, node: *const Node) -> StyleContext {
        let mut at = node;
        while !at.is_null() && !self.overlays.in_window(at) {
            at = (*at).parent;
        }
        StyleContext { modal: !at.is_null() && self.overlays.modal_viewport().is_some(), scope: self.css.scope_of(node) }
    }

    /// Whether a static box stays in `p`, although `p` is no stacking context now: a box lifted out of it would
    /// not fade or move with it. So `p` keeps it when it declares a transition or animation, when a state
    /// rule can change its layer (pressed at the moment or not), and when it lifts itself. A direct setter
    /// cannot be known before: it brings the lifted boxes back once, and the commit of the setter that
    /// ends the fade does not lift them again. The next one that lays them out does.
    unsafe fn keeps_resting_child(&self, p: *const Node) -> bool {
        let n = &*p;
        let set_directly = n.direct_opacity.is_some() && n.dirty & (DIRTY_VISUAL | DIRTY_STYLE) == DIRTY_VISUAL;
        if set_directly || (n.computed.position == POSITION_STATIC && n.lifts_at_rest) {
            return true;
        }
        let Some(css) = n.css_computed.as_deref() else { return false };
        let motion = &css.motion;
        if !motion.animations.is_empty()
            || ["opacity", "transform", "translate", "rotate", "scale", "filter"]
                .iter()
                .any(|prop| crate::motion_policy::find_transition(&motion.transitions, prop).is_some())
        {
            return true;
        }
        self.css.pick(self.style_context(p)).is_some_and(|(resolver, _)| {
            resolver.invalidation().state_may_change_layer(crate::css_bridge::NodeCssHandle(p))
        })
    }
}
