//! The primary touch: from the host's facts to `:active` and the press signals.
use super::*;
use crate::press_intent::{Landing, PressChange, MIN_SHOWN_MS};

/// How often new data put another row in a list slot. A renderer writes it on the slot's element.
pub(super) const ROW_CHANGE_ATTR: &str = "data-bake-row-change";

/// What only the host can know about a touch that landed.
#[derive(Clone, Copy, Debug, Default)]
pub struct TouchFacts {
    /// A mouse or trackpad pointer: it never waits.
    pub mouse: bool,
    /// It stopped a scroll that coasted from a finger, in the page or in the app around it.
    pub stopped_scroll: bool,
    /// A native scroll view around the touched surface can scroll: one of the app around the root,
    /// or the one a sheet is presented in.
    pub host_can_scroll: bool,
}

/// What the host does next, in this order: commit, `pressout` at `leave`, `pressin` at `enter`,
/// `pressoutside` at `outside`. A null node is nothing to do.
#[derive(Clone, Copy, Debug)]
pub struct TouchChange {
    /// A stylesheet tests `:active` here: commit now.
    pub commit: bool,
    pub leave: *mut Node,
    pub enter: *mut Node,
    /// The overlay an outside tap reached.
    pub outside: *mut Node,
    /// Someone wants to know about this press, so the host has to follow the finger.
    pub wanted: bool,
}

/// The steps of [`DocCore::touch_step`]. 1 to 3 are a touch that lands on the page, a dialog or a sheet.
pub const TOUCH_CANCEL: u8 = 0;
pub const TOUCH_LIFT: u8 = 4;
pub const TOUCH_WAKE: u8 = 5;
/// Facts about a touch that lands.
pub const TOUCH_MOUSE: u8 = 1 << 0;
pub const TOUCH_STOPPED_SCROLL: u8 = 1 << 1;
pub const TOUCH_HOST_SCROLLS: u8 = 1 << 2;
/// What a step asks the host to do, see [`TouchChange`].
pub const TOUCH_COMMIT: u8 = 1 << 0;
pub const TOUCH_WANTED: u8 = 1 << 1;
pub const TOUCH_PRESSOUT: u8 = 1 << 2;
pub const TOUCH_PRESSIN: u8 = 1 << 3;
pub const TOUCH_PRESSOUTSIDE: u8 = 1 << 4;

/// One step as a host gets it. `node` is the target of every event in `flags`: JavaScript finds the
/// listeners from it. `wake_ms` is the delay of the next [`TOUCH_WAKE`], 0 for none.
#[derive(Clone, Copy, Debug)]
pub struct TouchReport {
    pub flags: u8,
    pub wake_ms: u8,
    pub node: *mut Node,
}

impl DocCore {
    pub unsafe fn touch_step(&mut self, x: f32, y: f32, step: u8, facts: u8, now: u64) -> TouchReport {
        let change = match step {
            1..=3 => {
                let facts = TouchFacts {
                    mouse: facts & TOUCH_MOUSE != 0,
                    stopped_scroll: facts & TOUCH_STOPPED_SCROLL != 0,
                    host_can_scroll: facts & TOUCH_HOST_SCROLLS != 0,
                };
                self.touch_down(x, y, step, now, facts)
            }
            TOUCH_LIFT => self.touch_lift(x, y, now),
            TOUCH_WAKE => self.touch_tick(now),
            _ => self.touch_cancel(),
        };
        let mut flags = 0;
        let mut node = std::ptr::null_mut();
        for (flag, target) in [
            (TOUCH_PRESSOUT, change.leave),
            (TOUCH_PRESSIN, change.enter),
            // The overlay is inside whatever else hears this press, so the last one wins.
            (TOUCH_PRESSOUTSIDE, change.outside),
        ] {
            if !target.is_null() {
                flags |= flag;
                node = target;
            }
        }
        if change.commit {
            flags |= TOUCH_COMMIT;
        }
        if change.wanted {
            flags |= TOUCH_WANTED;
        }
        let wake_ms = self.touch_deadline().map_or(0, |due| due.saturating_sub(now).clamp(1, 255) as u8);
        TouchReport { flags, wake_ms, node }
    }

    /// Remember both the nearest list slot and the first press binding in one walk.
    /// A label inside a lifted badge can be the hit even though the badge will take the tap.
    unsafe fn remember_touch(&mut self, mut node: *mut Node, mut surface: u8, now: u64) {
        self.input.pressed_row = None;
        self.input.relay = None;
        self.input.press = Default::default();
        while let Some(n) = node.as_ref() {
            let mask = n.applied.handlers.unwrap_or(0);
            if surface != 0 && mask & HANDLER_PRESS != 0 {
                if mask & crate::style_keys::HOST_PRESS_RELAY != 0 {
                    let id = u64::from(n.layout_id);
                    self.input.relay = Some((id, surface, now));
                    self.input.press.down(Some(id));
                }
                surface = 0;
            }
            if self.input.pressed_row.is_none()
                && let crate::node::ListSlotBinding::Bound { row, .. } = n.list_slot_binding
            {
                self.input.pressed_row = Some((node, row));
            }
            if surface == 0 && self.input.pressed_row.is_some() { break; }
            node = n.parent;
        }
    }

    /// Only the matching native tap may use the two ends of a borrowed press.
    /// A keyboard or accessibility action has no down time and keeps its own target.
    pub(crate) unsafe fn take_relay_target(&mut self, node: *mut Node, token: f64) -> *mut Node {
        let none = std::ptr::null_mut();
        let Some((id, _, down)) = self.input.relay else { return none };
        if id != u64::from((*node).layout_id) || token != down as f64 + 1. { return none; }
        self.input.relay = None;
        let crate::press::Press::Up { pressed, released } = std::mem::take(&mut self.input.press) else { return none };
        self.click_target(pressed, released)
    }

    /// What the finger is on, also while its press still waits.
    pub fn touch_target(&self) -> *mut Node {
        self.input.touch_press.owner().unwrap_or_default()
    }

    /// `surface` names the coordinate space, see `bake_doc_set_touch_active`. `now` is a monotonic
    /// time in milliseconds, the same clock for every call.
    pub unsafe fn touch_down(&mut self, x: f32, y: f32, surface: u8, now: u64, facts: TouchFacts) -> TouchChange {
        let hit = self.touch_hit(x, y, surface);
        let landing = if facts.stopped_scroll {
            Landing::StoppedScroll
        } else if !facts.mouse && self.can_scroll_under(hit, facts.host_can_scroll) {
            Landing::Scrollable
        } else {
            Landing::Still
        };
        let change = self.land(hit, now, landing, surface);
        let wanted = landing != Landing::StoppedScroll
            && (self.css.tests_active(hit) || !press_listener(hit).is_null());
        TouchChange { wanted, ..change }
    }

    /// The finger left without a scroll or a drag.
    pub unsafe fn touch_lift(&mut self, x: f32, y: f32, now: u64) -> TouchChange {
        if let Some((_, surface, _)) = self.input.relay {
            let hit = self.touch_hit(x, y, surface);
            self.input.press.up(hit.as_ref().map(|n| u64::from(n.layout_id)));
        }
        let outside = self.overlays.take_outside().filter(|&blocker| {
            crate::events::outside_at(&self.overlays, blocker, x, y)
        });
        let press = self.input.touch_press.lift(now);
        if let Some((_, until @ None)) = &mut self.input.dead_slot {
            // Android posts the click after the touch ended.
            *until = Some(now + MIN_SHOWN_MS);
        }
        let ring_goes = self.finish_touch_press();
        let change = self.show(press);
        TouchChange { commit: change.commit || ring_goes, outside: outside.unwrap_or_default(), ..change }
    }

    /// A scroll or drag started, a second finger joined, the system took the touch, or the root closed.
    pub unsafe fn touch_cancel(&mut self) -> TouchChange {
        if self.input.relay.take().is_some() { self.input.press = Default::default(); }
        self.overlays.cancel_outside();
        self.cancel_touch_press();
        self.input.dead_slot = None;
        let press = self.input.touch_press.cancel();
        self.show(press)
    }

    /// The host's wake-up at [`Self::touch_deadline`]. An early or late one is harmless.
    pub unsafe fn touch_tick(&mut self, now: u64) -> TouchChange {
        if self.input.dead_slot.is_some_and(|(_, until)| until.is_some_and(|due| due <= now)) {
            self.input.dead_slot = None;
        }
        let press = self.input.touch_press.tick(now);
        self.show(press)
    }

    /// The time of the one wake-up the host has to set, or none to cancel it.
    pub fn touch_deadline(&self) -> Option<u64> {
        let forget = self.input.dead_slot.and_then(|(_, until)| until);
        self.input.touch_press.deadline().into_iter().chain(forget).min()
    }

    /// Primary touch in viewport CSS pixels. A release or cancellation always clears the
    /// original chain, even if stylesheets or the element under the finger have changed.
    /// The host commits when this returns true, independently of JS event subscriptions.
    pub unsafe fn set_touch_active(&mut self, x: f32, y: f32, down: bool) -> bool {
        self.set_host_touch_active(x, y, u8::from(down))
    }

    /// See bake_doc_set_touch_active. Shows the press at once, for a host without a clock.
    pub unsafe fn set_host_touch_active(&mut self, x: f32, y: f32, surface: u8) -> bool {
        match surface {
            0 => self.touch_cancel().commit,
            1..=3 => {
                let hit = self.touch_hit(x, y, surface);
                self.land(hit, 0, Landing::Still, surface).commit
            }
            _ => false,
        }
    }

    /// End the primary contact on the existing :active release path. A child
    /// of the blocker or of a higher floating layer owns its own release.
    pub unsafe fn release_touch(&mut self, x: f32, y: f32) -> (bool, *mut Node) {
        let change = self.touch_lift(x, y, 0);
        (change.commit, change.outside)
    }

    /// A native presentation relocates the dialog, so use its host-placed origin
    /// instead of the DOM parent's offset or the page scroll.
    unsafe fn touch_hit(&self, x: f32, y: f32, surface: u8) -> *mut Node {
        match surface {
            1 => self.hit_test(x, y),
            2 => self.hit_test_modal_surface(x, y),
            3 => crate::events::hit_test_subtree_local(self.open_sheet_node(), x, y, &self.overlays),
            _ => std::ptr::null_mut(),
        }
    }

    unsafe fn land(&mut self, hit: *mut Node, now: u64, landing: Landing, surface: u8) -> TouchChange {
        if landing == Landing::StoppedScroll {
            self.overlays.cancel_outside();
            self.cancel_touch_press();
        } else {
            if !self.overlays.entries.is_empty() {
                self.overlays.begin_outside(hit);
            }
            self.begin_touch_press(hit);
        }
        self.remember_touch(hit, if landing == Landing::StoppedScroll { 0 } else { surface }, now);
        self.input.dead_slot = None;
        let press = self.input.touch_press.down((!hit.is_null()).then_some(hit), now, landing);
        self.show(press)
    }

    /// Makes `:active` follow the press.
    unsafe fn show(&mut self, press: PressChange<*mut Node>) -> TouchChange {
        let next = self.input.touch_press.shown().unwrap_or_default();
        let last = self.input.active;
        // A listener may add a class or stylesheet during pointerdown. The index filters
        // immediate commits only; the live state must exist for that listener's restyle.
        let commit = last != next && (self.css.tests_active(last) || self.css.tests_active(next));
        self.input.set_active(next);
        let leave = press.ended.filter(|_| std::mem::take(&mut self.input.press_told));
        let enter = press.started.map(|node| press_listener(node)).filter(|node| !node.is_null());
        if press.started.is_some() {
            self.input.press_told = enter.is_some();
        }
        TouchChange {
            commit,
            leave: leave.unwrap_or_default(),
            enter: enter.unwrap_or_default(),
            outside: std::ptr::null_mut(),
            wanted: false,
        }
    }

    /// Whether a drag on `hit` could scroll something around it. `touch-action` limits every
    /// scroller above it. The page behind a dialog or sheet does not count.
    unsafe fn can_scroll_under(&self, hit: *mut Node, host: bool) -> bool {
        if hit.is_null() {
            return false;
        }
        let (mut pan_x, mut pan_y) = (true, true);
        let mut node = hit;
        while !node.is_null() {
            let n = &*node;
            match n.computed.touch_action {
                1 => return false,
                2 => pan_y = false,
                3 => pan_x = false,
                _ => {}
            }
            // The page grows with its content, so its range is what does not fit in the viewport.
            if n.is_root {
                return (host && (pan_x || pan_y))
                    || (pan_y && !self.root_scroll_locked() && self.content_height() - self.viewport_h > 0.5);
            }
            if n.takes_scroll() {
                let (_, (x, y)) = self.node_scroll_metrics(node);
                if (pan_x && x > 0.) || (pan_y && y > 0.) {
                    return true;
                }
            }
            if n.kind == Tag::Modal || self.overlays.is_modal(node) {
                break;
            }
            node = n.parent;
        }
        host && (pan_x || pan_y)
    }

    /// The recycler put another row in `slot`: a press that began on the old row is not one on the new.
    pub(super) unsafe fn rebind_pressed_row(&mut self, slot: *mut Node, row: u32) {
        if self.input.pressed_row.is_some_and(|(at, old)| at == slot && old != row) {
            self.end_press_in(slot);
        }
    }

    /// `slot` shows another row now, so the touch on the old one is over: no look, and no click at
    /// lift for the new row or for anything around it.
    pub(super) unsafe fn end_press_in(&mut self, slot: *mut Node) {
        if !is_inside(self.touch_target(), slot) {
            return;
        }
        self.input.pressed_row = None;
        if self.input.touch_press.holds() {
            self.input.dead_slot = Some((slot, None));
        }
        self.input.touch_press.disown();
        let active = self.input.touch_press.shown().unwrap_or_default();
        self.input.set_active(active);
    }

    /// False for the click of a touch whose row left its list slot under the finger.
    pub unsafe fn takes_click(&self, node: *mut Node) -> bool {
        let Some((slot, _)) = self.input.dead_slot else { return true };
        !is_inside(node, slot) && !is_inside(slot, node)
    }
}

/// The nearest node at or around `node` that listens for `pressin` or `pressout`.
pub unsafe fn press_listener(mut node: *mut Node) -> *mut Node {
    while !node.is_null() && (*node).handlers & crate::style_keys::HANDLER_PRESS_STATE == 0 {
        node = (*node).parent;
    }
    node
}

unsafe fn is_inside(mut node: *mut Node, outer: *mut Node) -> bool {
    while !node.is_null() && node != outer {
        node = (*node).parent;
    }
    !node.is_null()
}
