use super::*;

impl Doc {
    /// The row a virtualized `<List>`'s slot shows, as the host's recycler bound it (`None`: the
    /// slot's own index). Page coordinates (client rects, accessibility frames) place the slot at
    /// that row; the host places the slot's view.
    pub unsafe fn set_list_slot_row(&mut self, slot: *mut Node, row: Option<u32>) {
        if slot.is_null() || (*slot).removed {
            return;
        }
        (*slot).list_slot_row = row;
    }

    pub unsafe fn set_scroll_offset(&mut self, node: *mut Node, x: f32, y: f32) {
        if node.is_null() || (*node).removed {
            return;
        }
        (*node).scroll_x = x;
        (*node).scroll_y = y;
        self.layout_state.on_scroll();
    }

    pub unsafe fn scroll_to(&mut self, node: *mut Node, x: f32, y: f32, animated: bool) {
        if node.is_null() || (*node).removed {
            return;
        }
        // Always clamp scroll containers to their laid-out scrollable bounds (CSSOM View §4.5).
        // Native scroll views (UIScrollView / NestedScrollView) clamp `setContentOffset` without
        // emitting a scroll callback when already at the bound, so storing an unclamped offset
        // would leave `node.scroll_x/scroll_y` permanently out of sync with the painted view.
        let (cx, cy) = if (*node).effective_view_kind() == VIEW_KIND_SCROLL {
            let (_, (max_x, max_y)) = self.node_scroll_metrics(node);
            (x.clamp(0.0, max_x), y.clamp(0.0, max_y))
        } else {
            (x, y)
        };
        if self.host.set_scroll_to.is_none() && (*node).effective_view_kind() == VIEW_KIND_SCROLL {
            self.set_scroll_offset(node, cx, cy);
            return;
        }
        self.set_scroll_offset(node, cx, cy);
        if !(*node).view.is_null() {
            if let Some(f) = self.host.set_scroll_to {
                f(self.host.ctx, (*node).view, cx, cy, u8::from(animated));
            }
        }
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
            if matches!((*n).kind, Tag::NativeHeader | Tag::NativeTabBar) {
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

    /// `node`'s `scrollWidth` / `scrollHeight` (CSSOM View: its client size plus how far its
    /// content reaches past it) and its largest scroll offsets, from the last layout.
    pub unsafe fn node_scroll_metrics(&self, node: *const Node) -> ((f32, f32), (f32, f32)) {
        if node.is_null() || (*node).removed {
            return ((0.0, 0.0), (0.0, 0.0));
        }
        self.layout.scroll_metrics((*node).layout_id)
    }

    pub unsafe fn focus_node(&mut self, node: *mut Node, visible: bool) -> (*mut Node, *mut Node) {
        let (old, new) = self.input.set_focus(node, visible);
        if old != new {
            if let Some(f) = self.host.set_focus {
                if !old.is_null() && !(*old).removed && !(*old).view.is_null() {
                    f(self.host.ctx, (*old).view, 0);
                }
                if !new.is_null() && !(*new).removed && !(*new).view.is_null() {
                    f(self.host.ctx, (*new).view, 1);
                }
            }
        }
        (old, new)
    }

    pub unsafe fn focus_next(&mut self, reverse: bool) -> *mut Node {
        let prev = self.input.focused;
        let next = move_focus_next(self.root, &self.overlays, &mut self.input, reverse);
        if prev != next {
            if let Some(f) = self.host.set_focus {
                if !prev.is_null() && !(*prev).removed && !(*prev).view.is_null() {
                    f(self.host.ctx, (*prev).view, 0);
                }
                if !next.is_null() && !(*next).removed && !(*next).view.is_null() {
                    f(self.host.ctx, (*next).view, 1);
                }
            }
        }
        next
    }

    pub unsafe fn a11y_snapshot(&self) -> Option<AxNodeSnapshot> {
        build_a11y_snapshot(self.root, 0.0, 0.0, self.input.focused)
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
        if n.is_null() || (*n).removed || (*n).computed.is_hidden() {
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
