use super::*;

impl DocCore {
    /// Whether at least one connected `role="banner"` node is currently visible.
    /// Maintained incrementally on banner add, remove, role change, and visibility transitions.
    #[inline]
    pub fn has_visible_banner(&self) -> bool {
        self.has_visible_banner
    }

    pub(super) unsafe fn sync_banner_role(&mut self, node: *mut Node, is_banner: bool) {
        if is_banner {
            if !self.banners.contains(&node) {
                self.banners.push(node);
            }
        } else if let Some(pos) = self.banners.iter().position(|&b| b == node) {
            self.banners.swap_remove(pos);
        }
        self.recompute_visible_banner();
    }

    pub(super) unsafe fn recompute_visible_banner(&mut self) {
        let root = self.root;
        self.has_visible_banner = self.banners.iter().any(|&node| {
            if node.is_null()
                || (*node).removed
                || (*node).a11y.role_override != Some(AxRole::Banner)
                || (*node).computed.is_hidden()
            {
                return false;
            }
            if node == root {
                return true;
            }
            let mut cur = (*node).parent;
            while !cur.is_null() {
                if (*cur).removed || (!(*cur).is_root && (*cur).computed.display == DISPLAY_NONE) {
                    return false;
                }
                if cur == root {
                    return true;
                }
                cur = (*cur).parent;
            }
            false
        });
    }

    unsafe fn clear_node_references(&mut self, node: *mut Node) {
        if (*node).a11y.role_override == Some(AxRole::Banner) {
            self.sync_banner_role(node, false);
        }
        self.overlays.remove_node(node);
        self.place_layers();
        self.input.clear_node(node);
        self.motion.remove_node(node);
        if !self.parked.is_empty() {
            self.parked.retain(|&(moved, _)| moved != node);
        }
        self.keyboard.remove(node);
        self.forget_scroll_wish(node);
        self.forget_refresh(node);
        self.child_changes.forget(node);
        self.glasses.forget(node);
        self.references.forget_node(node);
    }

    /// Link a new child or finish a move after detaching its old view.
    ///
    /// # Safety
    /// All nodes must belong to this document. The child must be unlinked
    /// and must not be an ancestor of the parent.
    pub unsafe fn link_child(&mut self, parent: *mut Node, child: *mut Node, before: *mut Node) {
        if !(*child).attached_to_tree {
            (*child).refs.fetch_add(1, Ordering::Relaxed);
            (*child).attached_to_tree = true;
        }
        if !(*child).parent.is_null() {
            self.page_box_changed(child, page_background::Change::Moved);
        }
        (*child).parent = parent;
        let children = &(*parent).children;
        let index = if before.is_null() {
            // Appends precede the generated ::after box.
            children.len() - usize::from(children.last().is_some_and(|&c| {
                (*c).generated == Some(crate::node::GeneratedKind::After)
            }))
        } else {
            children.iter().position(|&c| c == before).unwrap_or(children.len())
        };
        let after = children.len() - index;
        self.note_child_change(parent, index, after);
        (*parent).children.insert(index, child);

        self.layout_state.invalidate();
        mark_dirty(child, DIRTY_INHERIT | DIRTY_LAYOUT);
        mark_dirty(parent, DIRTY_CHILDREN | DIRTY_LAYOUT);
        self.rename_by_moved(child, false);
        if !self.banners.is_empty() {
            self.recompute_visible_banner();
        }
    }

    /// Create a new JS-owned node. Root is reserved for the document and returns null.
    pub unsafe fn create_node(&mut self, kind: Tag) -> *mut Node {
        self.create_node_internal(kind, 1, false)
    }

    /// Create a baked tree-owned node. Root is reserved for the document and returns null.
    pub unsafe fn create_baked_node(&mut self, kind: Tag) -> *mut Node {
        self.create_node_internal(kind, 1, true)
    }

    /// Create a CustomView node with a registered `CustomViewTypeId`.
    pub unsafe fn create_custom_node(&mut self, type_id: CustomViewTypeId) -> *mut Node {
        let ptr = self.create_node(Tag::Custom);
        self.set_custom_type(ptr, type_id);
        ptr
    }

    unsafe fn create_node_internal(
        &mut self,
        kind: Tag,
        initial_refs: u32,
        attached_to_tree: bool,
    ) -> *mut Node {
        if kind == Tag::Root {
            return std::ptr::null_mut();
        }
        // Preserve the whole document pointer for host-emitting legacy node APIs.
        let doc_ptr = (*self.root).doc;
        let placeholder_id = self.layout.create(std::ptr::null_mut());
        let mut node = Box::new(Node::new(
            doc_ptr,
            self.release_queue.clone(),
            kind,
            false,
            placeholder_id,
            initial_refs,
            attached_to_tree,
        ));
        let control = match kind {
            Tag::Switch => Some(ControlKind::Toggle),
            Tag::Slider => Some(ControlKind::Slider),
            Tag::ActivityIndicator => Some(ControlKind::Spinner),
            Tag::TextInput => Some(ControlKind::TextInput),
            _ => None,
        };
        node.control = control.map(|kind| ControlState { kind, ..Default::default() });
        if kind == Tag::Svg {
            node.custom = Some(CustomViewData { type_id: CUSTOM_TYPE_SVG, ..Default::default() });
        }

        let ptr = Box::into_raw(node);
        self.layout.remove(placeholder_id);
        (*ptr).layout_id = self.layout.create(ptr);
        self.nodes.insert(ptr);
        self.live_nodes += 1;
        self.layout_state.invalidate();
        ptr
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub(super) unsafe fn detach_view(&mut self, node: *mut Node) -> u32 {
        // Every node of a removed subtree comes here, and nearly always no view waits for a place.
        let calls = if self.parked.is_empty() { 0 } else { self.vacate(node) + self.detach_parked_view(node) };
        let n = &mut *node;
        if !n.view_attached {
            return calls;
        }
        let parent = n.applied.lifted.map_or(n.parent, |(p, _)| p);
        n.view_attached = false;
        n.reordered = false;
        n.applied.lifted = None;
        if self.host.supports(|h| h.remove_child.is_some()) {
            if !parent.is_null() && !(*parent).view.is_null() && !n.view.is_null() {
                self.host.remove_child(H::view_from_raw((*parent).view), H::view_from_raw(n.view));
                return calls + 1;
            }
        }
        calls
    }

    pub unsafe fn insert_node(&mut self, parent: *mut Node, child: *mut Node, before: *mut Node) {
        if parent.is_null() || child.is_null() || (*parent).removed || (*child).removed {
            return;
        }
        let old_parent = (*child).parent;
        // A move of the pressed subtree changes the :active ancestors. Drop the old chain
        // before unlinking and rebuild it against the new parent below.
        let active = self.input.active;
        let move_active = old_parent != parent
            && !active.is_null()
            && (*child).element_state.contains(bake_css::ElementState::ACTIVE);
        if move_active {
            self.input.set_active(std::ptr::null_mut());
        }
        if !old_parent.is_null() {
            self.forget_moved_press(child);
            // While the old parent has the child: without one, a text that hears a press is no label any more.
            self.rename_by_moved(child, old_parent != parent);
            if old_parent != parent {
                inline_text::forget_in_texts(old_parent, Some(child), parent);
            }
            if let Some(pos) = (*old_parent).children.iter().position(|&c| c == child) {
                self.note_child_change(old_parent, pos, (*old_parent).children.len() - pos - 1);
                (*old_parent).children.remove(pos);
            }
            if old_parent != parent {
                self.restyle_moved(child);
                (*child).list_slot_binding = crate::node::ListSlotBinding::Default;
            }
            // As the DOM's `moveBefore`: a move keeps the state of the view. A new order under the
            // same parent is a reorder. For another one the view waits where it is.
            if (old_parent != parent || !self.reorder_view(child)) && !self.park_view(child) {
                self.detach_view(child);
            }
            self.reorder_lifted_descendants(child, old_parent == parent);
            mark_dirty(old_parent, DIRTY_CHILDREN | DIRTY_LAYOUT);
        }

        self.link_child(parent, child, before);
        if move_active {
            self.input.set_active(active);
        }
    }

    pub unsafe fn remove_node(&mut self, parent: *mut Node, child: *mut Node) {
        if parent.is_null() || child.is_null() {
            return;
        }
        inline_text::forget_in_texts(parent, Some(child), std::ptr::null_mut());
        if let Some(pos) = (*parent).children.iter().position(|&c| c == child) {
            self.note_child_change(parent, pos, (*parent).children.len() - pos - 1);
            (*parent).children.remove(pos);
        }
        self.page_box_changed(child, page_background::Change::Removed);
        self.detach_view(child);
        self.rename_by_moved(child, true);
        self.detach_subtree(child);
        self.layout_state.invalidate();
        mark_dirty(parent, DIRTY_CHILDREN | DIRTY_LAYOUT);
    }

    pub unsafe fn clear_children(&mut self, parent: *mut Node) {
        if parent.is_null() {
            return;
        }
        self.note_child_change(parent, 0, 0);
        inline_text::forget_in_texts(parent, None, std::ptr::null_mut());
        let children: Vec<*mut Node> = std::mem::take(&mut (*parent).children);
        self.rename_by_cleared(&children);
        for child in children {
            self.page_box_changed(child, page_background::Change::Cleared);
            self.detach_view(child);
            self.detach_subtree(child);
        }
        self.layout_state.invalidate();
        // The styles of the root bring back what the page paints itself.
        let own = if (*parent).is_root { DIRTY_STYLE } else { 0 };
        mark_dirty(parent, DIRTY_CHILDREN | DIRTY_LAYOUT | own);
    }

    pub(super) unsafe fn detach_subtree(&mut self, node: *mut Node) {
        // Before the children go: they say whether the focus was in this layer.
        if (*node).kind == Tag::Modal && self.overlays.entries.iter().any(|e| e.node == node && e.explicit) {
            self.close_layer(node);
        }
        // A text that the app keeps outlives what was in it. The texts around `node` forgot all of this when it left them.
        inline_text::forget_all(node);
        let children: Vec<*mut Node> = std::mem::take(&mut (*node).children);
        for c in children {
            self.detach_view(c);
            self.detach_subtree(c);
        }
        self.clear_node_references(node);
        (*node).list_slot_binding = crate::node::ListSlotBinding::Default;

        (*node).parent = std::ptr::null_mut();
        (*node).removed = true;
        if !(*node).view.is_null() {
            self.host.release_view(H::view_from_raw((*node).view));
            (*node).view = std::ptr::null_mut();
            (*node).view_attached = false;
        }
        if (*node).attached_to_tree {
            (*node).attached_to_tree = false;
            let prev = (*node).refs.fetch_sub(1, Ordering::AcqRel);
            if prev == 1 {
                self.free_node_main_thread(node);
            } else {
                self.removed_since_trim = true;
            }
        }
    }
}

impl Doc {
    pub unsafe fn retain_node(node: *mut Node) {
        if !node.is_null() {
            (*node).refs.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Thread-safe async release called from Hermes NativeState destructor (may run on any thread).
    /// Never touches the tree or host views directly.
    pub unsafe fn release_node_async(node: *mut Node) {
        if node.is_null() {
            return;
        }
        let prev = (*node).refs.fetch_sub(1, Ordering::AcqRel);
        if prev == 1 {
            let mut queue = (*node).release_queue.lock().unwrap_or_else(|e| e.into_inner());
            if queue.closed {
                // Teardown has already released all host resources and tree links.
                // Drop the guard before destroying the node's last queue handle.
                drop(queue);
                drop(Box::from_raw(node));
            } else {
                let wake = if queue.items.is_empty() { queue.wake } else { None };
                queue.items.push(ReleasePtr(node));
                drop(queue);
                if let Some(wake) = wake {
                    (wake.call)(wake.ctx);
                }
            }
        }
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub unsafe fn drain_release_queue(&mut self) -> u32 {
        let items: Vec<ReleasePtr> = match self.release_queue.lock() {
            Ok(mut q) => {
                // The app goes on and commits again: a commit drains, so nobody has to be woken.
                if self.removed_since_trim {
                    q.wake = None;
                }
                std::mem::take(&mut q.items)
            }
            Err(_) => return 0,
        };
        let mut freed = 0u32;
        for ReleasePtr(ptr) in items {
            if !ptr.is_null()
                && crate::node_release::can_reclaim_queued(
                    (*ptr).is_root,
                    (*ptr).attached_to_tree,
                    (*ptr).refs.load(Ordering::Acquire) != 0,
                )
            {
                self.free_node_main_thread(ptr);
                freed += 1;
            }
        }
        freed
    }

    unsafe fn free_node_main_thread(&mut self, node: *mut Node) {
        // JS can release an unmounted parent while keeping its children alive. They go first: what asks a parent for its
        // new name would put this node back into the lists that the next line takes it out of.
        if !(*node).children.is_empty() {
            self.clear_children(node);
        }
        // Never-mounted handles reach the release queue without a tree detach.
        if !(*node).removed {
            self.clear_node_references(node);
        }
        #[cfg(debug_assertions)]
        self.references.check_freed(node);
        debug_assert!((*node).renamed == 0, "a freed node is still in the list of this restyle");
        if !(*node).view.is_null() {
            self.host.release_view(H::view_from_raw((*node).view));
            (*node).view = std::ptr::null_mut();
        }
        self.nodes.remove(&node);
        if (*node).page_box().is_none() {
            self.layout.remove((*node).layout_id);
        }
        self.live_nodes = self.live_nodes.saturating_sub(1);
        drop(Box::from_raw(node));
    }
}

impl<H: NativeHostConfig> Drop for Doc<H> {
    fn drop(&mut self) {
        unsafe {
            // Clear every back-pointer before the first detach callback. A tree
            // walk alone would miss handles removed earlier or never mounted.
            for &node in &self.nodes {
                (*node).doc = std::ptr::null_mut();
            }
            let root = self.root;
            if !root.is_null() {
                (*root).doc = std::ptr::null_mut();
                self.clear_children(root);
                self.root = std::ptr::null_mut();
                self.layout.remove((*root).layout_id);
                (*root).view = std::ptr::null_mut();
                (*root).view_attached = false;
                (*root).attached_to_tree = false;
                (*root).removed = true;
                if (*root).refs.fetch_sub(1, Ordering::AcqRel) == 1 {
                    drop(Box::from_raw(root));
                }
            }

            // An unmounted parent may itself own a subtree.
            let detached: Vec<_> = self.nodes.iter().copied()
                .filter(|&n| (*n).parent.is_null() && !(*n).removed)
                .collect();
            for node in detached {
                self.detach_subtree(node);
            }
            if self.host.has_pending_commit() {
                self.host.on_commit_end();
            }

            // Serialize the last drain with finalizers. A final release either
            // reached this batch or sees a closed queue and reclaims its own node.
            let pending = {
                let mut q = self.release_queue.lock().unwrap_or_else(|e| e.into_inner());
                q.closed = true;
                std::mem::take(&mut q.items)
            };
            for ReleasePtr(node) in pending {
                drop(Box::from_raw(node));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_nodes_need_no_host_until_commit() {
        let mut doc = Doc::new_with_host(bake_host::MockHostConfig::new(), bake_host::MockHostConfig::ROOT_ID);
        let owner = std::ptr::from_mut(&mut *doc).cast();
        let core = &mut doc.core;
        unsafe {
            let root = core.root;
            let node = core.create_custom_node(CUSTOM_TYPE_CHART);
            assert_eq!((*root).doc, owner);
            assert_eq!((*node).doc, owner);
            assert!(!core.update_style(node, StyleKey::BackgroundColor, 1., UNIT_POINT));
            assert!(matches!(core.update_custom_floats(node, &[3., 5.]), FloatUpdate::Deferred));
            assert!(!core.is_connected(node));
            core.link_child(root, node, std::ptr::null_mut());
            assert!(core.is_connected(node));
            assert!(doc.host.calls.is_empty());
            Doc::release_node_async(node);
            doc.commit(320., 480.);
            assert!(!(*node).view.is_null());
            assert!(doc.host.calls.iter().any(|call| matches!(
                call, bake_host::HostCall::SetCustom { payload, .. } if payload.floats == [3., 5.]
            )));
        }
    }

    #[test]
    fn has_visible_banner_tracks_add_hide_show_and_remove() {
        let mut doc = Doc::new_with_host(bake_host::MockHostConfig::new(), bake_host::MockHostConfig::ROOT_ID);
        unsafe {
            let root = doc.root;
            assert!(!doc.has_visible_banner());

            // Detached banner does not count until connected.
            let banner = doc.create_node(Tag::View);
            doc.set_attr(banner, "role", Some("banner"));
            assert!(!doc.has_visible_banner());

            // Add: connecting makes it visible.
            doc.insert_node(root, banner, std::ptr::null_mut());
            doc.commit(390., 844.);
            assert!(doc.has_visible_banner());

            // Hide via display: none, then show again.
            doc.update_style(banner, StyleKey::Display, DISPLAY_NONE as f64, UNIT_POINT);
            doc.commit(390., 844.);
            assert!(!doc.has_visible_banner());

            doc.update_style(banner, StyleKey::Display, DISPLAY_FLEX as f64, UNIT_POINT);
            doc.commit(390., 844.);
            assert!(doc.has_visible_banner());

            // Hide via visibility: hidden, then show again.
            doc.update_style(banner, StyleKey::Visibility, 1.0, UNIT_POINT);
            doc.commit(390., 844.);
            assert!(!doc.has_visible_banner());

            doc.update_style(banner, StyleKey::Visibility, 0.0, UNIT_POINT);
            doc.commit(390., 844.);
            assert!(doc.has_visible_banner());

            // Hide via ancestor display: none, then show ancestor again.
            let wrapper = doc.create_node(Tag::View);
            doc.insert_node(root, wrapper, std::ptr::null_mut());
            doc.insert_node(wrapper, banner, std::ptr::null_mut());
            doc.commit(390., 844.);
            assert!(doc.has_visible_banner());

            doc.update_style(wrapper, StyleKey::Display, DISPLAY_NONE as f64, UNIT_POINT);
            doc.commit(390., 844.);
            assert!(!doc.has_visible_banner());

            doc.update_style(wrapper, StyleKey::Display, DISPLAY_FLEX as f64, UNIT_POINT);
            doc.commit(390., 844.);
            assert!(doc.has_visible_banner());

            // Role change off banner clears flag, back on restores it.
            doc.set_attr(banner, "role", Some("region"));
            assert!(!doc.has_visible_banner());
            doc.set_attr(banner, "role", Some("banner"));
            assert!(doc.has_visible_banner());

            // Remove ancestor clears flag for descendant banner.
            doc.remove_node(root, wrapper);
            assert!(!doc.has_visible_banner());
        }
    }
}
