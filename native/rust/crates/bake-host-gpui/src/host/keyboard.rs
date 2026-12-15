//! Keyboard normalization, `keydown`/`keyup` event dispatch, Tab focus traversal, Escape
//! close-watcher handling, text-editing shortcuts, and control keyboard activation.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::controls::ControlKind;
use bake_core::node::{DIRTY_A11Y, DIRTY_CONTROL, mark_dirty};
use bake_jsi::JsiValue;

use crate::platform::{read_os_clipboard, write_os_clipboard};
use crate::text_edit::TextEditState;

use super::BakeDesktopHost;
use super::handle::KeyDownOutcome;
use super::text_commit::commit_value;

pub(super) fn normalize_key_info(key: &str, key_char: Option<&str>) -> (String, String, u32) {
    let lower = key.to_ascii_lowercase();
    let printable_char = key_char.filter(|s| !s.is_empty() && !s.chars().all(|c| c.is_control()));
    match lower.as_str() {
        "enter" | "return" => ("Enter".to_owned(), "Enter".to_owned(), 13),
        "escape" | "esc" => ("Escape".to_owned(), "Escape".to_owned(), 27),
        "tab" => ("Tab".to_owned(), "Tab".to_owned(), 9),
        "backspace" => ("Backspace".to_owned(), "Backspace".to_owned(), 8),
        "delete" => ("Delete".to_owned(), "Delete".to_owned(), 46),
        "space" | " " => (" ".to_owned(), "Space".to_owned(), 32),
        "up" | "arrowup" => ("ArrowUp".to_owned(), "ArrowUp".to_owned(), 38),
        "down" | "arrowdown" => ("ArrowDown".to_owned(), "ArrowDown".to_owned(), 40),
        "left" | "arrowleft" => ("ArrowLeft".to_owned(), "ArrowLeft".to_owned(), 37),
        "right" | "arrowright" => ("ArrowRight".to_owned(), "ArrowRight".to_owned(), 39),
        "home" => ("Home".to_owned(), "Home".to_owned(), 36),
        "end" => ("End".to_owned(), "End".to_owned(), 35),
        "pageup" => ("PageUp".to_owned(), "PageUp".to_owned(), 33),
        "pagedown" => ("PageDown".to_owned(), "PageDown".to_owned(), 34),
        _ => {
            let mut chars = key.chars();
            if let (Some(ch), None) = (chars.next(), chars.next()) {
                if ch.is_ascii_alphabetic() {
                    let up = ch.to_ascii_uppercase();
                    let k = printable_char.unwrap_or(key).to_owned();
                    return (k, format!("Key{up}"), up as u32);
                }
                if ch.is_ascii_digit() {
                    let k = printable_char.unwrap_or(key).to_owned();
                    return (k, format!("Digit{ch}"), ch as u32);
                }
                let k = printable_char.unwrap_or(key).to_owned();
                let kc = k.chars().next().map(|c| c as u32).unwrap_or(0);
                return (k.clone(), k, kc);
            }
            let k = printable_char.unwrap_or(key).to_owned();
            let kc = k.chars().next().map(|c| c as u32).unwrap_or(0);
            (k.clone(), k, kc)
        }
    }
}

fn keyboard_press() -> JsiValue {
    JsiValue::Object(vec![("detail".to_owned(), JsiValue::Number(0.0))])
}

fn key_event_value(key: &str, key_char: Option<&str>) -> (JsiValue, u32) {
    let (norm_key, code, key_code) = normalize_key_info(key, key_char);
    let payload = JsiValue::Object(vec![
        ("key".to_owned(), JsiValue::String(norm_key)),
        ("code".to_owned(), JsiValue::String(code)),
        ("keyCode".to_owned(), JsiValue::Number(key_code as f64)),
        ("isComposing".to_owned(), JsiValue::Bool(false)),
    ]);
    (payload, key_code)
}

impl BakeDesktopHost {
    pub fn handle_key_down(&mut self, key: &str, shift: bool) -> bool {
        self.handle_key_down_full(key, shift, false, false, false, None, false)
    }

    pub fn handle_key_down_with_char(
        &mut self,
        key: &str,
        shift: bool,
        key_char: Option<&str>,
    ) -> bool {
        self.handle_key_down_full(key, shift, false, false, false, key_char, true)
    }

    pub fn handle_key_down_with_modifiers(
        &mut self,
        key: &str,
        shift: bool,
        ctrl: bool,
        alt: bool,
        meta: bool,
    ) -> bool {
        self.handle_key_down_full(key, shift, ctrl, alt, meta, None, false)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn handle_key_down_full(
        &mut self,
        key: &str,
        shift: bool,
        ctrl: bool,
        alt: bool,
        meta: bool,
        key_char: Option<&str>,
        insert_printable: bool,
    ) -> bool {
        self.handle_key_down_outcome(key, shift, ctrl, alt, meta, key_char, insert_printable)
            .dirty
    }

    #[allow(clippy::too_many_arguments)]
    pub fn handle_key_down_outcome(
        &mut self,
        key: &str,
        shift: bool,
        ctrl: bool,
        alt: bool,
        meta: bool,
        key_char: Option<&str>,
        insert_printable: bool,
    ) -> KeyDownOutcome {
        let handled = KeyDownOutcome {
            dirty: true,
            stop_propagation: true,
        };
        let lower = key.to_ascii_lowercase();
        let primary = if cfg!(target_os = "macos") { meta } else { ctrl };
        let word_mod = if cfg!(target_os = "macos") { alt } else { ctrl };

        if lower == "escape" || lower == "browserback" {
            if let Some(rt) = &self.runtime {
                if !self.doc.root.is_null()
                    && rt.dispatch_event(self.doc.root, "closerequest", 0.0, None)
                {
                    self.commit_current();
                    return handled;
                }
            }
            let act = unsafe { self.doc.request_close() };
            if let bake_core::overlay::CloseAction::DismissNode { node, .. } = act {
                if let Some(rt) = &self.runtime {
                    rt.dispatch_event(node, "dismiss", 0.0, None);
                }
                self.commit_current();
                return handled;
            }
        }

        let focused = self.doc.input.focused;
        let is_composing = !focused.is_null()
            && self
                .text_edits
                .get(&(focused as usize))
                .is_some_and(|e| e.marked_range.is_some());
        let (norm_key, code, key_code) = normalize_key_info(key, key_char);

        let mut js_handled = false;
        let mut default_prevented = false;
        if !focused.is_null() {
            if let Some(rt) = &self.runtime {
                let payload = JsiValue::Object(vec![
                    ("key".to_owned(), JsiValue::String(norm_key.clone())),
                    ("code".to_owned(), JsiValue::String(code)),
                    ("keyCode".to_owned(), JsiValue::Number(key_code as f64)),
                    ("shiftKey".to_owned(), JsiValue::Bool(shift)),
                    ("ctrlKey".to_owned(), JsiValue::Bool(ctrl)),
                    ("altKey".to_owned(), JsiValue::Bool(alt)),
                    ("metaKey".to_owned(), JsiValue::Bool(meta)),
                    ("isComposing".to_owned(), JsiValue::Bool(is_composing)),
                ]);
                let flags = rt.dispatch_event_flags(focused, "keydown", key_code as f64, Some(&payload));
                js_handled = (flags & 1) != 0;
                default_prevented = (flags & 2) != 0;
            }
        }

        if default_prevented {
            self.commit_current();
            return handled;
        }

        if lower == "tab" {
            let prev = self.doc.input.focused;
            let next = unsafe { self.doc.focus_next(shift) };
            if prev != next {
                if !prev.is_null() && unsafe { !(*prev).removed } {
                    if let Some(ed) = self.text_edits.get_mut(&(prev as usize)) {
                        ed.unmark_text();
                    }
                    self.commit_field_on_blur(prev);
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(prev, "blur", 0.0, None);
                    }
                }
                if !next.is_null() && unsafe { Self::is_text_control(next) } {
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
                if !next.is_null() {
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(next, "focus", 0.0, None);
                    }
                }
            }
            self.commit_current();
            return handled;
        }

        if focused.is_null() {
            return KeyDownOutcome::default();
        }

        let is_text = unsafe { Self::is_text_control(focused) };
        if is_text {
            let (mut val, read_only, multiline, max_len) = unsafe {
                let Some(ctrl_state) = &(*focused).control else {
                    if js_handled {
                        self.commit_current();
                    }
                    return KeyDownOutcome {
                        dirty: js_handled,
                        stop_propagation: false,
                    };
                };
                (
                    ctrl_state.value.clone(),
                    ctrl_state.read_only || ctrl_state.disabled,
                    ctrl_state.kind == ControlKind::TextArea || ctrl_state.multiline,
                    ctrl_state.max_length,
                )
            };

            if primary {
                match lower.as_str() {
                    "a" => {
                        let ed = self
                            .text_edits
                            .entry(focused as usize)
                            .or_insert_with(|| TextEditState::at_end(&val));
                        ed.select_all(&val);
                        self.sync_control_selection(focused);
                        self.commit_current();
                        return handled;
                    }
                    "c" => {
                        let sel = self
                            .text_edits
                            .get(&(focused as usize))
                            .map(|ed| ed.selected_text(&val).to_owned())
                            .unwrap_or_default();
                        if !sel.is_empty() {
                            write_os_clipboard(&sel);
                            self.state.clipboard = sel;
                        }
                        return handled;
                    }
                    "x" => {
                        let sel = self
                            .text_edits
                            .get(&(focused as usize))
                            .map(|ed| ed.selected_text(&val).to_owned())
                            .unwrap_or_default();
                        if !sel.is_empty() {
                            write_os_clipboard(&sel);
                            self.state.clipboard = sel;
                            if !read_only {
                                let ed = self
                                    .text_edits
                                    .entry(focused as usize)
                                    .or_insert_with(|| TextEditState::at_end(&val));
                                if ed.backspace(&mut val, false) {
                                    self.commit_text_mutation(focused, val, true);
                                }
                            }
                        }
                        return handled;
                    }
                    "v" => {
                        if !read_only {
                            let clip = read_os_clipboard()
                                .unwrap_or_else(|| self.state.clipboard.clone());
                            let paste_text = if multiline {
                                clip.replace("\r\n", "\n")
                            } else {
                                clip.replace(['\r', '\n'], " ")
                            };
                            if !paste_text.is_empty() {
                                let ed = self
                                    .text_edits
                                    .entry(focused as usize)
                                    .or_insert_with(|| TextEditState::at_end(&val));
                                if ed.insert_text(&mut val, &paste_text, max_len) {
                                    self.commit_text_mutation(focused, val, true);
                                    return handled;
                                }
                            }
                        }
                        return handled;
                    }
                    "z" => {
                        if !read_only {
                            let ed = self
                                .text_edits
                                .entry(focused as usize)
                                .or_insert_with(|| TextEditState::at_end(&val));
                            if ed.undo(&mut val) {
                                self.commit_text_mutation(focused, val, true);
                                return handled;
                            }
                        }
                        return handled;
                    }
                    _ => {}
                }
            }

            match norm_key.as_str() {
                "ArrowLeft" => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    if cfg!(target_os = "macos") && primary {
                        ed.move_home(&val, shift, multiline);
                    } else {
                        ed.move_left(&val, shift, word_mod);
                    }
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "ArrowRight" => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    if cfg!(target_os = "macos") && primary {
                        ed.move_end(&val, shift, multiline);
                    } else {
                        ed.move_right(&val, shift, word_mod);
                    }
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "ArrowUp" if multiline => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    ed.move_up(&val, shift);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "ArrowDown" if multiline => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    ed.move_down(&val, shift);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "Home" => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    ed.move_home(&val, shift, multiline);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "End" => {
                    let ed = self
                        .text_edits
                        .entry(focused as usize)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    ed.move_end(&val, shift, multiline);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "Backspace" => {
                    if !read_only {
                        let ed = self
                            .text_edits
                            .entry(focused as usize)
                            .or_insert_with(|| TextEditState::at_end(&val));
                        if cfg!(target_os = "macos") && primary && ed.anchor == ed.cursor {
                            ed.move_home(&val, true, multiline);
                        }
                        if ed.backspace(&mut val, word_mod) {
                            self.commit_text_mutation(focused, val, true);
                            return handled;
                        }
                    }
                    return KeyDownOutcome {
                        dirty: js_handled,
                        stop_propagation: true,
                    };
                }
                "Delete" => {
                    if !read_only {
                        let ed = self
                            .text_edits
                            .entry(focused as usize)
                            .or_insert_with(|| TextEditState::at_end(&val));
                        if ed.delete_forward(&mut val, word_mod) {
                            self.commit_text_mutation(focused, val, true);
                            return handled;
                        }
                    }
                    return KeyDownOutcome {
                        dirty: js_handled,
                        stop_propagation: true,
                    };
                }
                "Enter" => {
                    if multiline && !read_only && (shift || !js_handled) {
                        let ed = self
                            .text_edits
                            .entry(focused as usize)
                            .or_insert_with(|| TextEditState::at_end(&val));
                        if ed.insert_text(&mut val, "\n", max_len) {
                            self.commit_text_mutation(focused, val, true);
                            return handled;
                        }
                    }
                    if !multiline {
                        // Return commits a single-line field: `change` when it was edited since
                        // its last commit, then `submit`.
                        let edited =
                            commit_value(&mut self.focused_value_on_entry, focused as usize, &val);
                        if let Some(rt) = &self.runtime {
                            let changed = edited.is_some_and(|value| {
                                rt.dispatch_event(
                                    focused,
                                    "change",
                                    0.0,
                                    Some(&JsiValue::String(value)),
                                )
                            });
                            let extra = JsiValue::String(val);
                            let ok = rt.dispatch_event(focused, "submit", 0.0, Some(&extra))
                                || rt.dispatch_event(
                                    focused,
                                    "press",
                                    0.0,
                                    Some(&keyboard_press()),
                                );
                            if ok || changed || js_handled {
                                self.commit_current();
                                return handled;
                            }
                        }
                    }
                    if js_handled {
                        self.commit_current();
                    }
                    return KeyDownOutcome {
                        dirty: js_handled,
                        stop_propagation: true,
                    };
                }
                _ => {}
            }

            if insert_printable && !ctrl && !meta {
                if let Some(ch) =
                    key_char.filter(|s| !s.is_empty() && !s.chars().all(|c| c.is_control()))
                {
                    if self.insert_text_at_cursor(ch) {
                        return handled;
                    }
                }
            }
            if js_handled {
                self.commit_current();
            }
            return KeyDownOutcome {
                dirty: js_handled,
                stop_propagation: false,
            };
        } else if norm_key == "Enter" || norm_key == " " {
            unsafe {
                if let Some(ctrl_state) = &mut (*focused).control {
                    if !ctrl_state.disabled
                        && matches!(
                            ctrl_state.kind,
                            ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle
                        )
                    {
                        let next = match ctrl_state.kind {
                            ControlKind::Radio => true,
                            _ => !ctrl_state.checked,
                        };
                        if ctrl_state.checked != next {
                            ctrl_state.checked = next;
                            mark_dirty(focused, DIRTY_CONTROL | DIRTY_A11Y);
                            if let Some(rt) = &self.runtime {
                                let s = JsiValue::String(if next { "true" } else { "false" }.to_owned());
                                rt.dispatch_event(
                                    focused,
                                    "change",
                                    if next { 1.0 } else { 0.0 },
                                    Some(&s),
                                );
                            }
                            self.commit_current();
                            return handled;
                        }
                    }
                }
            }
            if let Some(rt) = &self.runtime {
                if rt.dispatch_event(focused, "press", 0.0, Some(&keyboard_press())) {
                    self.commit_current();
                    return handled;
                }
            }
        }

        if js_handled {
            self.commit_current();
        }
        KeyDownOutcome {
            dirty: js_handled,
            stop_propagation: js_handled,
        }
    }

    pub fn handle_key_up(&mut self, key: &str, key_char: Option<&str>) -> bool {
        let focused = self.doc.input.focused;
        if focused.is_null() {
            return false;
        }
        if let Some(rt) = &self.runtime {
            let (payload, key_code) = key_event_value(key, key_char);
            let ok = rt.dispatch_event(focused, "keyup", key_code as f64, Some(&payload));
            if ok {
                self.commit_current();
            }
            return ok;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_key_info_maps_named_keys_letters_digits_and_key_char() {
        assert_eq!(normalize_key_info("return", None), ("Enter".into(), "Enter".into(), 13));
        assert_eq!(normalize_key_info("ESC", None), ("Escape".into(), "Escape".into(), 27));
        assert_eq!(normalize_key_info("space", None), (" ".into(), "Space".into(), 32));
        assert_eq!(normalize_key_info("up", None), ("ArrowUp".into(), "ArrowUp".into(), 38));
        assert_eq!(normalize_key_info("a", Some("A")), ("A".into(), "KeyA".into(), 'A' as u32));
        assert_eq!(normalize_key_info("5", Some("%")), ("%".into(), "Digit5".into(), '5' as u32));
        // Control chars in key_char are ignored in favor of key
        assert_eq!(normalize_key_info("c", Some("\x03")), ("c".into(), "KeyC".into(), 'C' as u32));
    }
}
