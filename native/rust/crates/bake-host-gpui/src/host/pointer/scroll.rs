//! Deliver wheel events and synchronize page, scrollport and recycled list offsets.
use super::{BakeDesktopHost, JsiValue, Node, filter_scroll_for_touch_action};
use bake_core::paint_order::host_parent;
use bake_core::style_keys::{HANDLER_LIST_BIND_ONLY, HANDLER_SCROLL, HANDLER_WHEEL};
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_MODAL, VIEW_KIND_SCROLL};

impl BakeDesktopHost {
    /// Return the hit to scroll, or None if JS cancelled or removed it.
    fn dispatch_wheel(
        &self, hit: *mut Node, x: f32, y: f32, delta_x: f32, delta_y: f32,
    ) -> Option<*mut Node> {
        let Some(rt) = &self.runtime else { return Some(hit) };
        let mut cur = hit;
        while !cur.is_null() {
            if (unsafe { (*cur).handlers } & HANDLER_WHEEL) != 0 {
                let (wx, wy) = self.pointer_window_coords(x, y);
                let (sx, sy) = if self.doc.root.is_null() {
                    (0.0, 0.0)
                } else {
                    unsafe { ((*self.doc.root).scroll_x, (*self.doc.root).scroll_y) }
                };
                let payload = JsiValue::Object(vec![
                    ("deltaX".to_owned(), JsiValue::Number(delta_x as f64)),
                    ("deltaY".to_owned(), JsiValue::Number(delta_y as f64)),
                    ("deltaZ".to_owned(), JsiValue::Number(0.0)),
                    ("deltaMode".to_owned(), JsiValue::Number(0.0)),
                    ("clientX".to_owned(), JsiValue::Number(wx as f64)),
                    ("clientY".to_owned(), JsiValue::Number(wy as f64)),
                    ("pageX".to_owned(), JsiValue::Number((wx + sx) as f64)),
                    ("pageY".to_owned(), JsiValue::Number((wy + sy) as f64)),
                    ("x".to_owned(), JsiValue::Number(wx as f64)),
                    ("y".to_owned(), JsiValue::Number(wy as f64)),
                    ("buttons".to_owned(), JsiValue::Number(0.0)),
                    ("cancelable".to_owned(), JsiValue::Bool(true)),
                ]);
                let id = unsafe { u64::from((*hit).layout_id) };
                let flags = rt.dispatch_event_flags(cur, "wheel", 0.0, Some(&payload));
                return if flags & 2 != 0 { None } else { self.live_node(id) };
            }
            if self.doc.overlays.is_modal(cur) || unsafe { (*cur).effective_view_kind() } == VIEW_KIND_MODAL {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        Some(hit)
    }

    /// Route a scroll wheel delta at `(x, y)` to the nearest text field, `List` or `ScrollView`.
    pub fn handle_scroll(&mut self, x: f32, y: f32, delta_x: f32, delta_y: f32) -> bool {
        let Some((delta_x, delta_y)) =
            filter_scroll_for_touch_action(self.pressed_at.is_some(), self.touch_action_lock, delta_x, delta_y)
        else {
            return false;
        };

        let hit = unsafe { self.hit_test_desktop(x, y) };

        if let Some(top_modal) = self.doc.overlays.top_modal() {
            if hit == top_modal && !unsafe { Self::is_point_inside_top_layer_frame(top_modal, x, y) } {
                return false;
            }
        }

        let Some(mut cur) = self.dispatch_wheel(hit, x, y, delta_x, delta_y) else {
            self.commit_current();
            return true;
        };
        while !cur.is_null() {
            if self.scroll_field_by(cur, delta_x, delta_y) || self.scroll_container_by(cur, delta_x, delta_y) {
                return true;
            }
            if self.doc.overlays.is_modal(cur) || unsafe { (*cur).effective_view_kind() } == VIEW_KIND_MODAL {
                // Renderer modals also contain scroll chaining, even without showModal().
                return false;
            }
            cur = unsafe { host_parent(cur) };
        }
        self.scroll_page_by(delta_y)
    }

    /// Scroll one `List` or `ScrollView` by a delta, within what it has. `true` when it moved.
    pub(in crate::host) fn scroll_container_by(
        &mut self,
        cur: *mut Node,
        delta_x: f32,
        delta_y: f32,
    ) -> bool {
        let vk = unsafe { (*cur).effective_view_kind() };
        if vk == VIEW_KIND_LIST {
            let raw = unsafe { (*cur).view };
            let frame = unsafe { (*cur).applied.frame.unwrap_or_default() };
            let Some(mut list) = self.doc.host.list_slot(raw).and_then(|slot| slot.list.take()) else {
                return false;
            };
            let vp_len = list.viewport_len(frame.w, frame.h);
            let delta = if list.horizontal { delta_x } else { delta_y };
            let (moved, events) = list.scroll_by_checked(delta, vp_len);
            unsafe { self.sync_list_geometry(cur, &mut list, frame) };
            self.doc.host.list_slot(raw).unwrap().list = Some(list);
            if !moved && events.is_empty() {
                return false;
            }
            let id = unsafe { u64::from((*cur).layout_id) };
            let handlers = unsafe { (*cur).handlers };
            self.dispatch_slot_events(id, handlers, events);
            self.commit_current();
            return moved || self.live_node(id).is_none();
        }
        if vk == VIEW_KIND_SCROLL {
            let (_, (max_x, max_y)) = unsafe { self.doc.node_scroll_metrics(cur) };
            let (cur_x, cur_y) = unsafe { ((*cur).scroll_x, (*cur).scroll_y) };
            let next_x = (cur_x + delta_x).clamp(0.0, max_x.max(0.0));
            let next_y = (cur_y + delta_y).clamp(0.0, max_y.max(0.0));
            if next_x != cur_x || next_y != cur_y {
                unsafe { self.set_live_scroll(cur, next_x, next_y) };
                self.commit_current();
                return true;
            }
        }
        false
    }

    /// Tell the app of each scroller, and of the page, that moved since the last frame, whoever moved it.
    /// Returns whether there was one.
    ///
    /// Call once per frame, after the layout: what the layout moved is told in the same frame. Chromium tells of
    /// scrolls before `requestAnimationFrame`, so it tells of these only in the next frame.
    pub(in crate::host) fn tell_scrolls(&mut self) -> bool {
        // They wait for the runtime.
        if self.runtime.is_none() {
            return false;
        }
        let moved = self.doc.host.scrolled.take();
        let mut heard = false;
        for &id in &moved {
            // A handler before this one may have removed it.
            let Some(node) = self.live_node(id) else { continue };
            if node == self.doc.root {
                self.notify_page_scroll(unsafe { (*node).scroll_y });
                heard = true;
            } else {
                heard |= unsafe { self.notify_scroll(node) };
            }
        }
        let told = !moved.is_empty();
        self.doc.host.scrolled.give_back(moved);
        if heard {
            // The window read the page for a screen reader before this frame, so it has to read it again.
            self.mark_visual_dirty();
        }
        told
    }

    /// The `scroll` event of a `List` or `ScrollView`. `true` when the app heard it.
    unsafe fn notify_scroll(&self, node: *mut Node) -> bool {
        let Some(rt) = &self.runtime else { return false };
        let (x, y) = ((*node).scroll_x, (*node).scroll_y);
        let mut payload = vec![
            ("x".to_owned(), JsiValue::Number(x as f64)),
            ("y".to_owned(), JsiValue::Number(y as f64)),
        ];
        if (*node).effective_view_kind() == VIEW_KIND_LIST {
            let handlers = (*node).handlers;
            if handlers & HANDLER_LIST_BIND_ONLY != 0 || handlers & HANDLER_SCROLL == 0 {
                return false;
            }
            let Some(list) = self.doc.host.retained(&*node).and_then(|view| view.list.as_ref()) else { return false };
            let frame = (*node).applied.frame.unwrap_or_default();
            let (w, h) = list.content_extent(frame.w, frame.h);
            let at_end = list.is_at_bottom(list.viewport_len(frame.w, frame.h));
            payload.extend([
                ("contentWidth".to_owned(), JsiValue::Number(w as f64)),
                ("contentHeight".to_owned(), JsiValue::Number(h as f64)),
                ("viewportWidth".to_owned(), JsiValue::Number(frame.w as f64)),
                ("viewportHeight".to_owned(), JsiValue::Number(frame.h as f64)),
                ("isAtEnd".to_owned(), JsiValue::Bool(at_end)),
            ]);
        }
        rt.dispatch_event(node, "scroll", y as f64, Some(&JsiValue::Object(payload)))
    }

    /// Scroll the page by a delta, within what it has. `true` when it moved.
    pub(in crate::host) fn scroll_page_by(&mut self, delta_y: f32) -> bool {
        if unsafe { self.doc.root_scroll_locked() } {
            return false;
        }

        let root = self.doc.root;
        if !root.is_null() {
            let content_h = unsafe { self.doc.content_height() };
            let max_y = (content_h - self.doc.viewport_h).max(0.0);
            if max_y > 0.5 {
                let prev_y = unsafe { (*root).scroll_y };
                let next_y = (prev_y + delta_y).clamp(0.0, max_y);
                if (next_y - prev_y).abs() > 0.01 {
                    unsafe { self.set_live_scroll(root, 0.0, next_y) };
                    return true;
                }
            }
        }
        false
    }

    fn notify_page_scroll(&self, y: f32) {
        if let Some(rt) = &self.runtime {
            let payload = JsiValue::Object(vec![
                ("y".to_owned(), JsiValue::Number(y as f64)),
                ("height".to_owned(), JsiValue::Number(self.doc.viewport_h as f64)),
            ]);
            rt.dispatch_host_event("scroll", &payload);
        }
    }
}
