//! Keyboard normalization, `keydown`/`keyup` event dispatch, Tab focus traversal, Escape
//! close-watcher handling, text-editing shortcuts, and control keyboard activation.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::controls::ControlKind;
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS;
use bake_jsi::{JsiValue, KeyEvent};

use crate::text_edit::TextEditState;

use super::BakeDesktopHost;
use super::control_activation::is_checkable_control_kind;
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

impl BakeDesktopHost {
    // Focused keys already bubble to the root. With no focus, only enter JS for a subscribed root.
    fn root_listens_for_keys(&self) -> bool {
        unsafe { self.doc.root.as_ref() }
            .is_some_and(|root| root.handlers & bake_core::style_keys::HANDLER_KEY != 0)
    }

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
        self.handle_key_down_with_repeat(key, shift, ctrl, alt, meta, key_char, insert_printable, false)
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn handle_key_down_with_repeat(
        &mut self,
        key: &str,
        shift: bool,
        ctrl: bool,
        alt: bool,
        meta: bool,
        key_char: Option<&str>,
        insert_printable: bool,
        repeat: bool,
    ) -> KeyDownOutcome {
        let handled = KeyDownOutcome {
            dirty: true,
            stop_propagation: true,
        };
        self.doc.note_key_down(ctrl || alt || meta);
        let lower = key.to_ascii_lowercase();
        let primary = if cfg!(target_os = "macos") { meta } else { ctrl };
        let word_mod = if cfg!(target_os = "macos") { alt } else { ctrl };

        if lower == "escape" || lower == "browserback" {
            if let Some(marked) = self.ime_marked_text_range() {
                self.ime_replace_text_in_range(Some(marked), "");
                return handled;
            }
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
        let id = unsafe { focused.as_ref().map(|n| u64::from(n.layout_id)) };
        let control = unsafe { focused.as_ref().and_then(|n| n.control.as_ref()) };
        let is_composing = id
            .and_then(|id| self.text_edits.get(&id))
            .zip(control)
            .is_some_and(|(e, c)| e.marked_range(&c.value).is_some());
        let (norm_key, code, key_code) = normalize_key_info(key, key_char);

        let mut js_handled = false;
        let mut default_prevented = false;
        if !focused.is_null() || self.root_listens_for_keys() {
            let target = if focused.is_null() { self.doc.root } else { focused };
            if let Some(rt) = &self.runtime {
                let flags = rt.dispatch_key_event(target, KeyEvent {
                    key: &norm_key,
                    code: &code,
                    key_code,
                    down: true,
                    shift,
                    ctrl,
                    alt,
                    meta,
                    is_composing,
                    repeat,
                });
                js_handled = (flags & 1) != 0;
                default_prevented = (flags & 2) != 0;
            }
        }

        if default_prevented {
            self.commit_current();
            return handled;
        }

        if lower == "tab" {
            self.report_focus();
            let next = unsafe { self.doc.focus_next(shift) };
            self.report_focus();
            // A focus handler may already have redirected focus to a different field.
            if next == self.doc.input.focused && self.focused_is_text_input() {
                let id = unsafe { u64::from((*next).layout_id) };
                if let Some(edit) = self.text_edits.get_mut(&id) {
                    edit.view.tab_focus = true;
                }
            }
            self.commit_current();
            return handled;
        }

        let Some(id) = id else {
            if js_handled {
                self.commit_current();
            }
            return KeyDownOutcome { dirty: js_handled, stop_propagation: false };
        };
        // A keydown listener can move focus while the original field is still mounted.
        let Some(focused) = self.live_node(id).filter(|&node| node == self.doc.input.focused) else {
            self.commit_current();
            return handled;
        };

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
                            .entry(id)
                            .or_insert_with(|| TextEditState::at_end(&val));
                        ed.select_all(&val);
                        self.sync_control_selection(focused);
                        self.commit_current();
                        return handled;
                    }
                    "c" => {
                        let sel = self
                            .text_edits
                            .get(&(id))
                            .map(|ed| ed.selected_text(&val).to_owned())
                            .unwrap_or_default();
                        if !sel.is_empty() {
                            self.state.clipboard.write(sel);
                        }
                        return handled;
                    }
                    "x" => {
                        let sel = self
                            .text_edits
                            .get(&(id))
                            .map(|ed| ed.selected_text(&val).to_owned())
                            .unwrap_or_default();
                        if !sel.is_empty() {
                            self.state.clipboard.write(sel);
                            if !read_only {
                                let ed = self
                                    .text_edits
                                    .entry(id)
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
                            let clip = self.state.clipboard.read();
                            let paste_text = if multiline {
                                clip.replace("\r\n", "\n")
                            } else {
                                clip.replace(['\r', '\n'], " ")
                            };
                            if !paste_text.is_empty() {
                                let ed = self
                                    .text_edits
                                    .entry(id)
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
                                .entry(id)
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
                        .entry(id)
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
                        .entry(id)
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
                    self.move_caret_line(focused, false, shift);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "ArrowDown" if multiline => {
                    self.move_caret_line(focused, true, shift);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "Home" => {
                    let ed = self
                        .text_edits
                        .entry(id)
                        .or_insert_with(|| TextEditState::at_end(&val));
                    ed.move_home(&val, shift, multiline);
                    self.sync_control_selection(focused);
                    self.commit_current();
                    return handled;
                }
                "End" => {
                    let ed = self
                        .text_edits
                        .entry(id)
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
                            .entry(id)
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
                            .entry(id)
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
                    if multiline && !read_only {
                        let ed = self
                            .text_edits
                            .entry(id)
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
                            commit_value(&mut self.focused_value_on_entry, id, &val);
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
                            let ok = self.live_node(id).is_some_and(|node| {
                                rt.dispatch_event(node, "submit", 0.0, Some(&extra))
                            }) || self.live_node(id).is_some_and(|node| {
                                rt.dispatch_event(node, "press", 0.0, Some(&keyboard_press()))
                            });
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
        } else if let Some(outcome) =
            self.handle_select_key(focused, &norm_key, alt, ctrl, meta, js_handled)
        {
            return outcome;
        }

        // An `<input>` on the web: Enter does nothing there.
        let checkable = unsafe { (*focused).control.as_ref() }.is_some_and(|c| is_checkable_control_kind(c.kind));
        if norm_key == " " {
            // As in a browser, the key up presses (`release_space`), however often the key repeats.
            self.focus_report.hold_space(focused as usize);
            let pressable = checkable || unsafe { (*focused).handlers } & HANDLER_PRESS != 0;
            if js_handled {
                self.commit_current();
            }
            return KeyDownOutcome {
                dirty: js_handled,
                stop_propagation: js_handled || pressable,
            };
        }
        if norm_key == "Enter" && !(ctrl || alt || meta || checkable) {
            self.focus_report.release_space();
            if self.press_by_key(focused) {
                return handled;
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

    /// Another window has the keyboard: the key up of a held Space may never come, and presses nothing when it does.
    pub(crate) fn window_lost_focus(&mut self) {
        self.focus_report.release_space();
    }

    /// `press` on `node` from a key. Returns whether the page or the control took it.
    fn press_by_key(&mut self, node: *mut Node) -> bool {
        if let Some(changed) = self.activate_checkable_control(node, true) {
            return changed;
        }
        let taken = self
            .runtime
            .as_ref()
            .is_some_and(|rt| rt.dispatch_event(node, "press", 0.0, Some(&keyboard_press())));
        if taken {
            self.commit_current();
        }
        taken
    }

    pub fn handle_key_up(&mut self, key: &str, key_char: Option<&str>) -> bool {
        self.handle_key_up_with_modifiers(key, key_char, false, false, false, false)
    }

    pub(crate) fn handle_key_up_with_modifiers(
        &mut self,
        key: &str,
        key_char: Option<&str>,
        shift: bool,
        ctrl: bool,
        alt: bool,
        meta: bool,
    ) -> bool {
        let (key, code, key_code) = normalize_key_info(key, key_char);
        let held = (key == " ").then(|| self.focus_report.release_space()).flatten();
        let focused = self.doc.input.focused;
        let id = unsafe { focused.as_ref().map(|n| u64::from(n.layout_id)) };
        let target = if !focused.is_null() {
            focused
        } else if self.root_listens_for_keys() {
            self.doc.root
        } else {
            return false;
        };
        if let Some(rt) = &self.runtime {
            let flags = rt.dispatch_key_event(target, KeyEvent {
                key: &key,
                code: &code,
                key_code,
                down: false,
                shift,
                ctrl,
                alt,
                meta,
                ..Default::default()
            });
            let pressed = flags & 2 == 0
                && held == Some(focused as usize)
                // A `keyup` listener can remove the node or move focus.
                && id.and_then(|id| self.live_node(id)).is_some_and(|node| {
                    node == self.doc.input.focused && self.press_by_key(node)
                });
            if flags != 0 && !pressed {
                self.commit_current();
            }
            return flags != 0 || pressed;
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
