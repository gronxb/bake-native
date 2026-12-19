//! Deliver wheel events and synchronize page, scrollport and recycled list offsets.
use super::{BakeDesktopHost, JsiValue, Node, filter_scroll_for_touch_action};
use crate::virtual_list::SlotEvent;
use bake_core::style_keys::{HANDLER_LIST_BIND_ONLY, HANDLER_SCROLL, HANDLER_WHEEL};
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_SCROLL};

impl BakeDesktopHost {
    /// Return the hit to scroll, or None if JS cancelled or removed it.
    fn dispatch_wheel(
        &self, hit: *mut Node, x: f32, y: f32, delta_x: f32, delta_y: f32,
    ) -> Option<*mut Node> {
        let Some(rt) = &self.runtime else { return Some(hit) };
        let mut cur = hit;
        while !cur.is_null() {
            if (unsafe { (*cur).handlers } & HANDLER_WHEEL) != 0 {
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
                    ("clientX".to_owned(), JsiValue::Number(x as f64)),
                    ("clientY".to_owned(), JsiValue::Number(y as f64)),
                    ("pageX".to_owned(), JsiValue::Number((x + sx) as f64)),
                    ("pageY".to_owned(), JsiValue::Number((y + sy) as f64)),
                    ("x".to_owned(), JsiValue::Number(x as f64)),
                    ("y".to_owned(), JsiValue::Number(y as f64)),
                    ("buttons".to_owned(), JsiValue::Number(0.0)),
                    ("cancelable".to_owned(), JsiValue::Bool(true)),
                ]);
                let id = unsafe { u64::from((*hit).layout_id) };
                let flags = rt.dispatch_event_flags(cur, "wheel", 0.0, Some(&payload));
                return if flags & 2 != 0 { None } else { self.live_node(id) };
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        Some(hit)
    }

    /// Route a scroll wheel delta at `(x, y)` to the nearest ancestor `List` or `ScrollView`.
    pub fn handle_scroll(&mut self, x: f32, y: f32, delta_x: f32, delta_y: f32) -> bool {
        let Some((delta_x, delta_y)) =
            filter_scroll_for_touch_action(self.pointer_down, self.touch_action_lock, delta_x, delta_y)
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
            if self.scroll_container_by(cur, delta_x, delta_y) {
                return true;
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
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
            let (moved, events, scroll_info) =
                if let Some(mut vl) = self.doc.host.list_slot(raw).and_then(|slot| slot.list.take()) {
                    let vp_len = if vl.horizontal { frame.w } else { frame.h };
                    let delta = if vl.horizontal { delta_x } else { delta_y };
                    let (moved, events) = vl.scroll_by_checked(delta, vp_len);
                    let (sx, sy) = if vl.horizontal {
                        (vl.scroll_offset, 0.0)
                    } else {
                        (0.0, vl.scroll_offset)
                    };
                    let (cw, ch) = vl.content_extent(frame.w, frame.h);
                    let is_at_end = vl.is_at_bottom(vp_len);
                    vl.last_synced_scroll = vl.scroll_offset;
                    unsafe {
                        self.doc.set_list_content_size(cur, cw, ch);
                        self.set_live_scroll(cur, sx, sy);
                        let slots = (*cur).children.clone();
                        for (i, slot) in slots.into_iter().enumerate() {
                            match vl.slot_to_row.get(i).copied().flatten() {
                                Some(row) => {
                                    let (cx, cy) = vl
                                        .slot_content_offset(i, vp_len)
                                        .unwrap_or((0.0, row as f32 * vl.item_height));
                                    self.doc
                                        .set_list_slot_layout(slot, u32::try_from(row).ok(), cx, cy);
                                }
                                None => {
                                    self.doc.set_list_slot_layout(slot, None, 0.0, 0.0);
                                }
                            }
                        }
                    }
                    self.doc.host.list_slot(raw).unwrap().list = Some(vl);
                    (moved, events, Some((sx, sy, cw, ch, frame.w, frame.h, is_at_end)))
                } else {
                    (false, Vec::new(), None)
                };
            if !moved && events.is_empty() {
                return false;
            }
            let id = unsafe { u64::from((*cur).layout_id) };
            let handlers = unsafe { (*cur).handlers };
            let bind_only = (handlers & HANDLER_LIST_BIND_ONLY) != 0;
            if let Some(rt) = &self.runtime {
                for ev in events {
                    let Some(cur) = self.live_node(id) else { break };
                    match ev {
                        SlotEvent::Bind { slot_index, row_pos } => {
                            let packed = (slot_index as f64) * 16777216.0 + (row_pos as f64);
                            rt.dispatch_event(cur, "bind", packed, None);
                        }
                        SlotEvent::Unbind { slot_index } if !bind_only => {
                            rt.dispatch_event(cur, "unbind", slot_index as f64, None);
                        }
                        SlotEvent::Unbind { .. } => {}
                    }
                }
                if moved && !bind_only && (handlers & HANDLER_SCROLL) != 0 && let Some(cur) = self.live_node(id) {
                    if let Some((sx, sy, cw, ch, vw, vh, is_at_end)) = scroll_info {
                        let payload = JsiValue::Object(vec![
                            ("x".to_owned(), JsiValue::Number(sx as f64)),
                            ("y".to_owned(), JsiValue::Number(sy as f64)),
                            ("contentWidth".to_owned(), JsiValue::Number(cw as f64)),
                            ("contentHeight".to_owned(), JsiValue::Number(ch as f64)),
                            ("viewportWidth".to_owned(), JsiValue::Number(vw as f64)),
                            ("viewportHeight".to_owned(), JsiValue::Number(vh as f64)),
                            ("isAtEnd".to_owned(), JsiValue::Bool(is_at_end)),
                        ]);
                        rt.dispatch_event(cur, "scroll", sy as f64, Some(&payload));
                    }
                }
            }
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
                if let Some(rt) = &self.runtime {
                    let payload = JsiValue::Object(vec![
                        ("x".to_owned(), JsiValue::Number(next_x as f64)),
                        ("y".to_owned(), JsiValue::Number(next_y as f64)),
                    ]);
                    rt.dispatch_event(cur, "scroll", next_y as f64, Some(&payload));
                }
                self.commit_current();
                return true;
            }
        }
        false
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
                    self.notify_page_scroll(next_y);
                    return true;
                }
            }
        }
        false
    }

    pub(in crate::host) fn notify_page_scroll(&mut self, y: f32) {
        if let Some(rt) = &self.runtime {
            let payload = JsiValue::Object(vec![
                ("y".to_owned(), JsiValue::Number(y as f64)),
                ("height".to_owned(), JsiValue::Number(self.doc.viewport_h as f64)),
            ]);
            rt.dispatch_host_event("scroll", &payload);
        }
        self.emit_visual_viewport();
    }
}
