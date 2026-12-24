use super::*;
use crate::paint_order::scrolls_with;

mod focus_scroll;
pub use focus_scroll::SCROLL_FOCUS;

// Scalar bridge values in CSS pixels and milliseconds. Phase order matches the JSI reader.
#[derive(Default, Clone, Copy, Debug, PartialEq)]
pub struct KeyboardFrame {
    pub height: f64,
    pub target: f64,
    /// The part of `height` that the window has already moved up by (Android's adjustPan). What makes the page
    /// shorter ignores it: a shorter page would need less of it, and the two would push each other.
    pub pan: f64,
    pub inset: f64,
    pub progress: f64,
    pub duration: f64,
    pub phase: u8,
    pub visible: bool,
}

impl KeyboardFrame {
    /// What is left of `height` or `target` after the pan. Bars stand on that, and the page is told it.
    pub fn uncovered(&self, height: f64) -> f64 {
        ((height - self.pan).max(0.) * 100.).round() / 100.
    }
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
    // The offset before the first scroll to a focused field. The page goes back to it on hide.
    origin: Option<f32>,
}

impl Binding {
    fn update(&mut self, frame: KeyboardFrame) {
        let height = frame.height as f32;
        let progress = frame.progress as f32;
        let left = frame.uncovered(frame.height) as f32;
        let layout = (height - self.offset).max(0.);
        let lift = (left - self.offset).max(0.);
        self.y = match self.kind {
            // Preserve the last settled box during motion. Translate only the residual.
            PADDING | HEIGHT => {
                if matches!(frame.phase, HIDDEN | SHOWN) {
                    self.layout = layout;
                }
                self.layout - layout
            }
            POSITION => -lift,
            TOOLBAR => -lift + self.closed * (1. - progress),
            STICKY => -left + self.offset * progress + self.closed * (1. - progress),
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
    pub(super) fn remove(&mut self, node: *mut Node) -> Option<(f32, Option<f32>)> {
        let i = self.bindings.iter().position(|b| b.node == node)?;
        let old = self.bindings.swap_remove(i);
        Some((old.layout, old.origin))
    }

    fn active(&self, node: *mut Node) -> Option<&Binding> {
        self.bindings.iter().find(|b| b.node == node && !b.suspended)
    }

    /// Whether `scroll` is a `KeyboardAwareScrollView`: its content has the binding.
    pub(super) fn scrolls(&self, scroll: *mut Node) -> bool {
        self.bindings.iter().any(|b| b.kind == SCROLL && unsafe { (*b.node).parent } == scroll)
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
                b.origin = None;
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
                let field = self.input.focused;
                if let Some(b) = self.keyboard.bindings.iter_mut().find(|b|
                    b.kind == SCROLL && !b.suspended && (*b.node).parent == node
                ) {
                    let from = (*node).scroll_y;
                    let to = if hiding {
                        closed
                    } else if contains_node(b.node, field) && !scrolls_with(field, node) {
                        from // Scrolling would move the page and not the field.
                    } else {
                        from + closed
                    };
                    b.scroll = Some(ScrollPlan { from, to: to.clamp(0., max), clearance: offset, hiding });
                }
            }
            return;
        }
        let parent = (*node).parent;
        let scrolled = !parent.is_null() && self.keyboard.scrolls(parent);
        let (old, origin) = self.keyboard.remove(node).unwrap_or_default();
        (*node).keyboard_y = 0.;
        let mut layout = 0.;
        if (PADDING..=SCROLL).contains(&kind) && offset.is_finite() && closed.is_finite()
            && (kind != TOOLBAR || (offset >= 0. && closed >= 0.))
        {
            let mut b = Binding { node, kind, offset, closed, layout, y: 0., scroll: None, origin,
                suspended: crate::node::is_in_unbound_list_slot(node) };
            b.update(self.keyboard.frame);
            if !b.suspended { (*node).keyboard_y = b.y; }
            layout = b.layout;
            self.keyboard.bindings.push(b);
        }
        if old != 0. || layout != 0. { self.keyboard_layout_dirty(node); }
        if !parent.is_null() && scrolled != self.keyboard.scrolls(parent) { mark_dirty(parent, DIRTY_HANDLERS); }
        mark_dirty(node, DIRTY_TRANSFORM);
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Returns whether JS observes this phase. No renderer work on motion frames.
    /// # Safety
    /// Call on the document thread outside host callbacks and patches.
    pub unsafe fn keyboard_frame(&mut self, mut next: KeyboardFrame) -> bool {
        fn round(v: f64, unit: f64) -> f64 { (v.max(0.) * unit).round() / unit }
        next.height = round(next.height, 100.);
        next.target = round(next.target, 100.);
        next.pan = round(next.pan, 100.);
        next.inset = round(next.inset, 100.);
        next.progress = round(next.progress, 1000.).min(1.);
        next.duration = round(next.duration, 100.);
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
                    } else if plan.hiding || !contains_node(node, field) {
                        plan.to.max(current)
                    } else {
                        current + self.reveal(field, parent, next.height, plan.clearance)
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
mod tests {
    use super::*;
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;

    fn frame(phase: u8, height: f64) -> KeyboardFrame {
        KeyboardFrame { height, phase, progress: height / 300., target: 300., visible: height > 0., ..Default::default() }
    }

    unsafe fn view(doc: &mut Doc<MockHostConfig>, parent: *mut Node, kind: Tag) -> *mut Node {
        let n = doc.create_baked_node(kind);
        doc.insert_node(parent, n, null_mut());
        n
    }

    // In content coordinates, every offset in this interval reveals the entire
    // 40px field. The nearest such offset preserves as much user scroll as possible.
    fn reveals(bottom: f32, gap: f32, edge: f32, y: f32, current: f32, max: f32) -> bool {
        let first = bottom + gap - edge;
        let last = bottom - 40.;
        let visible = (bottom - y + gap <= edge || y == max) && (last >= y || y == 0.);
        visible && y == current.clamp(first, last).clamp(0., max)
    }

    #[test]
    fn band_rejects_absolute_delta_missing_offset_and_both_upward_suppressions() {
        let valid = |bottom, y| reveals(bottom, 20., 500., y, 260., 400.);
        assert!(!valid(820., 80.)); // delta used as destination
        assert!(!valid(820., 320.)); // no bottomOffset
        for smooth in [true, false] {
            assert!(!valid(120., 260.)); // ignore all negative deltas
            let gated = if smooth { 80. } else { 260. };
            assert_eq!(valid(120., gated), smooth); // opening must also move up
        }
    }

    #[test]
    fn toolbar_tracks_both_directions_and_rejects_a_zero_closed_offset() {
        for bar in [44., 63.5] {
            for i in (0..=100).chain((0..100).rev()) {
                let progress = i as f32 / 100.;
                let height = 300. * progress;
                let keyboard_top = 800. - height;
                let valid = |y: f32| {
                    let bottom = 800. + y;
                    bottom - bar >= keyboard_top - bar * progress - 0.0001
                        && (i != 100 || bottom == keyboard_top)
                };
                if i == 0 { assert!(!valid(0.)); }
                for offset in [0., 12.] {
                    let mut b = Binding { kind: TOOLBAR, offset, closed: bar, layout: 0.,
                        y: 0., node: null_mut(), suspended: false, scroll: None, origin: None };
                    b.update(KeyboardFrame { progress: progress as f64, ..frame(MOVE, height as f64) });
                    if offset == 0. { assert!(valid(b.y), "frame {i}, y={}", b.y); }
                    let bottom = 800. + b.y;
                    let expected = (keyboard_top + offset).min(800.) + bar - bar * progress;
                    assert!((bottom - expected).abs() < 0.0001);
                }
            }
        }
    }

    #[test]
    fn a_window_that_moved_up_lowers_the_bars_and_leaves_the_page_as_long_as_it_was() {
        let update = |kind, pan| {
            let mut b = Binding {
                node: std::ptr::null_mut(), kind, offset: 20., closed: 0., layout: 0., y: 0., suspended: false, scroll: None,
                origin: None,
            };
            b.update(KeyboardFrame { pan, ..frame(SHOWN, 300.) });
            (b.layout, b.y)
        };
        for kind in [PADDING, HEIGHT, SCROLL] {
            assert_eq!(update(kind, 120.), update(kind, 0.), "kind {kind}");
            assert_ne!(update(kind, 120.).0, 0., "kind {kind}");
        }
        for kind in [POSITION, STICKY, TOOLBAR] {
            assert_eq!(update(kind, 0.), (0., -280.), "kind {kind}");
            assert_eq!(update(kind, 120.), (0., -160.), "kind {kind}");
        }
        assert_eq!(update(POSITION, 400.).1, 0., "never below its own place");
        let far = KeyboardFrame { pan: 120.004, ..frame(SHOWN, 300.) };
        assert_eq!((far.uncovered(300.), far.uncovered(100.)), (180., 0.));
    }

    #[test]
    fn invalid_toolbar_binding_clears_previous_transform() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let bar = view(&mut doc, root, Tag::View);
            doc.keyboard_frame(frame(SHOWN, 300.));
            for bad in [-1., f32::INFINITY, f32::NEG_INFINITY, f32::NAN] {
                for (opened, closed) in [(bad, 44.), (0., bad)] {
                    doc.bind_keyboard(bar, TOOLBAR, 0., 44.);
                    assert_eq!((*bar).keyboard_y, -300.);
                    doc.bind_keyboard(bar, TOOLBAR, opened, closed);
                    assert!(doc.keyboard.active(bar).is_none());
                    assert_eq!((*bar).keyboard_y, 0.);
                }
            }
        }
    }

    #[test]
    fn reveal_uses_the_nearer_edge_and_prefers_the_bottom_for_oversized_fields() {
        assert_eq!(reveal_delta(450., 500., 100., 480., 600., 12.), 32.);
        assert_eq!(reveal_delta(50., 510., 100., 600., 500., 12.), 22.);
        assert_eq!(reveal_delta(50., 488., 100., 600., 500., 12.), -50.);
        assert_eq!(reveal_delta(100., 488., 100., 600., 500., 12.), 0.);
        // A field that fits: the same cases as in Android's `BakeScrollMathTest`.
        for (top, bottom, delta) in [(150., 200., 0.), (100., 468., 0.), (450., 500., 32.), (600., 650., 182.), (50., 90., -50.)] {
            assert_eq!(reveal_delta(top, bottom, 100., 480., 600., 12.), delta, "{top}..{bottom}");
        }
    }

    #[test]
    fn opening_scroll_is_visible_and_minimal_at_the_live_offset() {
        // Absolute content coordinates are the independent model, including after a resize.
        for (start, current, bottom, height, viewport) in [
            (260_f32, 260., 820_f32, 300., 800.), // partially obscured
            (260., 260., 700., 300., 800.), // already clear
            (260., 260., 120., 300., 800.), // above the scrollport
            (260., 260., 750., 300., 800.), // only the clearance is obscured
            (260., 260., 1180., 300., 800.), // clamped
            (260., 370., 820., 300., 800.), // user scrolled during the animation
            (260., 420., 820., 300., 800.), // past the new maximum
            (260., 260., 700., 380., 800.), // retarget now obscures the field
            (260., 260., 820., 240., 800.), // shorter keyboard retarget
            (260., 260., 820., 200., 700.), // resized viewport with residual overlap
            (260., 260., 820., 0., 500.), // adjustResize, no overlap
        ] {
            unsafe {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                let root = doc.root;
                let scroll = view(&mut doc, root, Tag::ScrollView);
                let content = view(&mut doc, scroll, Tag::View);
                let field = view(&mut doc, content, Tag::TextInput);
                doc.set_attr(scroll, "style", Some("position:relative;height:100%")); // holds the field
                doc.set_attr(content, "style", Some("height:1200px;flex-shrink:0"));
                doc.set_attr(field, "style", Some("position:absolute;box-sizing:border-box;height:40px"));
                doc.set_style(field, StyleKey::Top, (bottom - 40.) as f64, UNIT_POINT);
                let gap: f32 = 20.;
                doc.bind_keyboard(content, SCROLL, gap + 10., 0.); // extra space is only padding
                doc.commit(390., 800.);
                doc.focus_node(field, true);
                doc.set_scroll_offset(scroll, 0., start);
                doc.keyboard_frame(frame(WILL_SHOW, 1.));
                let delta = start.clamp(bottom + gap - 500., bottom - 40.) - start;
                doc.bind_keyboard(scroll, SCROLL_PLAN, gap, delta);
                doc.keyboard_frame(frame(MOVE, 150.));
                assert_eq!((*content).keyboard_y, -delta.min(400. - start) / 2.);
                doc.set_scroll_offset(scroll, 0., current);
                doc.commit(390., viewport);
                doc.keyboard_frame(KeyboardFrame { visible: true, target: height, ..frame(SHOWN, height) });

                let edge = viewport - height as f32;
                let max = 1200. - viewport;
                let actual = (*scroll).scroll_y;
                let rect = doc.node_rect(field);
                assert_eq!(rect.h, 40.);
                assert_eq!(rect.y + rect.h, bottom - actual);
                assert!(reveals(bottom, gap, edge, actual, current, max), "bottom={bottom}, y={actual}");
            }
        }
    }

    #[test]
    fn the_host_learns_which_scroll_view_follows_the_keyboard() {
        use crate::style_keys::HANDLER_KEYBOARD_SCROLL;
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let plain = view(&mut doc, root, Tag::ScrollView);
            view(&mut doc, plain, Tag::View);
            let aware = view(&mut doc, root, Tag::ScrollView);
            let content = view(&mut doc, aware, Tag::View);
            let flag = |node: *mut Node| (*node).applied.handlers.unwrap_or(0) & HANDLER_KEYBOARD_SCROLL != 0;
            doc.commit(390., 800.);
            assert!(!flag(plain) && !flag(aware), "nothing is bound");
            // `enabled` turns the binding on and off on a mounted view.
            for (kind, expected) in [(SCROLL, true), (0, false), (SCROLL, true), (PADDING, false)] {
                doc.bind_keyboard(content, kind, 24., 0.);
                doc.commit(390., 800.);
                assert_eq!(flag(aware), expected, "kind {kind}");
                assert!(!flag(plain), "the other scroll view");
            }
        }
    }

    #[test]
    fn a_bound_content_that_moves_takes_the_mark_to_the_other_scroll_view() {
        use crate::style_keys::HANDLER_KEYBOARD_SCROLL;
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let (from, to) = (view(&mut doc, root, Tag::ScrollView), view(&mut doc, root, Tag::ScrollView));
            let content = view(&mut doc, from, Tag::View);
            doc.bind_keyboard(content, SCROLL, 24., 0.);
            doc.commit(390., 800.);
            let flags = || [from, to].map(|n| (*n).applied.handlers.unwrap_or(0) & HANDLER_KEYBOARD_SCROLL != 0);
            assert_eq!(flags(), [true, false], "before the move");
            doc.insert_node(to, content, null_mut());
            doc.commit(390., 800.);
            assert_eq!(flags(), [false, true], "after the move, without a new binding");
            doc.remove_node(to, content);
            doc.commit(390., 800.);
            assert_eq!(flags(), [false, false], "after the content is gone");
        }
    }

    // Every motion frame places the field between its two settled screen positions.
    // The last translation and the real scroll must trade places in one host commit.
    #[test]
    fn scroll_follows_keyboard_and_settles_without_a_flash() {
        use bake_host::HostCall;
        for modal in [false, true] {
            unsafe {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                let mut parent = doc.root;
                if modal {
                    parent = view(&mut doc, parent, Tag::Modal);
                    doc.show_modal(parent);
                }
                let scroll = view(&mut doc, parent, Tag::ScrollView);
                let content = view(&mut doc, scroll, Tag::View);
                let field = view(&mut doc, content, Tag::TextInput);
                doc.set_style(scroll, StyleKey::Height, 500., UNIT_POINT);
                doc.set_style(content, StyleKey::Height, 900., UNIT_POINT);
                doc.set_style(content, StyleKey::FlexShrink, 0., UNIT_POINT);
                doc.set_attr(field, "style", Some("margin-top:690px;box-sizing:border-box;height:40px;flex-shrink:0"));
                doc.bind_keyboard(content, SCROLL, 20., 0.);
                doc.commit(390., 844.);
                assert_eq!(doc.node_rect(field).h, 40.);
                doc.focus_node(field, true);
                doc.scroll_to(scroll, 0., 40., false);
                doc.keyboard.observers = 2;
                let initial = doc.node_rect(field).y;
                for opening in [true, false] {
                    let (from, to) = if opening { (40., 250.) } else { (270., 40.) };
                    // A user scroll while shown changes the starting position for dismissal.
                    if !opening { doc.scroll_to(scroll, 0., from, false); }
                    let mut start = frame(if opening { WILL_SHOW } else { WILL_HIDE }, if opening { 0. } else { 300. });
                    start.visible = true;
                    if !opening { start.target = 0.; }
                    assert!(doc.keyboard_frame(start));
                    if opening {
                        doc.bind_keyboard(scroll, SCROLL_PLAN, 20., to - from);
                    } else {
                        doc.bind_keyboard(scroll, SCROLL_PLAN, from, to);
                    }
                    let layouts = doc.layout_runs;
                    let writes = doc.host.direct_gpu_calls;
                    let mut last = initial + 40. - from;
                    for i in 1..=50 {
                        let height = if opening { i * 6 } else { 300 - i * 6 };
                        assert!(!doc.keyboard_frame(frame(MOVE, height as f64)));
                        let y = doc.node_rect(field).y;
                        let expected = initial + 40. - from + (from - to) * i as f32 / 50.;
                        assert!((y - expected).abs() < 0.01, "modal={modal}, opening={opening}, frame {i}: {y} vs {expected}");
                        assert!((y - last).abs() <= 7. && (y - last) * (from - to) > 0.);
                        assert_eq!((*scroll).scroll_y, from);
                        last = y;
                    }
                    assert_eq!(doc.layout_runs, layouts);
                    assert_eq!(doc.host.direct_gpu_calls - writes, 50);
                    doc.host.calls.clear();
                    let end = if opening { frame(SHOWN, 300.) } else { KeyboardFrame::default() };
                    assert!(doc.keyboard_frame(end));
                    assert_eq!((*content).applied.transform.unwrap().ty, 0.);
                    assert_eq!((*scroll).scroll_y, to);
                    assert!((doc.node_rect(field).y - last).abs() < 0.01);
                    let calls = &doc.host.calls;
                    assert!(calls.iter().any(|c| matches!(c, HostCall::SetScrollTo { y, animated: false, .. } if *y == to)));
                    assert!(calls.iter().any(|c| matches!(c, HostCall::SetTransform { transform, .. } if transform.ty == 0.)));
                    assert_eq!(calls.iter().filter(|c| matches!(c, HostCall::OnCommitEnd)).count(), 1);
                    assert!(matches!(calls.last(), Some(HostCall::OnCommitEnd)));
                }
            }
        }
    }

    #[test]
    fn scroll_inset_survives_dismissal_and_the_plan_expires_at_rest() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let scroll = view(&mut doc, root, Tag::ScrollView);
            let content = view(&mut doc, scroll, Tag::View);
            doc.set_style(scroll, StyleKey::Height, 200., UNIT_POINT);
            doc.bind_keyboard(content, SCROLL, 20., 0.);
            doc.commit(390., 844.);
            let height = || (*content).applied.frame.unwrap().h;
            assert_eq!(height(), 0.);
            doc.keyboard_frame(frame(WILL_SHOW, 1.));
            assert_eq!(height(), 320.);
            doc.bind_keyboard(scroll, SCROLL_PLAN, 0., 80.);
            doc.keyboard_frame(frame(SHOWN, 300.));
            doc.scroll_to(scroll, 0., 60., false);
            doc.bind_keyboard(scroll, SCROLL_PLAN, 60., 90.);
            doc.keyboard_frame(frame(MOVE, 240.));
            assert_eq!((*content).keyboard_y, 0.);
            doc.keyboard_frame(KeyboardFrame { target: 0., ..frame(WILL_HIDE, 240.) });
            assert_eq!(height(), 320.);
            doc.keyboard_frame(frame(MOVE, 180.));
            doc.bind_keyboard(scroll, SCROLL_PLAN, 60., -10.);
            doc.keyboard_frame(frame(MOVE, 75.));
            assert_eq!((*content).keyboard_y, 45.);
            doc.keyboard_frame(KeyboardFrame::default());
            assert_eq!(height(), 0.);
            assert_eq!((*scroll).scroll_y, 0.);
        }
    }

    #[test]
    fn scroll_plan_targets_only_its_content_and_preserves_horizontal_scroll() {
        use bake_host::HostCall;
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let other = view(&mut doc, root, Tag::View);
            doc.bind_keyboard(other, SCROLL, 0., 0.);
            let scroll = view(&mut doc, root, Tag::ScrollView);
            let sibling = view(&mut doc, scroll, Tag::View);
            let content = view(&mut doc, scroll, Tag::View);
            doc.set_attr(scroll, "style", Some("width:200px;height:200px"));
            doc.set_attr(content, "style", Some("width:500px;height:600px;flex-shrink:0"));
            doc.bind_keyboard(scroll, POSITION, 0., 0.);
            doc.bind_keyboard(sibling, STICKY, 12., 8.);
            doc.bind_keyboard(content, SCROLL, 0., 0.);
            doc.commit(390., 844.);
            doc.keyboard_frame(frame(WILL_SHOW, 1.));
            doc.scroll_to(scroll, 30., 40., false);
            doc.bind_keyboard(scroll, SCROLL_PLAN, 40., 900.);
            doc.bind_keyboard(scroll, SCROLL_PLAN, f32::NAN, 120.);
            doc.bind_keyboard(scroll, SCROLL_PLAN, 40., f32::NEG_INFINITY);
            doc.keyboard_frame(frame(MOVE, 150.));
            assert_eq!((*scroll).keyboard_y, -150.);
            assert_eq!((*other).keyboard_y, 0.);
            assert_eq!((*sibling).keyboard_y, -140.);
            assert_eq!((*content).keyboard_y, -180.);
            doc.host.calls.clear();
            doc.keyboard_frame(frame(SHOWN, 300.));
            let calls = &doc.host.calls;
            let reset = calls.iter().position(|c| matches!(c, HostCall::SetTransform { transform, .. } if transform.ty == 0.)).unwrap();
            let scroll_to = calls.iter().position(|c| matches!(c, HostCall::SetScrollTo { x: 30., y: 400., animated: false, .. })).unwrap();
            assert!(reset < scroll_to);
        }
    }

    #[test]
    fn recycled_scroll_content_drops_motion_from_the_previous_row() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let list = view(&mut doc, root, Tag::List);
            let slot = view(&mut doc, list, Tag::View);
            let scroll = view(&mut doc, slot, Tag::ScrollView);
            let content = view(&mut doc, scroll, Tag::View);
            doc.bind_keyboard(content, SCROLL, 0., 0.);
            doc.commit(390., 844.);
            doc.keyboard_frame(frame(MOVE, 60.));
            assert_eq!((*content).keyboard_y, 0.);
            doc.keyboard_frame(KeyboardFrame { target: 0., ..frame(WILL_HIDE, 240.) });
            doc.set_scroll_offset(scroll, 0., 80.);
            doc.bind_keyboard(scroll, SCROLL_PLAN, 80., 0.);
            doc.keyboard_frame(frame(MOVE, 150.));
            assert_eq!((*content).keyboard_y, 40.);
            doc.set_list_slot_row(slot, None);
            doc.bind_keyboard(scroll, SCROLL_PLAN, 100., 0.);
            assert!(doc.keyboard.bindings.iter().all(|b| b.scroll.is_none()));
            doc.set_list_slot_row(slot, Some(5));
            doc.keyboard_frame(frame(MOVE, 240.));
            assert_eq!((*content).keyboard_y, 0.);
        }
    }

    #[test]
    fn unmounted_content_never_sends_motion_or_settle_calls() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            doc.commit(390., 844.);
            doc.keyboard_frame(frame(MOVE, 60.));
            let scroll = view(&mut doc, root, Tag::ScrollView);
            let content = view(&mut doc, scroll, Tag::View);
            doc.bind_keyboard(content, SCROLL, 0., 0.);
            assert_eq!((*content).keyboard_y, 0.);
            doc.bind_keyboard(scroll, SCROLL_PLAN, 80., 0.);
            doc.host.calls.clear();
            doc.keyboard_frame(frame(MOVE, 150.));
            doc.keyboard_frame(KeyboardFrame::default());
            assert!(doc.host.calls.is_empty());
        }
    }

    #[test]
    fn motion_uses_only_direct_writes_and_settles_exactly_once() {
        for kind in [PADDING, HEIGHT, POSITION, STICKY, TOOLBAR] {
            unsafe {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                let root = doc.root;
                let node = view(&mut doc, root, Tag::View);
                doc.set_style(node, StyleKey::PaddingBottom, 10., UNIT_POINT);
                doc.bind_keyboard(node, kind, 0., 0.);
                doc.commit(390., 844.);
                for opening in [true, false] {
                    let before = doc.layout_runs;
                    let direct = doc.host.direct_gpu_calls;
                    for i in 1..=60 {
                        let height = if opening { i * 5 } else { 300 - i * 5 };
                        assert!(!doc.keyboard_frame(frame(MOVE, height as f64)));
                        doc.commit(390., 844.);
                        assert_eq!(doc.layout_runs - before, 0, "kind {kind}, step {i}");
                        assert_eq!(doc.host.direct_gpu_calls - direct, i);
                    }
                    let end = if opening { frame(SHOWN, 300.) } else { KeyboardFrame::default() };
                    doc.keyboard_frame(end);
                    doc.keyboard_frame(end);
                    let relayout = matches!(kind, PADDING | HEIGHT);
                    if relayout { assert_eq!(doc.host.direct_gpu_calls - direct, 60); }
                    assert_eq!(doc.layout_runs - before, u64::from(relayout));
                    let expected = match (kind, opening) {
                        (PADDING, true) => 310.,
                        (HEIGHT, true) => 544.,
                        _ => 10.,
                    };
                    assert_eq!((*node).applied.frame.unwrap().h, expected, "kind {kind}");
                    assert_eq!((*node).applied.transform.unwrap().ty, if opening && !relayout { -300. } else { 0. });
                    doc.keyboard.observers = 1;
                    assert!(!doc.keyboard_frame(end));
                    doc.keyboard.observers = 0;
                }
            }
        }
    }

    #[test]
    fn recycling_suspends_bindings_and_reseeds_reused_slots() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let list = view(&mut doc, root, Tag::List);
            let slot = view(&mut doc, list, Tag::View);
            let child = view(&mut doc, slot, Tag::View);
            doc.bind_keyboard(child, POSITION, 10., 0.);
            doc.commit(390., 844.);
            doc.keyboard_frame(frame(MOVE, 50.));
            assert_eq!((*child).keyboard_y, -40.);
            doc.set_list_slot_row(slot, None);
            doc.commit(390., 844.);
            let calls = doc.host.direct_gpu_calls;
            doc.keyboard_frame(frame(MOVE, 100.));
            assert_eq!((*child).keyboard_y, 0.);
            assert_eq!(doc.host.direct_gpu_calls, calls);
            doc.set_list_slot_layout(slot, Some(5), 0., 200.);
            doc.commit(390., 844.);
            assert_eq!((*child).keyboard_y, -90.);
        }
    }

    #[test]
    fn late_binding_composes_with_live_user_matrix_and_restores_on_hide_or_disable() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let node = view(&mut doc, root, Tag::View);
            doc.keyboard.observers = 2;
            assert!(!doc.keyboard_frame(frame(MOVE, 123.)));
            assert!(doc.keyboard_frame(frame(SHOWN, 300.)));
            doc.bind_keyboard(node, STICKY, 12., 0.);
            doc.commit(390., 844.);
            let identity = Transform2D::IDENTITY;
            for user in [
                identity,
                Transform2D { tx: 7., ty: -5., ..identity },
                Transform2D { a: 2., d: 3., ..identity },
                Transform2D { a: 0., b: 1., c: -1., d: 0., tx: 4., ty: 8. },
            ] {
                assert!(doc.set_transform_direct(node, user));
                let expected = Transform2D::multiply(user, Transform2D { ty: -288., ..identity });
                assert_eq!((*node).applied.transform, Some(expected));
                assert_eq!((*node).computed.transform, user);
                doc.keyboard_frame(KeyboardFrame::default());
                assert_eq!((*node).applied.transform, Some(user));
                doc.keyboard_frame(frame(SHOWN, 300.));
                doc.bind_keyboard(node, 0, 0., 0.);
                doc.commit(390., 844.);
                assert_eq!((*node).applied.transform, Some(user));
                doc.bind_keyboard(node, STICKY, 12., 0.);
                doc.commit(390., 844.);
                assert_eq!((*node).applied.transform, Some(expected));
            }
            doc.remove_node(root, node);
            assert!(doc.keyboard.bindings.is_empty());
        }
    }

    #[test]
    fn keyboard_frame_scroll_reveal_stays_invariant_under_offset_root_window_origin() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let scroller = view(&mut doc, root, Tag::ScrollView);
            let content = view(&mut doc, scroller, Tag::View);
            let spacer = view(&mut doc, content, Tag::View);
            let field = view(&mut doc, content, Tag::TextInput);
            doc.set_style(scroller, StyleKey::Width, 320., UNIT_POINT);
            doc.set_style(scroller, StyleKey::Height, 500., UNIT_POINT);
            doc.set_style(spacer, StyleKey::Height, 440., UNIT_POINT);
            doc.set_style(field, StyleKey::Height, 40., UNIT_POINT);
            doc.set_style(content, StyleKey::PaddingBottom, 200., UNIT_POINT);
            doc.bind_keyboard(content, SCROLL, 0., 0.);
            doc.commit(320., 500.);
            doc.focus_node(field, false);

            // Offset root window origin (24, 186): JS-facing measure_in_window / __bn.rect shifts by (24, 186),
            // while internal keyboard_frame uses root-local node_rect against viewport_h - kb_height.
            let win_rect = doc.measure_in_window(field, 24., 186.);
            assert!((win_rect.y - (440. + 186.)).abs() < 0.5);

            // Keyboard overlaps the 500px root by 200px (visible edge = 300px). Field bottom is 480px;
            // with 16px clearance, scroll must reveal to 480 + 16 - 300 = 196px (NOT shifted by +186px).
            doc.keyboard_frame(frame(WILL_SHOW, 1.));
            doc.bind_keyboard(scroller, SCROLL_PLAN, 16., 196.);
            doc.keyboard_frame(frame(SHOWN, 200.));
            assert!(((*scroller).scroll_y - 196.).abs() < 0.5, "scroll_y={}", (*scroller).scroll_y);
        }
    }
}
