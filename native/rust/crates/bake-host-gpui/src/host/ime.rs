//! Focus transitions, text-control selection, and GPUI `EntityInputHandler`
//! (IME) bridge methods on `BakeDesktopHost`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ops::Range;

use bake_core::controls::ControlKind;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_jsi::JsiValue;

use crate::text_edit::{
    TextEditState, utf8_range_to_utf16, utf8_to_utf16_offset,
    utf16_range_to_utf8,
};

use super::BakeDesktopHost;
use super::text_commit::commit_value;

impl BakeDesktopHost {
    pub(super) unsafe fn is_text_control(node: *const Node) -> bool {
        if node.is_null() || (*node).removed {
            return false;
        }
        if let Some(ctrl) = &(*node).control {
            return matches!(ctrl.kind, ControlKind::TextInput | ControlKind::TextArea);
        }
        (*node).kind == Tag::TextInput
    }

    /// Transition focus with proper `blur`, `change` (when text changed while focused), and `focus` events.
    pub fn set_focus_with_events(&mut self, next: *mut Node, focus_visible: bool) {
        // A move the page made since is heard first, so this one blurs what has focus now.
        if !next.is_null() && !self.doc.owns_node(next) { return; }
        let id = unsafe { next.as_ref().map(|n| u64::from(n.layout_id)) };
        self.report_focus();
        let next = match id {
            Some(id) => match self.live_node(id) {
                Some(node) => node,
                None => return,
            },
            None => std::ptr::null_mut(),
        };
        unsafe { self.doc.focus_node(next, focus_visible) };
        self.report_focus();
    }

    /// Focus is leaving the field `prev`: it sends `change` when it was edited since its last
    /// commit, and no field's committed value is tracked until the next one takes focus.
    pub(super) fn commit_field_on_blur(&mut self, prev: *mut Node) {
        let current = unsafe {
            (*prev)
                .control
                .as_ref()
                .map(|c| c.value.clone())
                .unwrap_or_default()
        };
        let id = unsafe { u64::from((*prev).layout_id) };
        let edited = commit_value(&mut self.focused_value_on_entry, id, &current);
        self.focused_value_on_entry = None;
        if let (Some(value), Some(rt)) = (edited, &self.runtime) {
            rt.dispatch_event(prev, "change", 0.0, Some(&JsiValue::String(value)));
        }
    }

    pub(super) fn sync_control_selection(&mut self, node: *mut Node) {
        if node.is_null() {
            return;
        }
        unsafe {
            if let Some(ctrl) = &mut (*node).control {
                if let Some(ed) = self.text_edits.get_mut(&u64::from((*node).layout_id)) {
                    ed.clamp_to(&ctrl.value);
                    let sel = ed.selection_range(&ctrl.value);
                    ctrl.selection_start = utf8_to_utf16_offset(&ctrl.value, sel.start) as u32;
                    ctrl.selection_end = utf8_to_utf16_offset(&ctrl.value, sel.end) as u32;
                }
            }
        }
    }

    pub(super) fn commit_text_mutation(
        &mut self,
        node: *mut Node,
        new_val: String,
        fire_input: bool,
    ) -> bool {
        if node.is_null() {
            return false;
        }
        unsafe {
            self.doc.set_attr(node, "value", Some(&new_val));
        }
        self.sync_control_selection(node);
        if fire_input && let Some(rt) = &self.runtime {
            let id = unsafe { u64::from((*node).layout_id) };
            rt.dispatch_event(node, "input", 0.0, Some(&JsiValue::String(new_val)));
            if let Some(node) = self.live_node(id) {
                self.sync_control_selection(node);
            }
        }
        self.commit_current();
        true
    }

    pub fn focused_is_text_input(&self) -> bool {
        let focused = self.doc.input.focused;
        !focused.is_null() && unsafe { Self::is_text_control(focused) }
    }

    pub fn focused_text_edit_state(&self) -> Option<(String, TextEditState)> {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return None;
        }
        let val = unsafe {
            (*focused)
                .control
                .as_ref()
                .map(|c| c.value.clone())
                .unwrap_or_default()
        };
        let mut ed = self
            .text_edits
            .get(&unsafe { u64::from((*focused).layout_id) })
            .cloned()
            .unwrap_or_else(|| TextEditState::at_end(&val));
        ed.clamp_to(&val);
        Some((val, ed))
    }

    /// Replace the entire value of the focused text input (legacy/direct helper; keeps cursor at end).
    pub fn handle_text_input(&mut self, text: &str) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() {
            return false;
        }
        let ed = self
            .text_edits
            .entry(unsafe { u64::from((*focused).layout_id) })
            .or_insert_with(|| TextEditState::at_end(text));
        ed.set_cursor(text, text.len(), false);
        self.commit_text_mutation(focused, text.to_owned(), true)
    }

    /// Insert text at the current cursor/selection (or replace active IME composition).
    pub fn insert_text_at_cursor(&mut self, text: &str) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return false;
        }
        let (mut val, read_only, max_len) = unsafe {
            let Some(ctrl) = &(*focused).control else {
                return false;
            };
            (ctrl.value.clone(), ctrl.read_only || ctrl.disabled, ctrl.max_length)
        };
        if read_only {
            return false;
        }
        let ed = self
            .text_edits
            .entry(unsafe { u64::from((*focused).layout_id) })
            .or_insert_with(|| TextEditState::at_end(&val));
        if ed.insert_text(&mut val, text, max_len) {
            return self.commit_text_mutation(focused, val, true);
        }
        false
    }

    pub fn ime_text_for_range(&self, range_utf16: Range<usize>) -> Option<(String, Range<usize>)> {
        let (val, _) = self.focused_text_edit_state()?;
        let u8_r = utf16_range_to_utf8(&val, range_utf16);
        let adj = utf8_range_to_utf16(&val, u8_r.clone());
        Some((val[u8_r].to_owned(), adj))
    }

    pub fn ime_selected_text_range(&self) -> Option<(Range<usize>, bool)> {
        let (val, ed) = self.focused_text_edit_state()?;
        let sel = ed.selection_range(&val);
        Some((utf8_range_to_utf16(&val, sel), ed.is_reversed()))
    }

    pub fn ime_marked_text_range(&self) -> Option<Range<usize>> {
        let (val, ed) = self.focused_text_edit_state()?;
        ed.marked_range(&val).map(|r| utf8_range_to_utf16(&val, r))
    }

    pub fn ime_unmark_text(&mut self) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() {
            return false;
        }
        let Some(ed) = self.text_edits.get_mut(&unsafe { u64::from((*focused).layout_id) }) else {
            return false;
        };
        let open = unsafe { (*focused).control.as_ref() }
            .and_then(|c| ed.marked_range(&c.value).map(|r| c.value[r].to_owned()));
        ed.unmark_text();
        let Some(committed) = open else { return false };
        if let Some(rt) = &self.runtime {
            let extra = JsiValue::String(committed);
            rt.dispatch_event(focused, "compositionend", 0.0, Some(&extra));
        }
        self.commit_current();
        true
    }

    pub fn ime_replace_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
    ) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return false;
        }
        let (mut val, read_only, max_len) = unsafe {
            let Some(ctrl) = &(*focused).control else {
                return false;
            };
            (ctrl.value.clone(), ctrl.read_only || ctrl.disabled, ctrl.max_length)
        };
        if read_only {
            return false;
        }
        let id = unsafe { u64::from((*focused).layout_id) };
        let was_composing = self
            .text_edits
            .get(&id)
            .is_some_and(|e| e.marked_range(&val).is_some());
        let ed = self
            .text_edits
            .entry(id)
            .or_insert_with(|| TextEditState::at_end(&val));
        ed.replace_text_in_utf16_range(&mut val, range_utf16, new_text, max_len);
        if was_composing {
            if let Some(rt) = &self.runtime {
                let extra = JsiValue::String(new_text.to_owned());
                rt.dispatch_event(focused, "compositionend", 0.0, Some(&extra));
            }
        }
        let Some(focused) = self.live_node(id) else { return false };
        self.commit_text_mutation(focused, val, true)
    }

    pub fn ime_replace_and_mark_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        new_selected_utf16: Option<Range<usize>>,
    ) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return false;
        }
        let (mut val, read_only, max_len) = unsafe {
            let Some(ctrl) = &(*focused).control else {
                return false;
            };
            (ctrl.value.clone(), ctrl.read_only || ctrl.disabled, ctrl.max_length)
        };
        if read_only {
            return false;
        }
        let id = unsafe { u64::from((*focused).layout_id) };
        let was_composing = self
            .text_edits
            .get(&id)
            .is_some_and(|e| e.marked_range(&val).is_some());
        if !was_composing && !new_text.is_empty() {
            if let Some(rt) = &self.runtime {
                let extra = JsiValue::String(new_text.to_owned());
                rt.dispatch_event(focused, "compositionstart", 0.0, Some(&extra));
            }
        }
        if self.live_node(id).is_none() { return false; }
        let ed = self
            .text_edits
            .entry(id)
            .or_insert_with(|| TextEditState::at_end(&val));
        ed.replace_and_mark_text_in_utf16_range(
            &mut val,
            range_utf16,
            new_text,
            new_selected_utf16,
            max_len,
        );
        if let Some(rt) = &self.runtime {
            if !new_text.is_empty() {
                let extra = JsiValue::String(new_text.to_owned());
                rt.dispatch_event(focused, "compositionupdate", 0.0, Some(&extra));
            } else if was_composing {
                let extra = JsiValue::String(String::new());
                rt.dispatch_event(focused, "compositionend", 0.0, Some(&extra));
            }
        }
        let Some(focused) = self.live_node(id) else { return false };
        self.commit_text_mutation(focused, val, true)
    }
}
