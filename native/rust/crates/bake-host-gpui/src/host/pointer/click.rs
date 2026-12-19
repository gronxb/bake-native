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
        let inside = |f: Frame| x >= f.x && y >= f.y && x <= f.x + f.w && y <= f.y + f.h;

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
                if let Some(popover) = light_dismiss {
                    unsafe { self.doc.hide_overlay(popover) };
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(popover, "dismiss", 0.0, None);
                    }
                    self.commit_current();
                    // What was under the press is still there unless closing the popover
                    // removed it.
                    let live = !hit.is_null()
                        && !unsafe { find_live_node(self.doc.root, |n| std::ptr::eq(n, hit)) }.is_null();
                    if !live {
                        return true;
                    }
                    self.dispatch_click_on_hit(hit, x, y);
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
        let focus_target = unsafe { self.nearest_focusable_ancestor(hit) };
        if !focus_target.is_null() {
            self.set_focus_with_events(focus_target, false);
            if unsafe { Self::is_text_control(focus_target) } {
                self.place_caret_at_point_on_node(focus_target, x, y, false, 1);
            }
        } else {
            self.set_focus_with_events(std::ptr::null_mut(), false);
        }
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
