use super::*;

// Scalar bridge values in CSS pixels and milliseconds. Phase order matches the JSI reader.
// `height` / `target` hold overlap with the focused surface; `screen_x` / `screen_y` /
// `frame_width` / `frame_height` hold the OS keyboard frame in window coordinates (React Native
// `endCoordinates`).
#[derive(Default, Clone, Copy, Debug, PartialEq)]
pub struct KeyboardFrame {
    pub height: f64,
    pub target: f64,
    pub inset: f64,
    pub progress: f64,
    pub duration: f64,
    pub phase: u8,
    pub visible: bool,
    pub screen_x: f64,
    pub screen_y: f64,
    pub frame_width: f64,
    pub frame_height: f64,
}

const HIDDEN: u8 = 0;
const SHOWN: u8 = 1;
const WILL_SHOW: u8 = 2;
const WILL_HIDE: u8 = 3;
const MOVE: u8 = 4;
const PADDING: u8 = 1;
const HEIGHT: u8 = 2;
const POSITION: u8 = 3;
const STICKY: u8 = 4;
const TOOLBAR: u8 = 5;
const SCROLL: u8 = 6;
const SCROLL_PLAN: u8 = 7;

#[derive(Clone, Copy)]
struct ScrollPlan {
    from: f32,
    to: f32,
    clearance: f32,
    hiding: bool,
}

// Also emitted for JS scroll plans and Web by tools/codegen/keyboard.ts.
fn reveal_delta(top: f32, bottom: f32, start: f32, end: f32, keyboard: f32, gap: f32) -> f32 {
    let below = bottom - (f32::min(end, keyboard) - gap);
    if below > 0. { below } else { f32::min(top - start, 0.) }
}

#[derive(Clone, Copy)]
struct Binding {
    node: *mut Node,
    kind: u8,
    offset: f32,
    closed: f32,
    layout: f32,
    y: f32,
    suspended: bool,
    scroll: Option<ScrollPlan>,
}

impl Binding {
    fn update(&mut self, frame: KeyboardFrame) {
        let height = frame.height as f32;
        let progress = frame.progress as f32;
        let lift = (height - self.offset).max(0.);
        self.y = match self.kind {
            // Preserve the last settled box during motion. Translate only the residual.
            PADDING | HEIGHT => {
                if matches!(frame.phase, HIDDEN | SHOWN) {
                    self.layout = lift;
                }
                self.layout - lift
            }
            POSITION => -lift,
            TOOLBAR => -lift + self.closed * (1. - progress),
            STICKY => -height + self.offset * progress + self.closed * (1. - progress),
            SCROLL if frame.phase == MOVE => self.scroll.map_or(0., |plan| {
                let fraction = if plan.hiding { 1. - progress } else { progress };
                (plan.from - plan.to) * fraction
            }),
            SCROLL => {
                self.scroll = None;
                if frame.phase != WILL_HIDE {
                    self.layout = if frame.visible {
                        (frame.target.max(frame.height) as f32 + self.offset).max(0.)
                    } else { 0. };
                }
                0.
            }
            _ => 0.,
        };
    }
}

#[derive(Default)]
pub struct KeyboardSignal {
    pub frame: KeyboardFrame,
    pub observers: u8,
    bindings: Vec<Binding>,
    window: (f32, f32),
    hiding: bool,
}

impl KeyboardSignal {
    pub(super) fn remove(&mut self, node: *mut Node) -> Option<f32> {
        let i = self.bindings.iter().position(|b| b.node == node)?;
        Some(self.bindings.swap_remove(i).layout)
    }

    fn active(&self, node: *mut Node) -> Option<&Binding> {
        self.bindings.iter().find(|b| b.node == node && !b.suspended)
    }

    pub(super) fn layout(&self, node: *mut Node, style: &mut StyleComputed, viewport: f32) {
        let Some(b) = self.active(node).filter(|b| b.layout > 0.) else { return };
        if b.kind == HEIGHT {
            style.height = Dim::Point((viewport - b.layout).max(0.));
            style.max_height = style.height;
        } else {
            style.padding_bottom = match (b.kind, style.padding_bottom) {
                (PADDING, Dim::Point(px)) => Dim::Point(px + b.layout),
                (PADDING, Dim::Percent(p)) => Dim::Calc(b.layout, p),
                (PADDING, Dim::Calc(px, p)) => Dim::Calc(px + b.layout, p),
                _ => Dim::Point(b.layout),
            };
        }
    }
}

impl DocCore {
    unsafe fn keyboard_layout_dirty(&mut self, node: *mut Node) {
        mark_dirty(node, DIRTY_LAYOUT);
        self.layout_state.invalidate();
    }

    // The renderer may reuse the same slot subtree without repeating unchanged props.
    pub(super) unsafe fn refresh_keyboard_slots(&mut self) {
        for i in 0..self.keyboard.bindings.len() {
            let b = &mut self.keyboard.bindings[i];
            let node = b.node;
            let suspended = crate::node::is_in_unbound_list_slot(node);
            if suspended != b.suspended {
                b.suspended = suspended;
                b.scroll = None;
                b.update(self.keyboard.frame);
                (*node).keyboard_y = if suspended { 0. } else { b.y };
                if b.layout != 0. { self.keyboard_layout_dirty(node); }
                mark_dirty(node, DIRTY_TRANSFORM);
            }
        }
    }

    /// # Safety
    /// The node must be live and owned by this document.
    pub unsafe fn bind_keyboard(&mut self, node: *mut Node, kind: u8, offset: f32, closed: f32) {
        // Opening supplies clearance and a viewport delta. Android can deliver the
        // offset to core without a JS scroll event, so only the node knows the origin.
        // Dismissal supplies the original absolute destination.
        if kind == SCROLL_PLAN {
            let phase = self.keyboard.frame.phase;
            if matches!(phase, WILL_SHOW | WILL_HIDE | MOVE) && offset.is_finite() && closed.is_finite() {
                let (_, (_, max)) = self.node_scroll_metrics(node);
                let hiding = self.keyboard.hiding;
                if let Some(b) = self.keyboard.bindings.iter_mut().find(|b|
                    b.kind == SCROLL && !b.suspended && (*b.node).parent == node
                ) {
                    let from = (*node).scroll_y;
                    let to = if hiding { closed } else { from + closed };
                    b.scroll = Some(ScrollPlan { from, to: to.clamp(0., max), clearance: offset, hiding });
                }
            }
            return;
        }
        let old = self.keyboard.remove(node);
        (*node).keyboard_y = 0.;
        let mut layout = 0.;
        if (PADDING..=SCROLL).contains(&kind) && offset.is_finite() && closed.is_finite()
            && (kind != TOOLBAR || (offset >= 0. && closed >= 0.))
        {
            let mut b = Binding { node, kind, offset, closed, layout, y: 0., scroll: None,
                suspended: crate::node::is_in_unbound_list_slot(node) };
            b.update(self.keyboard.frame);
            if !b.suspended { (*node).keyboard_y = b.y; }
            layout = b.layout;
            self.keyboard.bindings.push(b);
        }
        if old.unwrap_or_default() != 0. || layout != 0. { self.keyboard_layout_dirty(node); }
        mark_dirty(node, DIRTY_TRANSFORM);
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Returns whether JS observes this phase. No renderer work on motion frames.
    /// # Safety
    /// Call on the document thread outside host callbacks and patches.
    pub unsafe fn keyboard_frame(&mut self, mut next: KeyboardFrame) -> bool {
        fn round(v: f64, unit: f64) -> f64 { (v.max(0.) * unit).round() / unit }
        fn round_signed(v: f64, unit: f64) -> f64 { if v.is_finite() { (v * unit).round() / unit } else { 0. } }
        next.height = round(next.height, 100.);
        next.target = round(next.target, 100.);
        next.inset = round(next.inset, 100.);
        next.progress = round(next.progress, 1000.).min(1.);
        next.duration = round(next.duration, 100.);
        next.screen_x = round_signed(next.screen_x, 100.);
        next.screen_y = round_signed(next.screen_y, 100.);
        next.frame_width = round(next.frame_width, 100.);
        next.frame_height = round(next.frame_height, 100.);
        let window = (self.viewport_w, self.viewport_h);
        if next == self.keyboard.frame && window == self.keyboard.window { return false; }
        if next.phase != MOVE { self.keyboard.hiding = next.phase == WILL_HIDE; }
        self.keyboard.frame = next;
        self.keyboard.window = window;
        let mut layout = false;
        let mut settled = false;
        for i in 0..self.keyboard.bindings.len() {
            let b = &mut self.keyboard.bindings[i];
            if b.suspended { continue; }
            let old = *b;
            b.update(next);
            let node = old.node;
            (*node).keyboard_y = b.y;
            let resized = old.layout != b.layout;
            if let Some(plan) = old.scroll.filter(|_| matches!(next.phase, HIDDEN | SHOWN)) {
                // Queue the reset before the imperative scroll flushes the Android batch.
                let parent = (*node).parent;
                if !parent.is_null() && !(*node).view.is_null() {
                    self.apply_view_transform(node, false);
                    // Re-measure after removing the motion transform. The viewport,
                    // focus, keyboard target or user scroll may have changed mid-flight.
                    let field = self.input.focused;
                    let current = (*parent).scroll_y;
                    let y = if next.phase == HIDDEN {
                        plan.to
                    } else if !plan.hiding && contains_node(node, field) {
                        let rect = self.node_rect(field);
                        let port = self.node_rect(parent);
                        // Modal nodes lay out in window coordinates (`modal_viewport`), never the
                        // embedded card's root height. Compare against the keyboard's real window
                        // top (`screen_y`), falling back to the modal viewport height minus overlap.
                        let keyboard_top = if self.is_in_modal_overlay(field) {
                            if next.frame_height > 0. || next.screen_y > 0. {
                                next.screen_y as f32
                            } else {
                                self.overlays.modal_viewport().map_or(window.1, |vp| vp.size.1)
                                    - next.height as f32
                            }
                        } else {
                            window.1 - next.height as f32
                        };
                        current + reveal_delta(rect.y, rect.y + rect.h, port.y, port.y + port.h,
                            keyboard_top, plan.clearance)
                    } else {
                        plan.to.max(current)
                    };
                    self.scroll_to(parent, (*parent).scroll_x, y, false);
                    settled = true;
                }
            } else if !resized && b.y != old.y && !(*node).view.is_null() {
                self.apply_view_transform(node, true);
            }
            if resized {
                layout = true;
                self.keyboard_layout_dirty(node);
                mark_dirty(node, DIRTY_TRANSFORM);
            }
        }
        if layout { self.commit(window.0, window.1); } else if settled { self.host.on_commit_end(); }
        self.keyboard.observers & (if next.phase == MOVE { 1 } else { 3 }) != 0
    }
}

#[cfg(test)]
#[path = "keyboard_tests.rs"]
mod tests;
