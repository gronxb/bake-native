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
    /// `1` when core lays out and hosts this entry in the OS modal window (`modal_viewport`),
    /// `0` when it stays scoped to the root's page area.
    pub in_window: u8,
}

impl DocCore {
    pub fn modal_viewport(&self) -> Option<(f32, f32)> {
        self.overlays.modal_viewport().map(|vp| vp.size)
    }

    pub fn sheet_viewport(&self) -> Option<(f32, f32)> {
        self.overlays.sheet_viewport().map(|vp| vp.size)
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

    /// Set a separate presentation viewport and safe-area insets for an OS-presented native
    /// `<BottomSheet>` (`<dialog open>`), independent of `modal_viewport` so opening a `<Modal>`
    /// from inside a sheet never shrinks the sheet back to an embedded card's width.
    pub fn set_sheet_viewport(
        &mut self,
        w: f32,
        h: f32,
        top: f32,
        right: f32,
        bottom: f32,
        left: f32,
    ) -> bool {
        self.update_sheet_viewport(Some(ModalViewport {
            size: (w, h),
            insets: [top, right, bottom, left],
        }))
    }

    /// Clear the native sheet viewport override so a closed sheet falls back to the page viewport.
    pub fn clear_sheet_viewport(&mut self) -> bool {
        self.update_sheet_viewport(None)
    }

    fn update_modal_viewport(&mut self, next: Option<ModalViewport>) -> bool {
        let changed = self.overlays.set_modal_viewport(next);
        if changed {
            self.css.invalidate_modal_resolver();
            unsafe { self.mark_modal_overlays_dirty() };
        }
        changed
    }

    fn update_sheet_viewport(&mut self, next: Option<ModalViewport>) -> bool {
        let changed = self.overlays.set_sheet_viewport(next);
        if changed {
            self.css.invalidate_sheet_resolver();
            unsafe { self.mark_sheet_overlays_dirty() };
        }
        changed
    }

    unsafe fn mark_subtree_dirty_for_modal(&mut self, node: *mut Node) {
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
        walk(node, &mut self.layout);
        mark_dirty(node, BITS);
        self.layout_state.invalidate();
    }

    unsafe fn mark_modal_overlays_dirty(&mut self) {
        let targets: Vec<*mut Node> = self
            .overlays
            .entries
            .iter()
            .filter(|e| !e.node.is_null() && !(*e.node).removed && self.overlays.is_window_layer(e.node))
            .map(|e| e.node)
            .collect();
        for node in targets {
            self.mark_subtree_dirty_for_modal(node);
        }
    }

    unsafe fn mark_sheet_overlays_dirty(&mut self) {
        if self.open_sheets.is_empty() {
            return;
        }
        let targets = self.open_sheets.clone();
        for node in targets {
            if !node.is_null() && !(*node).removed {
                self.mark_subtree_dirty_for_modal(node);
            }
        }
    }

    /// Single predicate for whether `node` is an open native `<BottomSheet>` candidate
    /// (`<dialog open>` without `data-bake-level` and not promoted to top-layer `MODAL`).
    #[inline]
    pub(super) unsafe fn is_sheet_candidate(node: *const Node) -> bool {
        if node.is_null() || (*node).removed {
            return false;
        }
        let n = &*node;
        n.kind == Tag::Modal
            && n.get_attr("open").is_some()
            && n.get_attr("data-bake-level").is_none()
            && !n.element_state.contains(bake_css::ElementState::MODAL)
    }

    /// Incrementally maintain `self.open_sheets` whenever `open`, `data-bake-level`, or
    /// `ElementState::MODAL` changes on a `Tag::Modal` node.
    pub(super) unsafe fn sync_open_sheet_candidate(&mut self, node: *mut Node) {
        if node.is_null() || (*node).kind != Tag::Modal {
            return;
        }
        let candidate = Self::is_sheet_candidate(node);
        let pos = self.open_sheets.iter().position(|&n| n == node);
        match (candidate, pos) {
            (true, None) => {
                self.open_sheets.push(node);
                if self.overlays.sheet_viewport().is_some() {
                    self.mark_subtree_dirty_for_modal(node);
                }
            }
            (false, Some(idx)) => {
                self.open_sheets.remove(idx);
                if !(*node).removed && self.overlays.sheet_viewport().is_some() {
                    self.mark_subtree_dirty_for_modal(node);
                }
            }
            _ => {}
        }
    }

    /// O(1) lookup of the active tracked native `<BottomSheet>` (zero tree walk when no sheet
    /// is open).
    #[inline]
    pub(super) unsafe fn tracked_open_sheet(
        &self,
        require_view: bool,
        exclude_fixed: bool,
    ) -> *mut Node {
        if self.open_sheets.is_empty() {
            return std::ptr::null_mut();
        }
        for &n in self.open_sheets.iter().rev() {
            if Self::is_sheet_candidate(n)
                && !(*n).computed.is_hidden()
                && (!require_view || !(*n).view.is_null())
                && (!exclude_fixed || (*n).computed.position != POSITION_FIXED)
                && self.is_connected(n)
            {
                return n;
            }
        }
        std::ptr::null_mut()
    }

    /// True when `node` is an open native OS-presented `<BottomSheet>` (`<dialog open>` without
    /// `showModal()`, `data-bake-level`, or `position: fixed`).
    #[inline]
    pub(super) unsafe fn is_open_native_sheet(&self, node: *const Node) -> bool {
        if self.open_sheets.is_empty() {
            return false;
        }
        Self::is_sheet_candidate(node)
            && !(*node).computed.is_hidden()
            && (*node).computed.position != POSITION_FIXED
    }

    /// Viewport slot introduced directly by `node` itself (if any).
    #[inline]
    pub(super) unsafe fn viewport_slot_for_node(&self, node: *const Node) -> ViewportSlot {
        if self.overlays.is_window_layer(node) {
            ViewportSlot::Modal
        } else if self.is_open_native_sheet(node) {
            ViewportSlot::Sheet
        } else {
            ViewportSlot::Page
        }
    }

    /// Active viewport slot for `node` or its nearest window-layer / native-sheet ancestor.
    /// Checking the nearest ancestor ensures a `<Modal>` opened from inside a `<BottomSheet>`
    /// resolves against `modal_viewport` while the sheet and its own children keep `sheet_viewport`.
    pub(super) unsafe fn effective_viewport_slot(&self, mut node: *const Node) -> ViewportSlot {
        if self.overlays.entries.is_empty() && self.open_sheets.is_empty() {
            return ViewportSlot::Page;
        }
        while !node.is_null() {
            let slot = self.viewport_slot_for_node(node);
            if slot != ViewportSlot::Page {
                return slot;
            }
            node = (*node).parent;
        }
        ViewportSlot::Page
    }

    /// Active viewport override `(size, insets)` for `slot`, if configured by the host.
    #[inline]
    pub(super) fn viewport_override_for(&self, slot: ViewportSlot) -> Option<ModalViewport> {
        match slot {
            ViewportSlot::Page => None,
            ViewportSlot::Modal => self.overlays.modal_viewport(),
            ViewportSlot::Sheet => self.overlays.sheet_viewport(),
        }
    }

    pub(super) unsafe fn dirty_window_scope_changes(&mut self, prev_window_nodes: &[*mut Node]) {
        let mut to_dirty: Vec<*mut Node> = Vec::new();
        for &node in prev_window_nodes {
            if !node.is_null() && !(*node).removed && !self.overlays.is_window_layer(node) {
                to_dirty.push(node);
            }
        }
        for e in &self.overlays.entries {
            if !e.node.is_null()
                && !(*e.node).removed
                && self.overlays.is_window_layer(e.node)
                && !prev_window_nodes.contains(&e.node)
            {
                to_dirty.push(e.node);
            }
        }
        for node in to_dirty {
            self.mark_subtree_dirty_for_modal(node);
        }
    }

    pub(super) fn snapshot_window_layer_nodes(&self) -> Vec<*mut Node> {
        self.overlays
            .entries
            .iter()
            .filter(|e| !e.node.is_null() && self.overlays.is_window_layer(e.node))
            .map(|e| e.node)
            .collect()
    }

    pub(super) unsafe fn configure_overlay(&mut self, node: *mut Node, before: Option<*mut Node>) {
        let prev_window = self.snapshot_window_layer_nodes();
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
        self.dirty_window_scope_changes(&prev_window);
        self.update_focus_scope(before);
    }

    fn update_focus_scope(&mut self, before: Option<*mut Node>) {
        if before == self.overlays.focus_scope() {
            return;
        }
        let focused = self.input.focused;
        if let Some(old) = self.overlays.entries.iter_mut().find(|e| Some(e.node) == before) {
            old.last_focus = focused;
        }
        self.overlays.pending_focus = Some(std::ptr::null_mut());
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
        self.overlays.show_modal(node, prev);
        self.configure_overlay(node, before);
        (*node).element_state = (*node).element_state.union(bake_css::ElementState::MODAL);
        self.sync_open_sheet_candidate(node);
        self.mark_subtree_dirty_for_modal(node);
    }

    pub(super) unsafe fn resolve_overlay_focus(&mut self) -> bool {
        let Some(opener) = self.overlays.pending_focus.take() else { return false };
        let root = self.overlays.focus_scope().unwrap_or(self.root);
        let live = crate::events::collect_focus_order(root);
        let last = self.overlays.entries.iter().find(|e| e.node == root).map(|e| e.last_focus);
        let target = [Some(opener), last, live.first().copied()].into_iter().flatten()
            .find(|n| live.contains(n)).unwrap_or_default();
        if self.input.focused == target {
            return false;
        }
        self.input.set_focus(target, false);
        true
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub unsafe fn hide_overlay(&mut self, node: *mut Node) {
        if node.is_null() {
            return;
        }
        let prev_window = self.snapshot_window_layer_nodes();
        let was_window = self.overlays.is_window_layer(node);
        let explicit = self.overlays.entries.iter().any(|e| e.node == node && e.explicit);
        let restore = self.overlays.focus_scope() == Some(node);
        if let Some(prev_focus) = self.overlays.hide(node) {
            self.dirty_ranks();
            if explicit {
                if restore { self.overlays.pending_focus = Some(prev_focus); }
            } else if restore {
                self.restore_modal_focus(prev_focus);
            }
        }
        self.dirty_window_scope_changes(&prev_window);
        self.layout_state.invalidate();
        if !(*node).removed {
            (*node).element_state = (*node)
                .element_state
                .without(bake_css::ElementState::MODAL);
            self.sync_open_sheet_candidate(node);
            if was_window {
                self.mark_subtree_dirty_for_modal(node);
            } else {
                mark_dirty(node, DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_A11Y);
            }
        }
    }

    pub unsafe fn request_close(&mut self) -> CloseAction {
        let prev_window = self.snapshot_window_layer_nodes();
        let was_window = self.overlays.entries.last().is_some_and(|e| self.overlays.is_window_layer(e.node));
        let action = self.overlays.request_close();
        if let CloseAction::DismissNode { node, restore_focus } = action {
            self.dirty_window_scope_changes(&prev_window);
            self.layout_state.invalidate();
            if !node.is_null() && !(*node).removed {
                (*node).element_state = (*node)
                    .element_state
                        .without(bake_css::ElementState::MODAL);
                self.sync_open_sheet_candidate(node);
                if was_window {
                    self.mark_subtree_dirty_for_modal(node);
                } else {
                    mark_dirty(node, DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_A11Y);
                }
            }
            self.restore_modal_focus(restore_focus);
        }
        action
    }

    unsafe fn restore_modal_focus(&mut self, opener: *mut Node) {
        self.overlays.pending_focus = None;
        if self.is_connected(opener) {
            self.input.set_focus(opener, false);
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
        let has_above_blocker = self
            .overlays
            .entries
            .last()
            .is_some_and(|e| e.node != blocker.node);
        if blocker.explicit || has_above_blocker {
            // Window-scoped layers fill the same OS window. A higher pass-through layer
            // may still own the point, even if it does not own the focus scope.
            hit_test(std::ptr::null_mut(), &self.overlays, x, y)
        } else {
            crate::events::hit_test_subtree_local(blocker.node, x, y, &self.overlays)
        }
    }

    /// Host view pointer of the topmost open modal overlay, or NULL if none.
    /// Remains non-null when a pass-through `<Overlay>` sits above a `<Modal>` so hosts keep
    /// the modal and any higher overlays in the OS modal window in core stack order.
    pub fn top_modal_view(&self) -> *mut c_void {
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
        unsafe { self.tracked_open_sheet(true, false) }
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
    /// (`modal_viewport` when `is_modal` and active, else the page viewport), independent of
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
                    let (x, y) = n.applied.snapped_origin;
                    let in_window = self.overlays.is_window_layer(entry.node);
                    return Some(HostOverlayEntry {
                        view: n.view,
                        x,
                        y,
                        width: sf.w,
                        height: sf.h,
                        is_modal: u8::from(entry.is_modal),
                        explicit_layer: u8::from(entry.explicit),
                        trap_focus: u8::from(entry.trap),
                        in_window: u8::from(in_window),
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
        let Some(top) = self.overlays.entries.last().copied() else {
            return false;
        };
        if top.explicit || !top.is_modal {
            return false;
        }
        self.hide_overlay(top.node);
        true
    }
}
