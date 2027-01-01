use super::computed_style::clipped_axes;
use super::*;
use bake_host::FocusChange;

impl DocCore {
    /// Apply all list settings through the same style path as declarative updates.
    pub unsafe fn set_list_config(&mut self, list: *mut Node, cfg: &bake_host::ListConfig) {
        if list.is_null() || (*list).removed || (*list).kind != Tag::List {
            return;
        }
        self.update_style(list, StyleKey::ListItemCount, cfg.item_count.into(), UNIT_POINT);
        self.update_style(list, StyleKey::ListItemHeight, cfg.item_height.into(), UNIT_POINT);
        self.update_style(list, StyleKey::ListHorizontal, cfg.horizontal.into(), UNIT_POINT);
        self.update_style(list, StyleKey::ListFlags, cfg.flags.into(), UNIT_POINT);
        self.update_style(list, StyleKey::ColumnGap, cfg.column_gap.into(), UNIT_POINT);
        self.update_style(list, StyleKey::RowGap, cfg.row_gap.into(), UNIT_POINT);
    }

    unsafe fn bind_slot(&mut self, slot: *mut Node, binding: crate::node::ListSlotBinding) {
        let parent = (*slot).parent;
        let spans = |slot: *mut Node| !parent.is_null() && crate::list_place::slot_spans(&*parent, &*slot);
        let old = spans(slot);
        (*slot).list_slot_binding = binding;
        if old != spans(slot) {
            self.layout_state.invalidate();
            mark_dirty(slot, DIRTY_LAYOUT);
        }
        self.refresh_keyboard_slots();
    }

    /// The row a virtualized `<List>`'s slot shows, as the host's recycler bound it (`None` marks
    /// the slot unbound/offscreen). Page coordinates (client rects, accessibility frames, layout
    /// dump, hit-testing) place the slot at that row; the host places the slot's view.
    pub unsafe fn set_list_slot_row(&mut self, slot: *mut Node, row: Option<u32>) {
        if slot.is_null() || (*slot).removed {
            return;
        }
        if let Some(row) = row {
            self.rebind_pressed_row(slot, row);
        }
        self.bind_slot(slot, match row {
            Some(r) => crate::node::ListSlotBinding::Bound { row: r, offset: None },
            None => crate::node::ListSlotBinding::Unbound,
        });
    }

    /// The row and exact content-space origin `(x, y)` a virtualized `<List>`'s slot occupies
    /// (`None` marks the slot unbound/offscreen). Non-finite coordinates fall back to `row * item_height`.
    pub unsafe fn set_list_slot_layout(&mut self, slot: *mut Node, row: Option<u32>, x: f32, y: f32) {
        if slot.is_null() || (*slot).removed {
            return;
        }
        if let Some(row) = row {
            self.rebind_pressed_row(slot, row);
        }
        self.bind_slot(slot, match row {
            Some(r) => crate::node::ListSlotBinding::Bound {
                row: r,
                offset: (x.is_finite() && y.is_finite()).then_some((x, y)),
            },
            None => crate::node::ListSlotBinding::Unbound,
        });
    }

    /// Virtualized content extent `(width, height)` of a `<List>` scrollport reported by its host.
    pub unsafe fn set_list_content_size(&mut self, list: *mut Node, width: f32, height: f32) {
        if list.is_null() || (*list).removed {
            return;
        }
        if width.is_finite() && height.is_finite() {
            (*list).list_content_extent = Some((width.max(0.0), height.max(0.0)));
        }
    }

    /// The `BAKE_LIST_FLAG_*` bitmask configured on a `<List>` node.
    pub unsafe fn list_flags(&self, list: *const Node) -> u32 {
        if list.is_null() || (*list).removed {
            return 0;
        }
        (*list).computed.list_flags
    }

    pub unsafe fn set_scroll_offset(&mut self, node: *mut Node, x: f32, y: f32) {
        if node.is_null() || (*node).removed {
            return;
        }
        (*node).scroll_x = x;
        (*node).scroll_y = y;
        self.layout_state.on_scroll();
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub unsafe fn list_scroll_to(&mut self, node: *mut Node, offset: f32, animated: bool) {
        if node.is_null() || (*node).removed || (*node).effective_view_kind() != VIEW_KIND_LIST {
            return;
        }
        if !(*node).view.is_null() {
            self.host.list_scroll_to(H::view_from_raw((*node).view), offset, animated);
        }
    }
}

impl DocCore {
    /// A pressed node that moves with `moved` makes no click, as a DOM move is a removal.
    pub(super) unsafe fn forget_moved_press(&mut self, moved: *const Node) {
        let Some(id) = self.input.press.pressed() else { return };
        let mut node = self.node_by_id(id);
        while !node.is_null() {
            if std::ptr::eq(node, moved) {
                self.input.press.forget(id);
                return;
            }
            node = (*node).parent;
        }
    }

    /// The node the click between `pressed` and `released` goes to, null for none. A Modal keeps
    /// it: no node behind the Modal is an ancestor here.
    pub unsafe fn click_target(&self, pressed: Option<u64>, released: Option<u64>) -> *mut Node {
        let live = |id: Option<u64>| {
            id.map(|id| self.node_by_id(id)).filter(|&node| self.is_connected(node))
        };
        let (Some(pressed), Some(released)) = (live(pressed), live(released)) else {
            return std::ptr::null_mut();
        };
        crate::press::common_ancestor(pressed, released, |node| {
            let parent = (*node).parent;
            (!parent.is_null() && !self.overlays.is_modal(node)).then_some(parent)
        })
        .unwrap_or_default()
    }

    pub unsafe fn hit_test(&self, x: f32, y: f32) -> *mut Node {
        hit_test(self.root, &self.overlays, x, y)
    }

    pub unsafe fn set_external_chrome(&mut self, external_header: bool, external_tabbar: bool) {
        if self.external_header == external_header && self.external_tabbar == external_tabbar {
            return;
        }
        self.external_header = external_header;
        self.external_tabbar = external_tabbar;
        unsafe fn mark_rec(n: *mut Node, layout: &mut TaffyLayout, state: &mut LayoutState) {
            if n.is_null() || (*n).removed {
                return;
            }
            if (*n).is_chrome() {
                layout.mark_dirty((*n).layout_id);
                state.invalidate();
                mark_dirty(n, DIRTY_LAYOUT | DIRTY_CUSTOM);
            }
            for &c in &(*n).children {
                mark_rec(c, layout, state);
            }
        }
        mark_rec(self.root, &mut self.layout, &mut self.layout_state);
    }

    /// The mounted view of the first live node, in document order, whose `id` (else `data-testid`) is `id`.
    pub fn view_by_id(&self, id: &str) -> *mut c_void {
        unsafe { view_of(find_by_id(self.root, id)) }
    }

    /// Like [`Doc::view_by_id`], but only inside the subtree of the node whose `id` (else `data-testid`)
    /// is `scope`. Screens that reuse one id, such as a same-id zoom, resolve to their own element.
    pub fn view_by_id_within(&self, scope: &str, id: &str) -> *mut c_void {
        unsafe { view_of(find_by_id(find_by_id(self.root, scope), id)) }
    }

    pub unsafe fn node_rect(&self, node: *const Node) -> Frame {
        bounding_client_rect(node)
    }

    /// Whether `node` lies in a layer of the OS window: an open `<Modal>` or a layer above one. An
    /// `<Overlay>` alone stays with the page. True as soon as the layer opens, also before the host
    /// sets the modal viewport (e.g. in a `useLayoutEffect` right after `show_modal`).
    pub unsafe fn is_in_modal_overlay(&self, node: *const Node) -> bool {
        self.is_in_window_layer(node)
    }

    /// Bounding box of `node` in OS window CSS px / dp (matching `<Modal>` coordinates), including
    /// scroll offsets and transforms. Adds the host's live root window origin for page nodes, also in
    /// an `<Overlay>` that no `<Modal>` lies under. Returns zeros for detached, removed, or `display: none` nodes.
    /// Shared by both `getBoundingClientRect()` (`__bn.rect`) and `ref.measureInWindow()`.
    pub unsafe fn measure_in_window(
        &self,
        node: *const Node,
        root_origin_x: f32,
        root_origin_y: f32,
    ) -> Frame {
        if node.is_null()
            || !self.owns_node(node as *mut Node)
            || (*node).removed
            || (*node).computed.display == crate::tags::DISPLAY_NONE
        {
            return Frame::default();
        }
        crate::events::bounding_client_rect_in_window(
            node,
            self.is_in_modal_overlay(node),
            root_origin_x,
            root_origin_y,
        )
    }

    /// Last committed border box relative to the immediate parent, before paint transforms, where a parent that
    /// scrolls stands at its start.
    pub unsafe fn node_layout_frame(&self, node: *const Node) -> Frame {
        if node.is_null() || (*node).removed {
            return Frame::default();
        }
        let mut frame = (*node).applied.frame.unwrap_or_default();
        if let Some((x, y)) = crate::place::offset(node) {
            let (shift, grid) = (self.shift_in_parent(node), self.layout.grid());
            if shift.0 != 0. {
                frame.x = grid.exact(x - shift.0) as f32;
            }
            if shift.1 != 0. {
                frame.y = grid.exact(y - shift.1) as f32;
            }
        }
        frame
    }

    /// `node`'s `scrollWidth` / `scrollHeight` (CSSOM View: its client size plus how far its
    /// content reaches past it) and its largest scroll offsets, from the last layout.
    pub unsafe fn node_scroll_metrics(&self, node: *const Node) -> ((f32, f32), (f32, f32)) {
        if node.is_null() || (*node).removed {
            return ((0.0, 0.0), (0.0, 0.0));
        }
        let n = &*node;
        if n.effective_view_kind() == VIEW_KIND_LIST {
            let f = n.applied.frame.unwrap_or_default();
            let vw = f.w.max(0.0);
            let vh = f.h.max(0.0);
            let (cw, ch) = n.list_content_extent.unwrap_or_else(|| {
                let total = n.computed.list_item_count as f32 * n.computed.list_item_height.max(0.0);
                if n.computed.list_horizontal {
                    (total.max(vw), vh)
                } else {
                    (vw, total.max(vh))
                }
            });
            let sw = cw.max(vw);
            let sh = ch.max(vh);
            return ((sw, sh), ((sw - vw).max(0.0), (sh - vh).max(0.0)));
        }
        let mut metrics = self.layout.scroll_metrics(n.layout_id);
        if n.is_root {
            // The layout of the window counts neither what overflows to its left nor what it places itself.
            let limit = |limit: f32| if limit.is_finite() { limit.abs() } else { 0. };
            let range = (limit(n.scroll_limit.0), limit(n.scroll_limit.1));
            metrics = ((metrics.0.0 + range.0 - metrics.1.0, metrics.0.1 + range.1 - metrics.1.1), range);
        } else {
            let clipped = clipped_axes(n);
            metrics.1 = (if clipped.0 { 0. } else { metrics.1.0 }, if clipped.1 { 0. } else { metrics.1.1 });
        }
        metrics
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub unsafe fn focus_node(&mut self, node: *mut Node, visible: bool) -> (*mut Node, *mut Node) {
        let change = self.input.set_focus(node, visible);
        self.note_layer_focus();
        self.sync_host_focus();
        change
    }

    /// Focus moved by the page (`element.focus()`): the last input decides whether it shows. A text field that has
    /// the focus already opens its keyboard again when it is closed, as in Chromium. Nothing else changes then.
    pub unsafe fn focus_node_from_script(&mut self, node: *mut Node) -> (*mut Node, *mut Node) {
        let has_focus = !node.is_null() && self.input.focused == node && self.input.host_focused == node;
        let change = self.give_focus_back(node);
        if has_focus && crate::events::is_text_entry(node) && !(*node).view.is_null() && !self.keyboard.is_open() {
            self.host.set_focus(H::view_from_raw((*node).view), FocusChange::ShowKeyboard);
        }
        change
    }

    /// The JavaScript runtime gives the focus back from a dialog. The app did not ask for the keyboard, so a field
    /// that has the focus already gets no call.
    pub unsafe fn give_focus_back(&mut self, node: *mut Node) -> (*mut Node, *mut Node) {
        let visible = self.shows_script_focus();
        self.focus_node(node, visible)
    }

    /// Takes the focus from a node that is not rendered any more, as a browser does after an update. The commit
    /// calls it before it changes a view. Returns whether the focus went.
    pub(super) unsafe fn blur_hidden_focus(&mut self) -> bool {
        let mut node = self.input.focused;
        // An ancestor hides with `display` only: a child can be visible in a parent with `visibility: hidden`.
        let mut hidden = !node.is_null() && (*node).computed.is_hidden();
        while !node.is_null() {
            hidden |= (*node).computed.display == crate::tags::DISPLAY_NONE;
            if hidden {
                self.focus_node(std::ptr::null_mut(), false);
                return true;
            }
            node = (*node).parent;
        }
        false
    }

    pub unsafe fn focus_next(&mut self, reverse: bool) -> *mut Node {
        let next = move_focus_next(self.root, &self.core.overlays, &mut self.core.input, reverse);
        self.note_layer_focus();
        self.sync_host_focus();
        next
    }

    // Direct commands on mounted views are synchronous. If the destination still
    // needs a view, commit delivers the whole handoff after attaching it.
    pub(super) unsafe fn sync_host_focus(&mut self) {
        let old = self.input.host_focused;
        let new = self.input.focused;
        if old == new || (!new.is_null() && (*new).view.is_null()) {
            return;
        }
        self.input.host_focused = new;
        let stays_closed = std::mem::take(&mut self.input.keyboard_stays_closed);
        if !old.is_null() && !(*old).view.is_null() {
            self.host.set_focus(H::view_from_raw((*old).view), FocusChange::Blur);
        }
        if !new.is_null() {
            // Only a text field has something to do with the keyboard.
            let change = if stays_closed && crate::events::is_text_entry(new) {
                FocusChange::FocusWithoutKeyboard
            } else {
                FocusChange::Focus
            };
            self.host.set_focus(H::view_from_raw((*new).view), change);
        }
    }
}

impl DocCore {
    /// The host moved the focus: a tap, or a command of ours that it has played by now. Sends the host
    /// nothing. `input.host_focused` is what the host did, `input.focused` what the app wants. While a
    /// wish waits for its view the two differ, and a report does not undo the wish.
    pub unsafe fn focus_reported(&mut self, node: *mut Node, focused: bool) {
        let input = &mut self.input;
        let waits = input.focused != input.host_focused;
        input.host_focused = match focused {
            true => node,
            false if input.host_focused == node => std::ptr::null_mut(),
            false => return, // Late: the focus is elsewhere already.
        };
        if !waits {
            input.set_focus(input.host_focused, false);
            self.note_layer_focus();
        }
    }

    /// The accessibility tree. While a layer traps the focus, it has what the focus can reach: that
    /// layer and the ones above it.
    pub unsafe fn a11y_snapshot(&self) -> Option<AxNodeSnapshot> {
        let mut tree = build_a11y_snapshot(self.root, 0.0, 0.0, self.input.focused)?;
        crate::a11y::reach::keep_reachable(&mut tree, &self.overlays);
        Some(tree)
    }

    /// The keys of the live regions that are not in the tree because a layer covers them.
    pub unsafe fn covered_live_regions(&self) -> std::collections::HashSet<u64> {
        crate::a11y::reach::covered_live_regions(self.root, &self.overlays)
    }

    /// The accessibility tree as JSON, `{"root": <tree>}` in [`AxNodeSnapshot::write_json`]'s
    /// shape (`"root": null` when the root is hidden).
    pub unsafe fn a11y_json(&self) -> String {
        let mut out = String::with_capacity(4096);
        out.push_str("{\"root\":");
        match self.a11y_snapshot() {
            Some(t) => t.write_json(&mut out),
            None => out.push_str("null"),
        }
        out.push('}');
        out
    }
}

unsafe fn view_of(n: *const Node) -> *mut c_void {
    if n.is_null() {
        std::ptr::null_mut()
    } else {
        (*n).view
    }
}

/// A live, visible, mounted node under `root` (inclusive) whose `id`, else `data-testid`, is `id`.
unsafe fn find_by_id(root: *const Node, id: &str) -> *const Node {
    unsafe fn find_rec(n: *const Node, id: &str, match_testid: bool) -> *const Node {
        if n.is_null()
            || (*n).removed
            || (*n).computed.is_hidden()
            || crate::node::is_list_slot_unbound(n)
        {
            return std::ptr::null();
        }
        let matches = if match_testid {
            (*n).get_attr("data-testid") == Some(id)
        } else {
            (*n).id.as_deref() == Some(id)
        };
        if matches && !(*n).view.is_null() {
            return n;
        }
        for &c in &(*n).children {
            let hit = find_rec(c, id, match_testid);
            if !hit.is_null() {
                return hit;
            }
        }
        std::ptr::null()
    }
    if id.is_empty() || root.is_null() {
        return std::ptr::null();
    }
    let direct = find_rec(root, id, false);
    if direct.is_null() {
        find_rec(root, id, true)
    } else {
        direct
    }
}

use crate::gesture::{Gesture, Phase, Recognizers, ScrollAxes};

impl DocCore {
    /// Host-internal pointer entry point. Use viewport coordinates, distinct live
    /// pointer IDs and monotonic milliseconds. Only the winning sample emits a
    /// gesture. A tap is the sole activation signal for migrated hosts.
    pub unsafe fn gesture_down(
        &mut self,
        id: u32,
        point: (f32, f32),
        now: u64,
        mut options: Recognizers,
    ) -> Option<(*mut Node, Option<Gesture>)> {
        let hit = self.hit_test(point.0, point.1);
        if hit.is_null() {
            return None;
        }
        // Intersect touch-action through the scrollport. Scroll ranges are
        // committed layout metrics, independent of scroll event subscriptions.
        let mut axes = ScrollAxes { x: true, y: true };
        let mut node = hit;
        let mut host = std::ptr::null_mut();
        while !node.is_null() {
            let n = &*node;
            if node == host {
                host = std::ptr::null_mut();
            }
            match n.computed.touch_action {
                1 => axes = ScrollAxes::default(),
                2 => axes.y = false,
                3 => axes.x = false,
                _ => {}
            }
            if matches!(n.computed.touch_action, 1..=4) {
                options.pinch = false;
            }
            // A scroll container that the hit box was lifted out of does not scroll it.
            if n.is_root
                || (host.is_null() && n.takes_scroll())
            {
                let (_, (x, y)) = self.node_scroll_metrics(node);
                axes.x &= x > 0.;
                axes.y &= y > 0.;
                break;
            }
            if host.is_null() {
                host = n.applied.lifted.map_or(host, |(p, _)| p);
            }
            node = n.parent;
        }
        let blocker = self.overlays.top_blocker().map(|e| e.sequence);
        let win = self.input.arena.down(id, point, hit, now, options, axes, blocker);
        Some((hit, win))
    }

    /// A tick checks the original press without sampling a new point.
    pub unsafe fn gesture_event(
        &mut self,
        id: u32,
        phase: Phase,
        point: (f32, f32),
        now: u64,
    ) -> Option<(*mut Node, Option<Gesture>)> {
        let blocker = self.overlays.top_blocker().map(|e| e.sequence);
        let hit = || {
            let hit = hit_test(self.root, &self.overlays, point.0, point.1);
            (!hit.is_null()).then_some(hit)
        };
        self.input.arena.dispatch(id, phase, point, now, hit, blocker)
    }

    pub unsafe fn set_pointer_capture(&mut self, id: u32, owner: *mut Node) {
        if self.is_connected(owner) {
            self.input.arena.capture(id, Some(owner));
        }
    }

    pub fn release_pointer_capture(&mut self, id: u32) {
        self.input.arena.capture(id, None);
    }

    pub fn pointer_capture(&self, id: u32) -> Option<*mut Node> {
        self.input.arena.owner(id)
    }
}
