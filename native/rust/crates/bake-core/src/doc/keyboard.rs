use super::*;

// Scalar bridge values in CSS pixels and milliseconds. Phase order matches the JSI reader.
#[derive(Default, Clone, Copy, Debug, PartialEq)]
pub struct KeyboardFrame {
    pub height: f64,
    pub target: f64,
    pub inset: f64,
    pub progress: f64,
    pub duration: f64,
    pub phase: u8,
    pub visible: bool,
}

const HIDDEN: u8 = 0;
const SHOWN: u8 = 1;
const MOVE: u8 = 4;
const PADDING: u8 = 1;
const HEIGHT: u8 = 2;
const POSITION: u8 = 3;
const STICKY: u8 = 4;
const TOOLBAR: u8 = 5;
const SCROLL: u8 = 6;

#[derive(Clone, Copy)]
struct Binding {
    node: *mut Node,
    kind: u8,
    offset: f32,
    closed: f32,
    layout: f32,
    y: f32,
    suspended: bool,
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
            POSITION | TOOLBAR => -lift,
            STICKY => -height + self.offset * progress + self.closed * (1. - progress),
            SCROLL => {
                if frame.phase != MOVE {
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
    pub visual: Option<[f64; 5]>,
    pub observers: u8,
    bindings: Vec<Binding>,
    window: (f32, f32),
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

    pub fn set_visual(&mut self, next: [f64; 5]) -> bool {
        if self.visual == Some(next) { return false; }
        let width_changed = self.visual.is_none_or(|old| old[0] != next[0]);
        self.visual = Some(next);
        self.observers & 4 != 0 || (self.observers & 8 != 0 && (width_changed || self.frame.phase != MOVE))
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
        let old = self.keyboard.remove(node);
        (*node).keyboard_y = 0.;
        let mut layout = 0.;
        if (PADDING..=SCROLL).contains(&kind) && offset.is_finite() && closed.is_finite() {
            let mut b = Binding { node, kind, offset, closed, layout, y: 0.,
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
        next.height = round(next.height, 100.);
        next.target = round(next.target, 100.);
        next.inset = round(next.inset, 100.);
        next.progress = round(next.progress, 1000.).min(1.);
        next.duration = round(next.duration, 100.);
        let window = (self.viewport_w, self.viewport_h);
        if next == self.keyboard.frame && window == self.keyboard.window { return false; }
        self.keyboard.frame = next;
        self.keyboard.window = window;
        let mut layout = false;
        for i in 0..self.keyboard.bindings.len() {
            let b = &mut self.keyboard.bindings[i];
            if b.suspended { continue; }
            let old = *b;
            b.update(next);
            let node = old.node;
            (*node).keyboard_y = b.y;
            if old.layout != b.layout {
                layout = true;
                self.keyboard_layout_dirty(node);
                mark_dirty(node, DIRTY_TRANSFORM);
            } else if b.y != old.y && !(*node).view.is_null() {
                self.apply_view_transform(node, true);
            }
        }
        if layout { self.commit(window.0, window.1); }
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
                        assert!(!doc.keyboard.set_visual([390., 844. - height as f64, 0., 0., 0.]));
                        doc.commit(390., 844.);
                        assert_eq!(doc.layout_runs - before, 0, "kind {kind}, step {i}");
                        assert_eq!(doc.host.direct_gpu_calls - direct, i);
                    }
                    let end = if opening { frame(SHOWN, 300.) } else { KeyboardFrame::default() };
                    doc.keyboard_frame(end);
                    doc.keyboard_frame(end);
                    let relayout = matches!(kind, PADDING | HEIGHT);
                    assert_eq!(doc.layout_runs - before, u64::from(relayout));
                    let expected = match (kind, opening) {
                        (PADDING, true) => 310.,
                        (HEIGHT, true) => 544.,
                        _ => 10.,
                    };
                    assert_eq!((*node).applied.frame.unwrap().h, expected, "kind {kind}");
                    assert_eq!((*node).applied.transform.unwrap().ty, if opening && !relayout { -300. } else { 0. });
                    doc.keyboard.observers = 5;
                    assert!(!doc.keyboard_frame(end));
                    assert!(doc.keyboard.set_visual([390., 500., 0., 0., 0.]));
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
}
