//! Resolve chrome and overlay hits before dispatching a click to page content.
use super::*;
use bake_core::press::Press;

impl ClickRoute {
    /// `None` for the page's own content.
    pub(super) fn control(&self) -> Option<PressedControl> {
        let (node, item) = match self {
            Self::Node { .. } => return None,
            Self::DismissSheet(sheet) => (*sheet, None),
            Self::Chrome(invoke) => (invoke.node_ptr as *mut Node, Some(invoke.item_id.clone())),
        };
        Some((unsafe { u64::from((*node).layout_id) }, item))
    }
}

impl BakeDesktopHost {
    /// What a click at logical `(x, y)` reaches. Hit-testing only: nothing changes.
    pub(in crate::host) fn click_route(&self, x: f32, y: f32) -> ClickRoute {
        if let Some(sheet) = self.sheet_hit(x, y) {
            return match sheet {
                SheetHit::Target(hit) => ClickRoute::Node { hit },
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
        ClickRoute::Node { hit }
    }

    /// Route the click of a mouse release at logical `(x, y)`. It goes to the nearest common
    /// ancestor of the pressed and the released node. Without a press released at that point, it is
    /// a whole click there.
    pub fn handle_click(&mut self, x: f32, y: f32) -> bool {
        let start = self.press_start.take().filter(|s| s.released == Some((x, y)));
        let press = std::mem::take(&mut self.doc.input.press);
        let press = if start.is_some() { press } else { Press::Idle };
        let outside = self.doc.overlays.take_outside();
        let route = self.click_route(x, y);
        let control = route.control();
        // A bar item or a backdrop that was not pressed, or whose press ended, is not clicked.
        if control.is_some() && start.as_ref().is_some_and(|s| s.control != control) {
            return false;
        }
        match route {
            ClickRoute::DismissSheet(sheet) => {
                unsafe { self.doc.set_attr(sheet, "open", None) };
                if let Some(rt) = &self.runtime {
                    rt.dispatch_event(sheet, "dismiss", 0.0, None);
                }
                self.commit_current();
                true
            }
            ClickRoute::Chrome(invoke) => self.dispatch_chrome_invoke(invoke),
            ClickRoute::Node { hit } => {
                // Pointer-up listeners can replace the blocker before click dispatch.
                if start.as_ref().is_some_and(|s| s.show != self.modal_show()) {
                    return true;
                }
                if outside == Some(hit) {
                    if start.is_some_and(|s| s.dragged) {
                        return true;
                    }
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(hit, "pressoutside", 0.0, None);
                        self.commit_current();
                    }
                    return true;
                }
                let Press::Up { pressed, released } = press else {
                    return self.click_with_focus(hit, x, y);
                };
                // The press moved the focus and the caret. The click moves neither.
                let target = unsafe { self.doc.click_target(pressed, released) };
                !target.is_null() && self.dispatch_click(target)
            }
        }
    }

    fn click_with_focus(&mut self, hit: *mut Node, x: f32, y: f32) -> bool {
        unsafe { self.doc.note_press(hit) };
        if hit.is_null() {
            self.set_focus_with_events(std::ptr::null_mut(), false);
            return false;
        }
        let Some(hit) = self.focus_pointer_hit(hit, x, y) else {
            self.commit_current();
            return true;
        };
        self.dispatch_click(hit)
    }

    /// Activate the control at `hit`, or send `press` to the nearest node that listens for it.
    fn dispatch_click(&mut self, hit: *mut Node) -> bool {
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

#[cfg(test)]
#[path = "click_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "click_target_tests.rs"]
mod target_tests;
