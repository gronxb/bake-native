//! Resolve chrome and overlay hits before dispatching a click to page content.
use super::*;

impl BakeDesktopHost {
    /// What a click at logical `(x, y)` reaches. Hit-testing only: nothing changes.
    pub(in crate::host) fn click_route(&self, x: f32, y: f32) -> ClickRoute {
        if let Some(sheet) = self.sheet_hit(x, y) {
            return match sheet {
                SheetHit::Target(hit) => ClickRoute::Node {
                    hit,
                    light_dismiss: None,
                },
                SheetHit::Backdrop(node) => ClickRoute::DismissSheet(node),
            };
        }
        let inside = |f: Frame| x >= f.x && y >= f.y && x < f.x + f.w && y < f.y + f.h;

        if !self.doc.has_modal() {
            let (headers, tabbars) = unsafe { collect_chrome_from_doc(&self.doc) };

            for hdr in headers {
                for item in hdr.left_items.into_iter().chain(hdr.right_items.into_iter()) {
                    if !item.disabled && inside(item.hit_bounds) {
                        return ClickRoute::Chrome(ChromeInvoke::header_item(hdr.node_ptr, item.id));
                    }
                }
            }

            for tb in tabbars {
                for item in tb.items {
                    if !item.disabled && inside(item.hit_bounds) {
                        return ClickRoute::Chrome(ChromeInvoke::tab(tb.node_ptr, item.id));
                    }
                }
            }
        }

        let hit = unsafe { self.doc.hit_test(x, y) };
        // A press outside the top light-dismiss popover (and outside the element that showed it)
        // closes it, and goes on to what is under it, as on the web.
        let light_dismiss = unsafe { self.doc.light_dismiss_target(hit) };
        ClickRoute::Node { hit, light_dismiss }
    }

    /// Route a mouse click at logical `(x, y)`.
    pub fn handle_click(&mut self, x: f32, y: f32) -> bool {
        let press = self.overlay_press.take();
        match self.click_route(x, y) {
            ClickRoute::DismissSheet(sheet) => {
                unsafe { self.doc.set_attr(sheet, "open", None) };
                if let Some(rt) = &self.runtime {
                    rt.dispatch_event(sheet, "dismiss", 0.0, None);
                }
                self.commit_current();
                true
            }
            ClickRoute::Chrome(invoke) => self.dispatch_chrome_invoke(invoke),
            ClickRoute::Node { hit, light_dismiss } => {
                // Pointer-up listeners can replace the blocker before click dispatch.
                if let Some(press) = press {
                    let id = unsafe { hit.as_ref().map(|n| u64::from(n.layout_id)) };
                    let target = self.doc.overlays.press_target(id);
                    if press.target != target || (target.is_some() && press.interrupted) {
                        return true;
                    }
                }
                if let Some(popover) = light_dismiss {
                    let id = unsafe { hit.as_ref().map(|n| u64::from(n.layout_id)) };
                    unsafe { self.doc.hide_overlay(popover) };
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(popover, "dismiss", 0.0, None);
                    }
                    self.commit_current();
                    // What was under the press is still there unless closing the popover
                    // removed it.
                    if let Some(hit) = id.and_then(|id| self.live_node(id)) {
                        self.dispatch_click_on_hit(hit, x, y);
                    }
                    return true;
                }
                self.dispatch_click_on_hit(hit, x, y)
            }
        }
    }

    fn dispatch_click_on_hit(&mut self, hit: *mut Node, x: f32, y: f32) -> bool {
        if hit.is_null() {
            self.set_focus_with_events(std::ptr::null_mut(), false);
            return false;
        }
        let Some(hit) = self.focus_pointer_hit(hit, x, y) else {
            self.commit_current();
            return true;
        };
        if let Some(dirty) = self.activate_checkable_control(hit, false) {
            if !dirty {
                self.commit_current();
            }
            return dirty;
        }
        let mut cur = hit;
        while !cur.is_null() {
            let mask = unsafe { (*cur).handlers };
            if (mask & HANDLER_PRESS) != 0 {
                if let Some(rt) = &self.runtime {
                    let ok = rt.dispatch_event(cur, "press", 0.0, None);
                    self.commit_current();
                    return ok;
                }
                return false;
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        self.commit_current();
        false
    }
}
