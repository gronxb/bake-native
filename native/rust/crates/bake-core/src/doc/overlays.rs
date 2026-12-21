use super::*;

impl DocCore {
    pub fn modal_viewport(&self) -> Option<(f32, f32)> {
        self.overlays.modal_viewport().map(|vp| vp.size)
    }

    /// Set a separate window viewport and safe-area insets for top-layer modal overlays
    /// (so modals can fill the full window with window safe-area insets without reflowing the page).
    pub fn set_modal_viewport(
        &mut self,
        w: f32,
        h: f32,
        top: f32,
        right: f32,
        bottom: f32,
        left: f32,
    ) {
        self.update_modal_viewport(Some(ModalViewport {
            size: (w, h),
            insets: [top, right, bottom, left],
        }));
    }

    /// Clear the modal viewport and safe-area override so modal overlays fall back to the page viewport.
    pub fn clear_modal_viewport(&mut self) {
        self.update_modal_viewport(None);
    }

    fn update_modal_viewport(&mut self, next: Option<ModalViewport>) {
        if self.overlays.set_modal_viewport(next) {
            self.css.invalidate_modal_resolver();
            unsafe { self.mark_modal_overlays_dirty() };
        }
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
        let modals: Vec<*mut Node> = self
            .overlays
            .entries
            .iter()
            .filter(|e| e.is_modal && !e.node.is_null() && !(*e.node).removed)
            .map(|e| e.node)
            .collect();
        for node in modals {
            self.mark_subtree_dirty_for_modal(node);
        }
    }

    pub(super) unsafe fn is_in_modal_subtree(&self, mut node: *const Node) -> bool {
        while !node.is_null() {
            if self.overlays.is_modal(node) {
                return true;
            }
            node = (*node).parent;
        }
        false
    }

    pub unsafe fn show_popover(&mut self, node: *mut Node, light_dismiss: bool) {
        self.show_popover_from(node, light_dismiss, std::ptr::null_mut());
    }

    /// `showPopover({ source })`: `source` (null: none) is the element that showed the popover,
    /// which a light dismiss treats as part of it.
    pub unsafe fn show_popover_from(&mut self, node: *mut Node, light_dismiss: bool, source: *mut Node) {
        if node.is_null() || (*node).removed {
            return;
        }
        let source = if source.is_null() || (*source).removed || (*source).doc != (*node).doc {
            std::ptr::null_mut()
        } else {
            source
        };
        let prev = self.input.focused;
        self.overlays.show_popover(node, light_dismiss, prev, source);
        (*node).element_state = (*node).element_state.union(bake_css::ElementState::POPOVER_OPEN);
        self.layout_state.invalidate();
        mark_dirty(node, DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_A11Y);
    }

    pub(super) unsafe fn configure_overlay(&mut self, node: *mut Node, before: Option<*mut Node>) {
        if (*node).get_attr("data-bake-level").is_none() { return; }
        let Some(entry) = self.overlays.entries.iter_mut().find(|e| e.node == node) else { return };
        entry.explicit = true;
        entry.is_modal = (*node).get_attr("data-bake-pass").is_none();
        entry.trap = entry.is_modal && (*node).a11y.modal;
        let level = |n: *mut Node| (*n).get_attr("data-bake-level")
            .and_then(|s| s.parse::<f64>().ok()).filter(|x| x.is_finite()).unwrap_or(0.);
        self.overlays.entries.sort_unstable_by(|a,b| level(a.node).total_cmp(&level(b.node))
            .then(a.sequence.cmp(&b.sequence)));
        let after = self.overlays.focus_scope();
        if before != after {
            let focused = self.input.focused;
            if let Some(old) = self.overlays.entries.iter_mut().find(|e| Some(e.node) == before) {
                old.last_focus = focused;
            }
            self.overlays.pending_focus = Some(std::ptr::null_mut());
        }
        self.dirty_ranks();
    }

    pub(super) unsafe fn dirty_ranks(&self) {
        for e in &self.overlays.entries {
            mark_dirty(e.node, DIRTY_VISUAL);
        }
    }

    pub unsafe fn show_modal(&mut self, node: *mut Node) {
        if node.is_null() || (*node).removed {
            return;
        }
        let prev = self.input.focused;
        let before = self.overlays.focus_scope();
        self.overlays.show_modal(node, prev);
        self.configure_overlay(node, before);
        (*node).element_state = (*node).element_state.union(bake_css::ElementState::MODAL);
        self.mark_subtree_dirty_for_modal(node);
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub(super) unsafe fn sync_overlay_focus(&mut self) {
        let Some(opener) = self.overlays.pending_focus.take() else { return };
        let root = self.overlays.focus_scope().unwrap_or(self.root);
        let live = crate::events::collect_focus_order(root);
        let last = self.overlays.entries.iter().find(|e| e.node == root).map(|e| e.last_focus);
        let target = [Some(opener), last, live.first().copied()].into_iter().flatten()
            .find(|n| live.contains(n)).unwrap_or_default();
        self.focus_node(target, false);
    }

    pub unsafe fn hide_overlay(&mut self, node: *mut Node) {
        if node.is_null() {
            return;
        }
        let was_modal = self.overlays.is_modal(node);
        let explicit = self.overlays.entries.iter().any(|e| e.node == node && e.explicit);
        let restore = self.overlays.focus_scope() == Some(node);
        if let Some(prev_focus) = self.overlays.hide(node) {
            self.dirty_ranks();
            if explicit {
                if restore { self.overlays.pending_focus = Some(prev_focus); }
            } else if self.is_connected(prev_focus) {
                self.focus_node(prev_focus, false);
            }
        }
        self.layout_state.invalidate();
        if !(*node).removed {
            (*node).element_state = (*node)
                .element_state
                .without(bake_css::ElementState::POPOVER_OPEN)
                .without(bake_css::ElementState::MODAL);
            if was_modal {
                self.mark_subtree_dirty_for_modal(node);
            } else {
                mark_dirty(node, DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_A11Y);
            }
        }
    }

    pub unsafe fn request_close(&mut self) -> CloseAction {
        let was_modal = self.overlays.entries.last().is_some_and(|e| e.is_modal);
        let action = self.overlays.request_close();
        if let CloseAction::DismissNode { node, restore_focus } = action {
            self.layout_state.invalidate();
            if !node.is_null() && !(*node).removed {
                (*node).element_state = (*node)
                    .element_state
                    .without(bake_css::ElementState::POPOVER_OPEN)
                    .without(bake_css::ElementState::MODAL);
                if was_modal {
                    self.mark_subtree_dirty_for_modal(node);
                } else {
                    mark_dirty(node, DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_A11Y);
                }
            }
            if self.is_connected(restore_focus) {
                self.focus_node(restore_focus, false);
            }
        }
        action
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

    /// Resolved `::backdrop` ARGB color for the top open overlay (0 if none).
    pub unsafe fn overlay_backdrop_argb(&self) -> u32 {
        match self.overlays.entries.last() {
            Some(entry) if entry.explicit => 0,
            Some(entry) => self.backdrop_argb(entry.node, entry.is_modal),
            None => 0,
        }
    }

    /// Modals have a transparent backdrop unless explicitly styled.
    pub unsafe fn backdrop_argb(&self, node: *mut Node, _is_modal: bool) -> u32 {
        if node.is_null() || (*node).removed {
            return 0;
        }
        if let Some(bg) = self.css.resolve_pseudo_bg_argb(node, bake_css::PseudoElement::Backdrop) {
            return bg;
        }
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

    /// Host view pointer of the topmost/last connected non-modal `<dialog open>` sheet, or NULL if none.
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

    /// The popover a press on `hit` (null: on nothing) light-dismisses, if any
    /// (`OverlayStack::light_dismiss_target` over this document's tree).
    pub unsafe fn light_dismiss_target(&self, hit: *const Node) -> Option<*mut Node> {
        self.overlays.light_dismiss_target(hit, |mut node, ancestor| {
            while !node.is_null() {
                if node == ancestor {
                    return true;
                }
                node = (*node).parent;
            }
            false
        })
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Dismiss the top open overlay if it is light-dismissable or modal. Returns `true` if dismissed.
    pub unsafe fn dismiss_top_overlay(&mut self) -> bool {
        let Some(top) = self.overlays.entries.last().copied() else {
            return false;
        };
        if top.explicit || (!top.light_dismiss && !top.is_modal) {
            return false;
        }
        self.hide_overlay(top.node);
        true
    }
}
