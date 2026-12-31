//! ScrollView wheel lifecycle. Never retain node pointers across JS callbacks or frames.
use super::{
    BakeDesktopHost,
    wheel::{QUIET_MS, Wheel, interval, snap},
};
use bake_core::{node::Node, tags::VIEW_KIND_SCROLL};
use smallvec::SmallVec;

pub(super) struct WheelStop {
    id: u64,
    offset: (f32, f32),
}

fn step(node: &Node, horizontal: bool) -> Option<f32> {
    let frame = node.applied.frame.unwrap_or_default();
    interval(
        node.get_attr("data-bake-snap-interval"),
        node.get_attr("data-bake-paging") == Some("true"),
        if horizontal { frame.w } else { frame.h },
    )
}

fn horizontal(node: &Node) -> bool {
    node.get_attr("data-bake-scroll-horizontal") == Some("true")
}

impl BakeDesktopHost {
    pub(crate) fn handle_wheel(
        &mut self, phase: gpui::TouchPhase, x: f32, y: f32, dx: f32, dy: f32,
    ) -> bool {
        if matches!(phase, gpui::TouchPhase::Started) {
            // GPUI can send Started with no delta. Wait for the first
            // accepted movement to identify the scroller it supersedes.
            self.wheel_contact_started = true;
        }
        let moved = self.handle_scroll(x, y, dx, dy);
        if matches!(phase, gpui::TouchPhase::Ended) {
            if !self.wheel_contact_started {
                self.end_wheel_drag();
            }
            self.wheel_contact_started = false;
        }
        moved
    }

    fn wheel_event(&mut self, id: u64, event: &str, expected: Option<(f32, f32)>) {
        let Some(node) = self.live_node(id) else {
            return;
        };
        unsafe {
            if (*node).effective_view_kind() == VIEW_KIND_SCROLL
                && (*node).get_attr("data-bake-scroll-drag") == Some("true")
                && expected.is_none_or(|offset| offset == ((*node).scroll_x, (*node).scroll_y))
                && self.dispatch_scroll(node, event)
            {
                self.commit_current();
            }
        }
    }

    pub(crate) fn end_wheel_drag(&mut self) {
        if let Some(wheel) = self.wheels.last_mut().filter(|w| w.dragging) {
            wheel.dragging = false;
            wheel.due = self.state.now_ms() + QUIET_MS;
            let id = wheel.id;
            self.wheel_event(id, "scrollenddrag", None);
        }
    }

    /// A begin handler can remove the target before the first delta is applied.
    pub(super) fn begin_wheel(&mut self, node: *mut Node, offset: (f32, f32)) -> bool {
        let n = unsafe { &*node };
        let id = u64::from(n.layout_id);
        if n.get_attr("data-bake-scroll-drag") != Some("true") && step(n, horizontal(n)).is_none() {
            return true;
        }
        let due = self.state.now_ms() + QUIET_MS;
        let new_contact = std::mem::take(&mut self.wheel_contact_started);
        if let Some(wheel) = self.wheels.last_mut().filter(|w| w.id == id && !new_contact) {
            wheel.due = due;
            wheel.offset = offset;
            return true;
        }
        self.end_wheel_drag();
        // Only this view's next movement replaces its pending stop.
        self.wheels.retain(|wheel| wheel.id != id);
        self.wheels.push(Wheel {
            id,
            due,
            dragging: true,
            offset,
        });
        self.wheel_event(id, "scrollbegindrag", None);
        if self.live_node(id) != Some(node) {
            self.wheels.pop();
            return false;
        }
        true
    }

    /// Settle every due view before this frame's scroll events. Keep stops
    /// in order so momentumscrollend follows the corresponding scroll.
    pub(super) fn settle_wheels(&mut self, now: f64) -> SmallVec<[WheelStop; 2]> {
        let mut settled = SmallVec::new();
        let mut i = 0;
        while i < self.wheels.len() {
            if now < self.wheels[i].due {
                i += 1;
                continue;
            }
            let wheel = self.wheels.remove(i);
            if wheel.dragging {
                self.wheel_event(wheel.id, "scrollenddrag", None);
            }
            if let Some(stop) = self.settle_wheel(wheel) {
                settled.push(stop);
            }
        }
        settled
    }

    /// Programmatic movement during the quiet period takes precedence.
    fn settle_wheel(&mut self, wheel: Wheel) -> Option<WheelStop> {
        let node = self.live_node(wheel.id)?;
        unsafe {
            let n = &*node;
            if n.effective_view_kind() != VIEW_KIND_SCROLL || n.holds_scroll() {
                return None;
            }
            let (mut x, mut y) = (n.scroll_x, n.scroll_y);
            if (x, y) != wheel.offset {
                // A scroll from the app supersedes both the snap and its completion event.
                return None;
            }
            let horizontal = horizontal(n);
            if let Some(step) = step(n, horizontal) {
                let (_, (max_x, max_y)) = self.doc.node_scroll_metrics(node);
                if horizontal {
                    x = snap(x, max_x, step);
                } else {
                    y = snap(y, max_y, step);
                }
                if (x, y) != wheel.offset {
                    self.set_live_scroll(node, x, y);
                    self.commit_current();
                }
            }
            Some(WheelStop { id: wheel.id, offset: (x, y) })
        }
    }

    pub(super) fn finish_wheel(&mut self, stop: &WheelStop) {
        // Release handlers can move an earlier view before tell_scrolls drains
        // the queue. Only moves during delivery are still queued here.
        if !self.doc.host.scrolled.nodes().contains(&stop.id) {
            self.wheel_event(stop.id, "momentumscrollend", Some(stop.offset));
        }
    }
}
