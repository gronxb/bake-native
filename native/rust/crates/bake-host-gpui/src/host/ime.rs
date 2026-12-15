//! Focus transitions, text-control selection & caret hit-testing, and GPUI `EntityInputHandler`
//! (IME) bridge methods on `BakeDesktopHost`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ops::Range;

use bake_core::controls::ControlKind;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::tags::Tag;
use bake_jsi::JsiValue;
use gpui::{Font, FontFeatures, FontStyle, FontWeight, SharedString, TextRun, px};

use crate::text_edit::{
    TextEditState, clamp_char_boundary, utf8_range_to_utf16, utf8_to_utf16_offset,
    utf16_range_to_utf8, word_range_at,
};

use super::BakeDesktopHost;
use super::text::estimate_text_width;
use super::text_commit::commit_value;

impl BakeDesktopHost {
    pub(super) unsafe fn is_text_control(node: *const Node) -> bool {
        if node.is_null() || (*node).removed {
            return false;
        }
        if let Some(ctrl) = &(*node).control {
            return matches!(ctrl.kind, ControlKind::TextInput | ControlKind::TextArea);
        }
        matches!((*node).kind, Tag::TextInput | Tag::Input | Tag::Textarea)
    }

    /// Transition focus with proper `blur`, `change` (when text changed while focused), and `focus` events.
    pub fn set_focus_with_events(&mut self, next: *mut Node, focus_visible: bool) {
        self.report_moved_focus();
        let prev = self.doc.input.focused;
        if prev == next {
            if !next.is_null() {
                unsafe { self.doc.focus_node(next, focus_visible) };
            }
            return;
        }
        self.leave_focus(prev);
        unsafe { self.doc.focus_node(next, focus_visible) };
        self.enter_focus(next);
    }

    /// `prev` loses focus: its composition ends, an edit is committed with `change`, and it
    /// gets `blur` unless it has left the tree.
    pub(super) fn leave_focus(&mut self, prev: *mut Node) {
        if prev.is_null() || unsafe { (*prev).removed } {
            return;
        }
        if let Some(ed) = self.text_edits.get_mut(&(prev as usize)) {
            ed.unmark_text();
        }
        self.commit_field_on_blur(prev);
        if let Some(rt) = &self.runtime {
            rt.dispatch_event(prev, "blur", 0.0, None);
        }
    }

    /// `next`, the document's focus now, gets `focus`; a text field also gets the caret and the
    /// value its `change` is measured from.
    pub(super) fn enter_focus(&mut self, next: *mut Node) {
        self.reported_focus.set(next);
        if next.is_null() || unsafe { (*next).removed } {
            return;
        }
        if unsafe { Self::is_text_control(next) } {
            let val = unsafe {
                (*next)
                    .control
                    .as_ref()
                    .map(|c| c.value.clone())
                    .unwrap_or_default()
            };
            self.focused_value_on_entry = Some((next as usize, val.clone()));
            self.text_edits
                .entry(next as usize)
                .or_insert_with(|| TextEditState::at_end(&val))
                .clamp_to(&val);
            self.sync_control_selection(next);
        } else {
            self.focused_value_on_entry = None;
        }
        if let Some(rt) = &self.runtime {
            rt.dispatch_event(next, "focus", 0.0, None);
        }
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
        let edited = commit_value(&mut self.focused_value_on_entry, prev as usize, &current);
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
                if let Some(ed) = self.text_edits.get_mut(&(node as usize)) {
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
        let mut dispatched = false;
        if fire_input {
            if let Some(rt) = &self.runtime {
                let extra = JsiValue::String(new_val);
                dispatched = rt.dispatch_event(node, "input", 0.0, Some(&extra));
            }
            self.sync_control_selection(node);
        }
        self.commit_current();
        dispatched || true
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
            .get(&(focused as usize))
            .cloned()
            .unwrap_or_else(|| TextEditState::at_end(&val));
        ed.clamp_to(&val);
        Some((val, ed))
    }

    /// Returns `(viewport_bounds, font_size, insets, is_multiline)` for the focused text input
    /// so GPUI's `EntityInputHandler::bounds_for_range` can anchor the OS IME candidate popup.
    pub fn focused_input_metrics(&self) -> Option<(Frame, f32, [f32; 4], bool)> {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return None;
        }
        unsafe {
            let b = bounding_client_rect(focused);
            let fs = (*focused).computed.inherited.font_size;
            let raw_insets = self.doc.layout.content_insets((*focused).layout_id);
            let insets = if raw_insets.iter().any(|&v| v > 0.0) {
                raw_insets
            } else {
                [6.0, 8.0, 6.0, 8.0]
            };
            let multiline = (*focused)
                .control
                .as_ref()
                .is_some_and(|c| c.kind == ControlKind::TextArea || c.multiline);
            Some((b, if fs > 0.0 { fs } else { 14.0 }, insets, multiline))
        }
    }

    /// Estimate character index for an x/y viewport coordinate inside a text control and move caret.
    pub fn place_caret_at_point(&mut self, x: f32, y: f32, extend: bool, click_count: usize) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() || unsafe { !Self::is_text_control(focused) } {
            return false;
        }
        self.place_caret_at_point_on_node(focused, x, y, extend, click_count)
    }

    pub(super) fn place_caret_at_point_on_node(
        &mut self,
        node: *mut Node,
        x: f32,
        y: f32,
        extend: bool,
        click_count: usize,
    ) -> bool {
        let (val, frame, fs, insets, multiline, text_align, letter_spacing) = unsafe {
            let Some(ctrl) = &(*node).control else {
                return false;
            };
            let b = bounding_client_rect(node);
            let raw_insets = self.doc.layout.content_insets((*node).layout_id);
            let insets = if raw_insets.iter().any(|&v| v > 0.0) {
                raw_insets
            } else {
                [6.0, 8.0, 6.0, 8.0]
            };
            let fs = (*node).computed.inherited.font_size;
            (
                ctrl.value.clone(),
                b,
                if fs > 0.0 { fs } else { 14.0 },
                insets,
                ctrl.kind == ControlKind::TextArea || ctrl.multiline,
                (*node).computed.inherited.text_align,
                (*node).computed.inherited.letter_spacing,
            )
        };
        let inner_w = (frame.w - insets[1] - insets[3]).max(0.0);
        let local_x_raw = x - frame.x - insets[3];
        let local_y = (y - frame.y - insets[0]).max(0.0);
        let byte_pos = self.byte_index_for_local_point(
            &val,
            local_x_raw,
            local_y,
            fs,
            multiline,
            inner_w,
            text_align,
            letter_spacing,
        );

        let ed = self
            .text_edits
            .entry(node as usize)
            .or_insert_with(|| TextEditState::at_end(&val));
        if click_count >= 3 {
            ed.select_all(&val);
        } else if click_count == 2 {
            let wr = word_range_at(&val, byte_pos);
            ed.set_selection(&val, wr.start, wr.end);
        } else {
            ed.set_cursor(&val, byte_pos, extend);
        }
        self.sync_control_selection(node);
        true
    }

    #[allow(clippy::too_many_arguments)]
    fn byte_index_for_local_point(
        &self,
        val: &str,
        local_x_raw: f32,
        local_y: f32,
        font_size: f32,
        multiline: bool,
        inner_w: f32,
        text_align: u8,
        letter_spacing: f32,
    ) -> usize {
        if val.is_empty() {
            return 0;
        }
        let lh = (font_size * 1.25).ceil().max(1.0);
        let target_line = if multiline {
            (local_y / lh).floor().max(0.0) as usize
        } else {
            0
        };
        let mut line_start = 0usize;
        let mut line_slice = val;
        if multiline {
            let mut cur_line = 0usize;
            for (idx, part) in val.split('\n').enumerate() {
                if idx == target_line {
                    line_slice = part;
                    break;
                }
                line_start += part.len() + 1;
                cur_line = idx + 1;
                line_slice = part;
            }
            if cur_line < target_line {
                line_start = val.len().saturating_sub(line_slice.len());
            }
        }
        let line_w = self.measure_single_line_tracked(line_slice, font_size, letter_spacing);
        let extra = (inner_w - line_w).max(0.0);
        let align_offset = match text_align {
            1 => extra * 0.5,
            2 => extra,
            _ => 0.0,
        };
        let local_x = (local_x_raw - align_offset).max(0.0);
        let mut best_off = line_slice.len();
        let mut prev_w = 0.0f32;
        for (b_idx, ch) in line_slice.char_indices() {
            let next_end = b_idx + ch.len_utf8();
            let w = self.measure_single_line_tracked(&line_slice[..next_end], font_size, letter_spacing);
            let mid = (prev_w + w) * 0.5;
            if local_x < mid {
                best_off = b_idx;
                break;
            }
            prev_w = w;
        }
        clamp_char_boundary(val, line_start + best_off)
    }

    pub fn measure_single_line_tracked(
        &self,
        text: &str,
        font_size: f32,
        letter_spacing: f32,
    ) -> f32 {
        if text.is_empty() {
            return 0.0;
        }
        if letter_spacing.abs() <= 0.01 {
            return self.measure_single_line(text, font_size);
        }
        let mut total = 0.0f32;
        let mut buf = [0u8; 4];
        for ch in text.chars() {
            let s = ch.encode_utf8(&mut buf);
            total += self.measure_single_line(s, font_size) + letter_spacing;
        }
        total.max(0.0)
    }

    pub fn measure_single_line(&self, text: &str, font_size: f32) -> f32 {
        if text.is_empty() {
            return 0.0;
        }
        if let Some(ts) = self.state.text_system.as_ref() {
            let family = self
                .state
                .default_font_family
                .clone()
                .unwrap_or_else(|| SharedString::from(".SystemUIFont"));
            let font = Font {
                family,
                features: FontFeatures::default(),
                fallbacks: None,
                weight: FontWeight::NORMAL,
                style: FontStyle::Normal,
            };
            let run = TextRun {
                len: text.len(),
                font,
                color: gpui::black(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            return f32::from(
                ts.shape_line(SharedString::from(text.to_owned()), px(font_size), &[run], None)
                    .width,
            );
        }
        estimate_text_width(text, font_size, 400)
    }

    /// Compute the caret/selection bounding rect in viewport logical coords for a UTF-16 range.
    pub fn ime_bounds_for_utf16_range(&self, range_utf16: Range<usize>) -> Option<Frame> {
        let (val, _ed) = self.focused_text_edit_state()?;
        let (frame, fs, insets, multiline) = self.focused_input_metrics()?;
        let focused = self.doc.input.focused;
        let (text_align, letter_spacing) = if !focused.is_null() {
            unsafe {
                (
                    (*focused).computed.inherited.text_align,
                    (*focused).computed.inherited.letter_spacing,
                )
            }
        } else {
            (0, 0.0)
        };
        let u8_range = utf16_range_to_utf8(&val, range_utf16);
        let lh = (fs * 1.25).ceil().max(1.0);
        let (line_y, line_full, prefix, sel_slice) = if multiline {
            let line_idx = val[..u8_range.start].matches('\n').count();
            let ls = crate::text_edit::line_start(&val, u8_range.start);
            let le = crate::text_edit::line_end(&val, u8_range.start);
            let end_clamped = u8_range.end.min(le);
            (
                frame.y + insets[0] + (line_idx as f32) * lh,
                &val[ls..le],
                &val[ls..u8_range.start],
                &val[u8_range.start..end_clamped],
            )
        } else {
            let inner_h = (frame.h - insets[0] - insets[2]).max(lh);
            (
                frame.y + insets[0] + (inner_h - lh) * 0.5,
                val.as_str(),
                &val[..u8_range.start],
                &val[u8_range.start..u8_range.end],
            )
        };
        let inner_w = (frame.w - insets[1] - insets[3]).max(0.0);
        let line_w = self.measure_single_line_tracked(line_full, fs, letter_spacing);
        let extra = (inner_w - line_w).max(0.0);
        let align_offset = match text_align {
            1 => extra * 0.5,
            2 => extra,
            _ => 0.0,
        };
        let x0 = frame.x
            + insets[3]
            + align_offset
            + self.measure_single_line_tracked(prefix, fs, letter_spacing);
        let w = self
            .measure_single_line_tracked(sel_slice, fs, letter_spacing)
            .max(2.0);
        Some(Frame {
            x: x0,
            y: line_y,
            w,
            h: lh,
        })
    }

    /// Replace the entire value of the focused text input (legacy/direct helper; keeps cursor at end).
    pub fn handle_text_input(&mut self, text: &str) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() {
            return false;
        }
        let ed = self
            .text_edits
            .entry(focused as usize)
            .or_insert_with(|| TextEditState::at_end(text));
        ed.anchor = text.len();
        ed.cursor = text.len();
        ed.marked_range = None;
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
            .entry(focused as usize)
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
        ed.marked_range
            .as_ref()
            .map(|r| utf8_range_to_utf16(&val, r.clone()))
    }

    pub fn ime_unmark_text(&mut self) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() {
            return false;
        }
        if let Some(ed) = self.text_edits.get_mut(&(focused as usize)) {
            if let Some(r) = ed.marked_range.take() {
                let committed = unsafe {
                    (*focused)
                        .control
                        .as_ref()
                        .map(|c| {
                            let s = clamp_char_boundary(&c.value, r.start);
                            let e = clamp_char_boundary(&c.value, r.end);
                            c.value[s..e].to_owned()
                        })
                        .unwrap_or_default()
                };
                if let Some(rt) = &self.runtime {
                    let extra = JsiValue::String(committed);
                    rt.dispatch_event(focused, "compositionend", 0.0, Some(&extra));
                }
                self.commit_current();
                return true;
            }
        }
        false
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
        let was_composing = self
            .text_edits
            .get(&(focused as usize))
            .is_some_and(|e| e.marked_range.is_some());
        let ed = self
            .text_edits
            .entry(focused as usize)
            .or_insert_with(|| TextEditState::at_end(&val));
        ed.replace_text_in_utf16_range(&mut val, range_utf16, new_text, max_len);
        if was_composing {
            if let Some(rt) = &self.runtime {
                let extra = JsiValue::String(new_text.to_owned());
                rt.dispatch_event(focused, "compositionend", 0.0, Some(&extra));
            }
        }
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
        let was_composing = self
            .text_edits
            .get(&(focused as usize))
            .is_some_and(|e| e.marked_range.is_some());
        if !was_composing && !new_text.is_empty() {
            if let Some(rt) = &self.runtime {
                let extra = JsiValue::String(new_text.to_owned());
                rt.dispatch_event(focused, "compositionstart", 0.0, Some(&extra));
            }
        }
        let ed = self
            .text_edits
            .entry(focused as usize)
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
        self.commit_text_mutation(focused, val, true)
    }
}
