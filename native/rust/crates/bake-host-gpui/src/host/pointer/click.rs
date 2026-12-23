//! Resolve overlay hits before dispatching a click to page content.
use super::*;

impl BakeDesktopHost {
    /// What a click at logical `(x, y)` reaches. Hit-testing only: nothing changes.
    pub(in crate::host) fn click_route(&self, x: f32, y: f32) -> ClickRoute {
        if let Some(sheet) = self.sheet_hit(x, y) {
            return match sheet {
                SheetHit::Target(hit) => ClickRoute::Node { hit },
                SheetHit::Backdrop(node) => ClickRoute::DismissSheet(node),
            };
        }

        let hit = unsafe { self.doc.hit_test(x, y) };
        ClickRoute::Node { hit }
    }

    /// Route a mouse click at logical `(x, y)`.
    pub fn handle_click(&mut self, x: f32, y: f32) -> bool {
        let press = self.overlay_press.take();
        let outside = self.doc.overlays.take_outside();
        match self.click_route(x, y) {
            ClickRoute::DismissSheet(sheet) => {
                unsafe { self.doc.set_attr(sheet, "open", None) };
                if let Some(rt) = &self.runtime {
                    rt.dispatch_event(sheet, "dismiss", 0.0, None);
                }
                self.commit_current();
                true
            }
            ClickRoute::Node { hit } => {
                // Pointer-up listeners can replace the blocker before click dispatch.
                if let Some(press) = press {
                    let id = unsafe { hit.as_ref().map(|n| u64::from(n.layout_id)) };
                    let target = self.doc.overlays.press_target(id);
                    if press.target != target || (target.is_some() && press.interrupted) {
                        return true;
                    }
                }
                if outside == Some(hit) {
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(hit, "pressoutside", 0.0, None);
                        self.commit_current();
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
        if let Some(dirty) = self.activate_select_control(hit, false) {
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
