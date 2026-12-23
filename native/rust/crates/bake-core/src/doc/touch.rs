//! The primary touch: from the host's facts to `:active` and the press signals.
use super::*;
use crate::press_intent::{Landing, PressChange};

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

    /// What the finger is on, also while its press still waits.
    pub fn touch_target(&self) -> *mut Node {
        self.input.press.owner().unwrap_or_default()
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
        let change = self.land(hit, now, landing);
        let wanted = landing != Landing::StoppedScroll
            && (self.css.tests_active(hit) || !press_listener(hit).is_null());
        TouchChange { wanted, ..change }
    }

    /// The finger left without a scroll or a drag.
    pub unsafe fn touch_lift(&mut self, x: f32, y: f32, now: u64) -> TouchChange {
        let outside = self.overlays.take_outside().filter(|&blocker| {
            crate::events::outside_at(&self.overlays, blocker, x, y)
        });
        let press = self.input.press.lift(now);
        TouchChange { outside: outside.unwrap_or_default(), ..self.show(press) }
    }

    /// A scroll or drag started, a second finger joined, the system took the touch, or the root closed.
    pub unsafe fn touch_cancel(&mut self) -> TouchChange {
        self.overlays.cancel_outside();
        let press = self.input.press.cancel();
        self.show(press)
    }

    /// The host's wake-up at [`Self::touch_deadline`]. An early or late one is harmless.
    pub unsafe fn touch_tick(&mut self, now: u64) -> TouchChange {
        let press = self.input.press.tick(now);
        self.show(press)
    }

    /// The time of the one wake-up the host has to set, or none to cancel it.
    pub fn touch_deadline(&self) -> Option<u64> {
        self.input.press.deadline()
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
                self.land(hit, 0, Landing::Still).commit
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

    unsafe fn land(&mut self, hit: *mut Node, now: u64, landing: Landing) -> TouchChange {
        if landing == Landing::StoppedScroll {
            self.overlays.cancel_outside();
        } else if !self.overlays.entries.is_empty() {
            self.overlays.begin_outside(hit);
        }
        self.input.pressed_row = pressed_row(hit);
        let press = self.input.press.down((!hit.is_null()).then_some(hit), now, landing);
        self.show(press)
    }

    /// Makes `:active` follow the press.
    unsafe fn show(&mut self, press: PressChange<*mut Node>) -> TouchChange {
        let next = self.input.press.shown().unwrap_or_default();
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
            if n.is_root || matches!(n.effective_view_kind(), VIEW_KIND_SCROLL | VIEW_KIND_LIST) {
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
            self.input.pressed_row = None;
            self.input.press.disown();
            let active = self.input.press.shown().unwrap_or_default();
            self.input.set_active(active);
        }
    }
}

/// The nearest node at or around `node` that listens for `pressin` or `pressout`.
pub unsafe fn press_listener(mut node: *mut Node) -> *mut Node {
    while !node.is_null() && (*node).handlers & crate::style_keys::HANDLER_PRESS_STATE == 0 {
        node = (*node).parent;
    }
    node
}

/// The nearest list slot around `node` and the row it shows.
unsafe fn pressed_row(mut node: *mut Node) -> Option<(*mut Node, u32)> {
    while !node.is_null() {
        if let crate::node::ListSlotBinding::Bound { row, .. } = (*node).list_slot_binding {
            return Some((node, row));
        }
        node = (*node).parent;
    }
    None
}
