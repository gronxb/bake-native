//! `:focus-visible` for focus that a script or the engine moves (`focus()`, an opening or closing
//! Modal), as Chromium 159 decides it. Sequential navigation always shows focus, a press never
//! does, and a text field always shows it (`InputState::set_focus`).
//!
//! Chromium keeps two facts: whether a pointer made the last focus move that came from the user,
//! and whether a key came after the last press. Script focus is hidden only when the first holds
//! and the second does not. A press that moves focus nowhere new, on blank space or on what
//! already has focus, leaves the first fact alone, so a page nobody has used shows its focus.

use crate::doc::DocCore;
use crate::events::{is_focusable, is_text_entry};
use crate::layout::LayoutNodeId;
use crate::node::Node;
use crate::overlay::OverlayStack;
use crate::style_keys::HANDLER_BUTTON;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct FocusCause {
    pointer: bool,
    key: bool,
}

impl FocusCause {
    /// A key went down. A shortcut (Control, Alt or Meta held) is not keyboard navigation.
    pub fn key_down(&mut self, shortcut: bool) {
        self.key |= !shortcut;
    }

    /// A pointer went down. `moves_focus`: on something focusable that did not have focus.
    pub fn press(&mut self, moves_focus: bool) {
        self.key = false;
        self.pointer |= moves_focus;
    }

    /// Tab moved focus.
    pub fn navigate(&mut self) {
        self.pointer = false;
    }

    /// Whether focus a script moves now matches `:focus-visible`.
    pub fn shows_script_focus(self) -> bool {
        self.key || !self.pointer
    }
}

/// A touch that may still turn into a scroll, which does not count as a press.
#[derive(Debug, Clone, Copy)]
pub(crate) struct TouchPress {
    before: FocusCause,
    /// The focused node the press is not on. An id, since the node can be freed during the touch.
    leaves: Option<LayoutNodeId>,
}

/// What a press on `node` gives focus to: its nearest focusable ancestor-or-self within the modal
/// it is in, or null. As in HTML the element decides, not its role: a `<div role="button">` or one
/// with only a click listener takes no focus.
pub unsafe fn press_focus_target(mut node: *mut Node, overlays: &OverlayStack) -> *mut Node {
    while !node.is_null() {
        let n = &*node;
        let disabled = n.a11y.disabled || n.control.as_ref().is_some_and(|c| c.disabled);
        if !n.removed && !n.computed.is_hidden() && !disabled
            && (n.tab_index.is_some()
                || n.handlers & HANDLER_BUTTON != 0
                || ((n.control.is_some() || is_text_entry(node)) && is_focusable(node)))
        {
            return node;
        }
        if overlays.is_modal(node) {
            break;
        }
        node = n.parent;
    }
    std::ptr::null_mut()
}

impl DocCore {
    /// Whether focus a script moves now matches `:focus-visible`.
    pub fn shows_script_focus(&self) -> bool {
        self.input.cause.shows_script_focus()
    }

    /// Hosts report a key before the page hears of it.
    pub fn note_key_down(&mut self, shortcut: bool) {
        self.input.cause.key_down(shortcut);
    }

    /// Hosts report a press on `hit` (null: nothing) before they move focus or tell the page.
    pub unsafe fn note_press(&mut self, hit: *mut Node) {
        let target = press_focus_target(hit, &self.overlays);
        self.input.cause.press(!target.is_null() && target != self.input.focused);
    }

    /// Whether `target` shows focus after a press gives it focus: only if it already did.
    pub fn press_shows_focus(&self, target: *mut Node) -> bool {
        self.input.focus_visible && self.input.focused == target
    }

    /// A touch counts as a press at once, so a dialog opened by its `pointerdown` shows no ring.
    pub(crate) unsafe fn begin_touch_press(&mut self, hit: *mut Node) {
        let before = self.input.cause;
        self.note_press(hit);
        let focused = self.input.focused;
        let stays = press_focus_target(hit, &self.overlays) == focused;
        let leaves = focused.as_ref().filter(|_| !stays).map(|n| n.layout_id);
        self.input.focus_press = Some(TouchPress { before, leaves });
    }

    /// The touch became a scroll or was cancelled.
    pub(crate) fn cancel_touch_press(&mut self) {
        if let Some(touch) = self.input.focus_press.take() {
            self.input.cause = touch.before;
        }
    }

    /// The touch was a tap. Touch hosts keep `:focus` where it was, but its ring goes, as it does
    /// when a press moves focus away. Focus the page moved during the tap is left alone.
    /// Returns whether a commit is needed.
    pub(crate) unsafe fn finish_touch_press(&mut self) -> bool {
        let Some(touch) = self.input.focus_press.take() else { return false };
        let focused = self.input.focused;
        let left = !focused.is_null() && touch.leaves == Some((*focused).layout_id);
        if !left || !self.input.focus_visible || is_text_entry(focused) {
            return false;
        }
        self.input.set_focus(focused, false);
        true
    }
}
