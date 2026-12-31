//! What one element does with the keyboard: its frame, and the arithmetic of a binding. It needs no document.
use crate::node::Node;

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

pub(super) const HIDDEN: u8 = 0;
pub(super) const SHOWN: u8 = 1;
pub(super) const WILL_SHOW: u8 = 2;
pub(super) const WILL_HIDE: u8 = 3;
pub(super) const MOVE: u8 = 4;
pub(super) const PADDING: u8 = 1;
pub(super) const HEIGHT: u8 = 2;
pub(super) const POSITION: u8 = 3;
pub(super) const STICKY: u8 = 4;
pub(super) const TOOLBAR: u8 = 5;
pub(super) const SCROLL: u8 = 6;
pub(super) const SCROLL_PLAN: u8 = 7;

#[derive(Clone, Copy)]
pub(super) struct ScrollPlan {
    // From the start of the content, as `scrollTop`.
    pub(super) from: f32,
    pub(super) to: f32,
    pub(super) clearance: f32,
    pub(super) hiding: bool,
}

#[derive(Clone, Copy)]
pub(super) struct Binding {
    pub(super) node: *mut Node,
    pub(super) kind: u8,
    pub(super) offset: f32,
    pub(super) closed: f32,
    pub(super) layout: f32,
    pub(super) y: f32,
    pub(super) suspended: bool,
    pub(super) scroll: Option<ScrollPlan>,
    // `scrollTop` before the first scroll to a focused field. The page goes back to it on hide. No offset of the host: the
    // keyboard itself gives the content another range.
    pub(super) origin: Option<f32>,
}

impl Binding {
    pub(super) fn update(&mut self, frame: KeyboardFrame) {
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

#[cfg(test)]
pub(super) fn frame(phase: u8, height: f64) -> KeyboardFrame {
    KeyboardFrame { height, phase, progress: height / 300., target: 300., visible: height > 0., ..Default::default() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ptr::null_mut;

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
}
