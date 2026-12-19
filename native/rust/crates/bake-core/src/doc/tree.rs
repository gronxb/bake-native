use super::*;

impl<H: NativeHostConfig> Doc<H> {
    /// Create a new JS-owned node (`refs = 1`, `attached_to_tree = false`).
    pub unsafe fn create_node(&mut self, kind: Tag) -> *mut Node {
        self.create_node_internal(kind, 1, false)
    }

    /// Create a baked tree-owned node (`refs = 1`, `attached_to_tree = true`).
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
        let doc_ptr = std::ptr::from_mut(self).cast();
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
        // Auto-initialize built-in CustomView types & controls based on Tag
        match kind {
            Tag::Canvas => {
                node.custom = Some(CustomViewData {
                    type_id: crate::custom_view::CUSTOM_TYPE_CANVAS,
                    ..Default::default()
                });
            }
            Tag::Chart => {
                node.custom = Some(CustomViewData {
                    type_id: CUSTOM_TYPE_CHART,
                    ..Default::default()
                });
            }
            Tag::Video => {
                node.custom = Some(CustomViewData {
                    type_id: CUSTOM_TYPE_VIDEO,
                    ..Default::default()
                });
            }
            Tag::Svg => {
                node.custom = Some(CustomViewData {
                    type_id: CUSTOM_TYPE_SVG,
                    ..Default::default()
                });
            }
            Tag::SwiftUi => {
                node.custom = Some(CustomViewData {
                    type_id: CUSTOM_TYPE_SWIFTUI,
                    ..Default::default()
                });
            }
            Tag::Switch => {
                node.control = Some(ControlState {
                    kind: ControlKind::Toggle,
                    ..Default::default()
                });
            }
            Tag::ActivityIndicator => {
                node.control = Some(ControlState {
                    kind: ControlKind::Spinner,
                    ..Default::default()
                });
            }
            Tag::Progress => {
                node.control = Some(ControlState {
                    kind: ControlKind::Progress,
                    max: 1.0,
                    ..Default::default()
                });
            }
            Tag::Meter => {
                node.control = Some(ControlState {
                    kind: ControlKind::Meter,
                    max: 1.0,
                    ..Default::default()
                });
            }
            Tag::Select => {
                node.control = Some(ControlState {
                    kind: ControlKind::Select,
                    ..Default::default()
                });
            }
            Tag::TextInput | Tag::Input => {
                node.control = Some(ControlState {
                    kind: ControlKind::TextInput,
                    ..Default::default()
                });
            }
            Tag::Textarea => {
                node.control = Some(ControlState {
                    kind: ControlKind::TextArea,
                    multiline: true,
                    ..Default::default()
                });
            }
            _ => {}
        }

        let ptr = Box::into_raw(node);
        self.layout.remove(placeholder_id);
        (*ptr).layout_id = self.layout.create(ptr);
        self.nodes.insert(ptr);
        self.live_nodes += 1;
        self.layout_state.invalidate();
        ptr
    }

    pub(super) unsafe fn detach_view(&mut self, node: *mut Node) -> u32 {
        let n = &mut *node;
        if !n.view_attached {
            return 0;
        }
        let parent = n.applied.lifted.map_or(n.parent, |(p, _)| p);
        n.view_attached = false;
        n.applied.lifted = None;
        if self.host.supports(|h| h.remove_child.is_some()) {
            if !parent.is_null() && !(*parent).view.is_null() && !n.view.is_null() {
                self.host.remove_child(H::view_from_raw((*parent).view), H::view_from_raw(n.view));
                return 1;
            }
        }
        0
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
            if let Some(pos) = (*old_parent).children.iter().position(|&c| c == child) {
                (*old_parent).children.remove(pos);
            }
            self.detach_view(child);
            self.detach_lifted_descendants_quiet(child);
            mark_dirty(old_parent, DIRTY_CHILDREN | DIRTY_LAYOUT);
        }

        if !(*child).attached_to_tree {
            (*child).refs.fetch_add(1, Ordering::Relaxed);
            (*child).attached_to_tree = true;
        }
        (*child).parent = parent;
        if move_active {
            self.input.set_active(active);
        }
        // A part moved out of a collapsed-border table paints its own border again (a table it
        // moves into gives it the table's lines when it is applied).
        crate::table::forget_lines(child);

        let append_pos = |parent: *mut Node| {
            let kids = &(*parent).children;
            if kids
                .last()
                .is_some_and(|&c| (*c).generated == Some(crate::node::GeneratedKind::After))
            {
                kids.len() - 1
            } else {
                kids.len()
            }
        };
        if !before.is_null() {
            if let Some(pos) = (*parent).children.iter().position(|&c| c == before) {
                (*parent).children.insert(pos, child);
            } else {
                let pos = append_pos(parent);
                (*parent).children.insert(pos, child);
            }
        } else {
            let pos = append_pos(parent);
            (*parent).children.insert(pos, child);
        }

        self.layout_state.invalidate();
        mark_dirty(child, DIRTY_INHERIT | DIRTY_LAYOUT);
        mark_dirty(parent, DIRTY_CHILDREN | DIRTY_LAYOUT);
        if touches_label(parent, child, false) {
            mark_dirty(parent, DIRTY_A11Y);
            self.labels_dirty = true;
        }
    }

    pub unsafe fn remove_node(&mut self, parent: *mut Node, child: *mut Node) {
        if parent.is_null() || child.is_null() {
            return;
        }
        if let Some(pos) = (*parent).children.iter().position(|&c| c == child) {
            (*parent).children.remove(pos);
        }
        self.detach_view(child);
        if touches_label(parent, child, true) {
            self.labels_dirty = true;
        }
        self.detach_subtree(child);
        self.layout_state.invalidate();
        mark_dirty(parent, DIRTY_CHILDREN | DIRTY_LAYOUT);
    }

    pub unsafe fn clear_children(&mut self, parent: *mut Node) {
        if parent.is_null() {
            return;
        }
        let children: Vec<*mut Node> = std::mem::take(&mut (*parent).children);
        for child in children {
            self.detach_view(child);
            self.detach_subtree(child);
        }
        self.layout_state.invalidate();
        mark_dirty(parent, DIRTY_CHILDREN | DIRTY_LAYOUT);
    }

    pub(super) unsafe fn detach_subtree(&mut self, node: *mut Node) {
        let children: Vec<*mut Node> = std::mem::take(&mut (*node).children);
        for c in children {
            self.detach_view(c);
            self.detach_subtree(c);
        }
        self.overlays.remove_node(node);
        self.input.clear_node(node);
        self.motion.remove_node(node);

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
                queue.items.push(ReleasePtr(node));
            }
        }
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub unsafe fn drain_release_queue(&mut self) -> u32 {
        let items: Vec<ReleasePtr> = match self.release_queue.lock() {
            Ok(mut q) => std::mem::take(&mut q.items),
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
        // JS can release an unmounted parent while keeping its children alive.
        if !(*node).children.is_empty() {
            self.clear_children(node);
        }
        if !(*node).view.is_null() {
            self.host.release_view(H::view_from_raw((*node).view));
            (*node).view = std::ptr::null_mut();
        }
        self.nodes.remove(&node);
        self.layout.remove((*node).layout_id);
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
