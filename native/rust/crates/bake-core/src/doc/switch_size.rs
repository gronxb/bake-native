//! The size that the platform draws its switch in: asked from the host once, at the first switch a
//! document lays out, and then kept. A document without a switch never asks.
use super::DocCore;

/// Writes the width and height of the platform's switch in CSS px. False: the host has no such size.
pub type SwitchSizeFn = unsafe extern "C" fn(*mut f32, *mut f32) -> bool;

#[derive(Clone, Copy)]
pub(super) enum SwitchSize {
    Ask(SwitchSizeFn),
    Known(Option<(f32, f32)>),
}

impl Default for SwitchSize {
    fn default() -> Self {
        Self::Known(None)
    }
}

impl SwitchSize {
    pub(super) fn get(&mut self) -> Option<(f32, f32)> {
        if let Self::Ask(ask) = *self {
            let (mut w, mut h) = (0.0, 0.0);
            // SAFETY: the host's callback only writes the two numbers.
            let answered = unsafe { ask(&mut w, &mut h) };
            let usable = answered && w > 0.0 && h > 0.0 && w.is_finite() && h.is_finite();
            *self = Self::Known(usable.then_some((w, h)));
        }
        self.known()
    }

    /// Without asking: `None` also stands for a document that has laid out no switch yet.
    pub(super) fn known(self) -> Option<(f32, f32)> {
        match self {
            Self::Ask(_) => None,
            Self::Known(size) => size,
        }
    }
}

impl DocCore {
    /// # Safety
    /// The document must be idle, and the callback must not unwind or reenter it.
    pub unsafe fn set_switch_size_hook(&mut self, ask: Option<SwitchSizeFn>) {
        self.switch_size = ask.map_or(SwitchSize::Known(None), SwitchSize::Ask);
        // Also lays out the controls that are already there.
        self.invalidate_font_metrics();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    thread_local! {
        static ANSWER: Cell<(bool, f32, f32)> = const { Cell::new((true, 63.0, 28.0)) };
        static ASKED: Cell<u32> = const { Cell::new(0) };
    }

    unsafe extern "C" fn answer(w: *mut f32, h: *mut f32) -> bool {
        ASKED.set(ASKED.get() + 1);
        let (answered, width, height) = ANSWER.get();
        unsafe { (*w, *h) = (width, height) };
        answered
    }

    #[test]
    fn the_host_is_asked_once_and_an_unusable_answer_is_no_size() {
        for (given, want) in [
            ((true, 63.0, 28.0), Some((63.0, 28.0))),
            ((false, 63.0, 28.0), None),
            ((true, 0.0, 28.0), None),
            ((true, 63.0, f32::NAN), None),
            ((true, f32::INFINITY, 28.0), None),
        ] {
            ANSWER.set(given);
            ASKED.set(0);
            let mut size = SwitchSize::Ask(answer);
            assert_eq!((size.known(), ASKED.get()), (None, 0), "{given:?}: not asked before a switch");
            assert_eq!([size.get(), size.get()], [want; 2], "{given:?}");
            assert_eq!((size.known(), ASKED.get()), (want, 1), "{given:?}: asked once");
        }
        assert_eq!(SwitchSize::default().get(), None);
    }

    #[test]
    fn only_a_switch_takes_it_and_a_size_of_its_own_wins() {
        use crate::controls::{ControlKind, ControlState};
        let platform = Some((63.0, 28.0));
        let size = |kind, measured_size, platform| {
            ControlState { kind, measured_size, ..Default::default() }.intrinsic_size(16.0, platform)
        };
        assert_eq!(size(ControlKind::Toggle, None, platform), platform);
        assert_eq!(size(ControlKind::Toggle, None, None), Some((51.0, 31.0)));
        assert_eq!(size(ControlKind::Toggle, Some((40.0, 20.0)), platform), Some((40.0, 20.0)));
        assert_eq!(size(ControlKind::Checkbox, None, platform), size(ControlKind::Checkbox, None, None));
    }
}
