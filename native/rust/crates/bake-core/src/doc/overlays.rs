use super::*;

/// Host-facing snapshot of one active top-layer overlay entry, ordered back-to-front.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HostOverlayEntry {
    pub view: *mut c_void,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub is_modal: u8,
    pub explicit_layer: u8,
    pub trap_focus: u8,
    /// The layer is a modal or lies above one: the host shows it in the modal's window.
    pub in_window: u8,
}

/// Resolve the style and the box of a whole layer again, against the other viewport.
unsafe fn mark_layer_dirty(layout: &mut TaffyLayout, state: &mut LayoutState, node: *mut Node) {
    if node.is_null() || (*node).removed {
        return;
    }
    const BITS: u16 = DIRTY_STYLE | DIRTY_INHERIT | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT | DIRTY_A11Y;
    unsafe fn walk(n: *mut Node, layout: &mut TaffyLayout) {
        if n.is_null() || (*n).removed {
            return;
        }
        (*n).css_computed = None;
        (*n).dirty |= BITS;
        layout.mark_dirty((*n).layout_id);
        for &c in &(*n).children {
            walk(c, layout);
        }
    }
    walk(node, layout);
    mark_dirty(node, BITS);
    state.invalidate();
}

impl DocCore {
    pub fn modal_viewport(&self) -> Option<(f32, f32)> {
        self.overlays.modal_viewport().map(|vp| vp.size)
    }

    /// Set a separate window viewport and safe-area insets for top-layer modal overlays
    /// (so modals can fill the full window with window safe-area insets without reflowing the page).
    /// Returns `true` when the modal viewport or insets changed and modal overlays were marked dirty.
    pub fn set_modal_viewport(
        &mut self,
        w: f32,
        h: f32,
        top: f32,
        right: f32,
        bottom: f32,
        left: f32,
    ) -> bool {
        self.update_modal_viewport(Some(ModalViewport {
            size: (w, h),
            insets: [top, right, bottom, left],
        }))
    }

    /// Clear the modal viewport and safe-area override so modal overlays fall back to the page viewport.
    /// Returns `true` when a modal viewport override was cleared.
    pub fn clear_modal_viewport(&mut self) -> bool {
        self.update_modal_viewport(None)
    }

    fn update_modal_viewport(&mut self, next: Option<ModalViewport>) -> bool {
        let changed = self.overlays.set_modal_viewport(next);
        if changed {
            self.css.invalidate_modal_resolver();
            unsafe { self.mark_window_layers_dirty() };
        }
        changed
    }

    unsafe fn mark_subtree_dirty_for_modal(&mut self, node: *mut Node) {
        mark_layer_dirty(&mut self.layout, &mut self.layout_state, node);
    }

    /// The stack changed. A layer that moves between the page and the window gets the other
    /// size and insets in the next commit; without a modal viewport both are the same.
    pub(super) unsafe fn place_layers(&mut self) {
        let DocCore { overlays, layout, layout_state, .. } = self;
        let two_sizes = overlays.modal_viewport().is_some();
        let mut moved = false;
        overlays.place_layers(|node| {
            moved = true;
            if two_sizes {
                mark_layer_dirty(layout, layout_state, node);
            }
        });
        if moved {
            self.page_background_changed(page_background::Change::Layer);
        }
    }

    unsafe fn mark_window_layers_dirty(&mut self) {
        let DocCore { overlays, layout, layout_state, .. } = self;
        for entry in overlays.entries.iter().filter(|e| e.in_window) {
            mark_layer_dirty(layout, layout_state, entry.node);
        }
    }

    /// Whether `node` is in a layer of the OS window (see [`TopLayerEntry::in_window`]).
    pub(super) unsafe fn is_in_window_layer(&self, mut node: *const Node) -> bool {
        // The layers of the window are the upper end of the stack. Most pages have none.
        if !self.overlays.entries.last().is_some_and(|e| e.in_window) {
            return false;
        }
        while !node.is_null() {
            if self.overlays.in_window(node) {
                return true;
            }
            node = (*node).parent;
        }
        false
    }

    pub(super) unsafe fn configure_overlay(&mut self, node: *mut Node, before: Option<*mut Node>) {
        if (*node).get_attr("data-bake-level").is_some() {
            let Some(entry) = self.overlays.entries.iter_mut().find(|e| e.node == node) else { return };
            entry.explicit = true;
            entry.is_modal = (*node).get_attr("data-bake-pass").is_none();
            entry.trap = entry.is_modal && (*node).a11y.modal;
            let level = |n: *mut Node| (*n).get_attr("data-bake-level")
                .and_then(|s| s.parse::<f64>().ok()).filter(|x| x.is_finite()).unwrap_or(0.);
            self.overlays.entries.sort_unstable_by(|a,b| level(a.node).total_cmp(&level(b.node))
                .then(a.sequence.cmp(&b.sequence)));
            self.dirty_ranks();
        }
        self.place_layers();
        self.update_focus_scope(before);
    }

    /// A layer that traps the focus remembers which of its own controls had it last.
    pub(super) unsafe fn note_layer_focus(&mut self) {
        let focused = self.input.focused;
        if self.overlays.entries.is_empty() || focused.is_null() {
            return;
        }
        let layer = self.overlays.layer_of(focused);
        if let Some(entry) = self.overlays.entries.iter_mut().find(|e| e.trap && Some(e.node) == layer) {
            entry.last_focus = focused;
        }
    }

    fn update_focus_scope(&mut self, before: Option<*mut Node>) {
        if before == self.overlays.focus_scope() {
            return;
        }
        self.overlays.pending_focus = Some(std::ptr::null_mut());
        self.overlays.pending_from_overlay = false;
        self.overlays.pending_without_keyboard = false;
    }

    pub(super) unsafe fn dirty_ranks(&self) {
        for e in &self.overlays.entries {
            mark_dirty(e.node, DIRTY_VISUAL);
        }
    }

    pub unsafe fn show_modal(&mut self, node: *mut Node) {
        self.show_modal_from(node, std::ptr::null_mut());
    }

    /// A pressed control can be active in the renderer without taking OS keyboard focus.
    pub unsafe fn show_modal_from(&mut self, node: *mut Node, opener: *mut Node) {
        if node.is_null() || (*node).removed {
            return;
        }
        let prev = if self.is_connected(opener) { opener } else { self.input.focused };
        let before = self.overlays.focus_scope();
        self.overlays.show_modal(node, prev, self.keyboard.is_open());
        self.configure_overlay(node, before);
        (*node).element_state = (*node).element_state.union(bake_css::ElementState::MODAL);
        self.mark_subtree_dirty_for_modal(node);
    }

    pub(super) unsafe fn resolve_overlay_focus(&mut self) -> bool {
        let Some(opener) = self.overlays.pending_focus.take() else { return false };
        let from_overlay = std::mem::take(&mut self.overlays.pending_from_overlay);
        let without_keyboard = std::mem::take(&mut self.overlays.pending_without_keyboard);
        let scope = self.overlays.focus_scope();
        let root = scope.unwrap_or(self.root);
        let live = self.overlays.focus_order().unwrap_or_else(|| crate::events::collect_focus_order(root));
        let last = self.overlays.entries.iter().find(|e| e.node == root).map(|e| e.last_focus);
        let first = live.first().copied().filter(|_| scope.is_some() || !from_overlay);
        let target = [Some(opener), last, first].into_iter().flatten()
            .find(|n| live.contains(n)).unwrap_or_default();
        if self.input.focused == target {
            return false;
        }
        let visible = self.shows_script_focus();
        self.input.set_focus(target, visible);
        self.input.keyboard_stays_closed = without_keyboard;
        self.note_layer_focus();
        true
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Whether the focus moves when `closing` goes. It does when it is inside, also when a layer
    /// that closed before in this change gave it to a control in here. It does too when nothing
    /// else has it and `closing` trapped it. Another layer that stays open keeps it.
    unsafe fn focus_leaves_with(&self, closing: *mut Node) -> bool {
        if let Some(next) = self.overlays.pending_focus.filter(|n| !n.is_null()) {
            return contains_node(closing, next);
        }
        let focused = self.input.focused;
        contains_node(closing, focused)
            || self.overlays.focus_scope() == Some(closing) && self.overlays.layer_of(focused).is_none()
    }

    /// Take `node` out of the top layer and give its focus back.
    pub(super) unsafe fn close_layer(&mut self, node: *mut Node) {
        let entry = self.overlays.entries.iter().find(|e| e.node == node).copied();
        let trapped = self.overlays.focus_scope() == Some(node);
        let restore = self.focus_leaves_with(node);
        (*node).element_state = (*node).element_state.without(bake_css::ElementState::MODAL);
        if let Some(entry) = entry {
            let prev_focus = entry.prev_focus;
            self.overlays.hide(node);
            // A layer that was opened from in here has no opener any more. Take that of this one.
            for other in &mut self.overlays.entries {
                if contains_node(node, other.prev_focus) {
                    other.prev_focus = prev_focus;
                    other.keyboard_was_open = entry.keyboard_was_open;
                }
            }
            self.dirty_ranks();
            if restore && entry.explicit {
                self.overlays.pending_focus = Some(prev_focus);
                self.overlays.pending_from_overlay = !entry.is_modal;
                self.overlays.pending_without_keyboard = !entry.keyboard_was_open;
            } else if restore {
                self.restore_modal_focus(prev_focus, entry.keyboard_was_open);
            } else if trapped && self.overlays.pending_focus.is_some_and(|n| n.is_null()) {
                // It opened in this same change and never took the focus.
                self.overlays.pending_focus = None;
            }
        }
        self.place_layers();
        self.page_background_changed(page_background::Change::Layer);
        self.layout_state.invalidate();
    }

    pub unsafe fn hide_overlay(&mut self, node: *mut Node) {
        if node.is_null() {
            return;
        }
        let was_in_window = self.overlays.in_window(node);
        self.close_layer(node);
        if !(*node).removed {
            if was_in_window {
                self.mark_subtree_dirty_for_modal(node);
            } else {
                mark_dirty(node, DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_A11Y);
            }
        }
    }

    /// Dismiss the top layer when it is a modal that the host controls.
    pub unsafe fn request_close(&mut self) -> CloseAction {
        match self.overlays.entries.last().copied() {
            Some(top) if !top.explicit && top.is_modal => {
                self.hide_overlay(top.node);
                CloseAction::DismissNode { node: top.node, restore_focus: top.prev_focus }
            }
            _ => CloseAction::None,
        }
    }

    unsafe fn restore_modal_focus(&mut self, opener: *mut Node, keyboard_was_open: bool) {
        self.overlays.pending_focus = None;
        if self.is_connected(opener) {
            let visible = self.shows_script_focus();
            self.input.set_focus(opener, visible);
            self.input.keyboard_stays_closed = !keyboard_was_open;
            self.note_layer_focus();
        }
    }
}

impl DocCore {
    /// Resolved document root / `body` / `html` background color (ARGB, or 0 if transparent/unset).
    pub unsafe fn root_bg_argb(&self) -> u32 {
        if !self.root.is_null() {
            let bg = (*self.root).computed.background_color;
            if (bg >> 24) != 0 {
                return bg;
            }
        }
        self.css.root_background_argb()
    }

    /// What the page paints behind everything (ARGB, opaque), as Chromium: the root's own
    /// background, else html's or body's, else the `Canvas` color for the root's color-scheme
    /// (white unless the page opts into dark). Hosts paint this behind the page, never a system
    /// color of their own.
    pub unsafe fn canvas_argb(&self) -> u32 {
        match self.root_bg_argb() {
            0 => self.css.canvas_argb(),
            bg => bg,
        }
    }

    /// True when the root scrollport should be locked (root `overflow-y: hidden` or open modal overlay).
    pub unsafe fn root_scroll_locked(&self) -> bool {
        if self.overlays.has_modal() {
            return true;
        }
        !self.root.is_null() && (*self.root).computed.overflow_y == 1
    }

    /// Reserved host query. Explicit layers paint their own background.
    pub fn overlay_backdrop_argb(&self) -> u32 {
        0
    }

    /// True if any modal overlay is currently open in the top layer.
    pub fn has_modal(&self) -> bool {
        self.overlays.has_modal()
    }

    pub(super) unsafe fn hit_test_modal_surface(&self, x: f32, y: f32) -> *mut Node {
        let Some(blocker) = self.overlays.top_blocker() else {
            return std::ptr::null_mut();
        };
        if blocker.explicit {
            // Explicit layers fill the same window. A higher pass-through layer
            // may still own the point, even if it does not own the focus scope.
            hit_test(std::ptr::null_mut(), &self.overlays, x, y)
        } else {
            crate::events::hit_test_subtree_local(blocker.node, x, y, &self.overlays)
        }
    }

    /// Host view pointer of the topmost open modal overlay, or NULL if none.
    pub fn top_modal_view(&self) -> *mut c_void {
        // A window for a lower blocker would cover the pass-through layer above it.
        if self.overlays.entries.last().is_some_and(|e| e.explicit && !e.is_modal) {
            return std::ptr::null_mut();
        }
        let Some(node) = self.overlays.top_modal() else {
            return std::ptr::null_mut();
        };
        unsafe {
            if node.is_null() || (*node).removed {
                return std::ptr::null_mut();
            }
            (*node).view
        }
    }

    /// True if the topmost overlay entry in the top layer is modal.
    pub fn top_overlay_is_modal(&self) -> bool {
        self.overlays
            .entries
            .last()
            .is_some_and(|e| e.is_modal && !e.node.is_null() && unsafe { !(*e.node).removed })
    }

    /// Host view pointer of the topmost/last connected BottomSheet, or NULL if none.
    pub fn open_sheet_view(&self) -> *mut c_void {
        unsafe { self.open_sheet_node().as_ref().map_or(std::ptr::null_mut(), |n| n.view) }
    }

    pub(super) fn open_sheet_node(&self) -> *mut Node {
        if self.root.is_null() {
            return std::ptr::null_mut();
        }
        unsafe fn walk(n: *mut Node, out: &mut *mut Node) {
            if n.is_null() || (*n).removed || (*n).computed.is_hidden() {
                return;
            }
            let node = &*n;
            if node.kind == Tag::Modal
                && node.get_attr("open").is_some()
                && node.get_attr("data-bake-level").is_none()
                && !node.element_state.contains(bake_css::ElementState::MODAL)
                && !node.view.is_null()
            {
                *out = n;
            }
            for &c in &node.children {
                walk(c, out);
            }
        }
        let mut found = std::ptr::null_mut();
        unsafe { walk(self.root, &mut found) };
        found
    }

    /// Host view pointer of the top open overlay, or NULL if none.
    pub unsafe fn top_overlay_view(&self) -> *mut c_void {
        let Some(entry) = self.overlays.entries.last().copied() else {
            return std::ptr::null_mut();
        };
        if entry.node.is_null() || (*entry.node).removed {
            return std::ptr::null_mut();
        }
        (*entry.node).view
    }

    /// Number of live mounted top-layer overlays in back-to-front stack order.
    /// Zero-cost fast path when no overlay is open.
    pub fn overlay_count(&self) -> usize {
        if self.overlays.entries.is_empty() {
            return 0;
        }
        self.overlays
            .entries
            .iter()
            .filter(|entry| unsafe {
                !entry.node.is_null()
                    && !(*entry.node).removed
                    && (*entry.node).computed.display != DISPLAY_NONE
                    && !(*entry.node).view.is_null()
            })
            .count()
    }

    /// Snapshot of the `index`-th live top-layer overlay in exact back-to-front stack order.
    /// Coordinates `(x, y, width, height)` are pixel-snapped in the overlay's target viewport
    /// (`modal_viewport` when `in_window` and active, else the page viewport), independent of
    /// any DOM ancestor offset, scroll, or CSS transform.
    pub fn overlay_entry(&self, index: usize) -> Option<HostOverlayEntry> {
        if self.overlays.entries.is_empty() {
            return None;
        }
        let mut live_idx = 0usize;
        for entry in &self.overlays.entries {
            unsafe {
                if entry.node.is_null()
                    || (*entry.node).removed
                    || (*entry.node).computed.display == DISPLAY_NONE
                    || (*entry.node).view.is_null()
                {
                    continue;
                }
                if live_idx == index {
                    let n = &*entry.node;
                    let sf = n.applied.snapped_frame.or(n.applied.frame).unwrap_or_default();
                    let (x, y) = self.snapped_origin(entry.node);
                    return Some(HostOverlayEntry {
                        view: n.view,
                        x,
                        y,
                        width: sf.w,
                        height: sf.h,
                        is_modal: u8::from(entry.is_modal),
                        explicit_layer: u8::from(entry.explicit),
                        trap_focus: u8::from(entry.trap),
                        in_window: u8::from(entry.in_window),
                    });
                }
                live_idx += 1;
            }
        }
        None
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Dismiss an uncontrolled host modal.
    pub unsafe fn dismiss_top_overlay(&mut self) -> bool {
        self.request_close() != CloseAction::None
    }
}
