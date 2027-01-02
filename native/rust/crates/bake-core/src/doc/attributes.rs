use super::*;

#[inline]
fn resolve_disabled(disabled: Option<&str>, aria_disabled: Option<&str>) -> bool {
    match disabled {
        Some(v) => v != "false",
        None => matches!(aria_disabled, Some("true") | Some("1") | Some("")),
    }
}

#[inline]
fn resolve_checked(
    checked: Option<&str>,
    aria_checked: Option<&str>,
    writing_checked_attr: bool,
) -> (Option<bool>, bool, bool) {
    if let Some(v) = checked {
        let chk = v != "false";
        (Some(chk), false, chk)
    } else if let Some(v) = aria_checked {
        let mixed = v == "mixed";
        let chk = v != "false" && v != "0";
        (Some(chk), mixed, chk)
    } else if writing_checked_attr {
        (Some(false), false, false)
    } else {
        (None, false, false)
    }
}

impl DocCore {
    pub unsafe fn set_attr(&mut self, node: *mut Node, name: &str, value: Option<&str>) {
        if node.is_null() || (*node).removed {
            return;
        }
        if name.eq_ignore_ascii_case("id") {
            let next = value.map(|s| s.to_owned());
            if (*node).id != next {
                self.references.ask(node);
                (*node).id = next;
                self.references.ask(node);
                self.labels_dirty = true;
                self.layout_state.invalidate();
                mark_dirty(node, DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_A11Y);
            }
            return;
        }
        if name.eq_ignore_ascii_case("class") || name.eq_ignore_ascii_case("classname") {
            self.set_class_list(node, value.unwrap_or(""));
            return;
        }
        let names_other =
            (name.eq_ignore_ascii_case("for") || name.eq_ignore_ascii_case("htmlFor")) && (*node).get_attr(name) != value;
        if names_other {
            self.references.forget_label(node);
            self.relabel(node);
            self.has_for |= value.is_some();
            // Without a stylesheet nothing else marks the page, and the next commit would end before it asks the fields.
            mark_dirty(node, DIRTY_A11Y);
        }
        // An `<input type="hidden">` has no label, so a label around it names the next control. It gives no name either.
        // A slider sets its `type` again with each new value of a drag, and the same one changes nobody's name.
        if name.eq_ignore_ascii_case("type") && (*node).get_attr("type") != value {
            self.relabel(node);
            self.references.ask_for(node);
            // One that is no control any more is not found with the others.
            mark_dirty(node, DIRTY_A11Y);
        }
        if name.eq_ignore_ascii_case("tabindex") {
            (*node).tab_index = value.and_then(|v| v.parse::<i32>().ok());
        }
        let hidden = name.eq_ignore_ascii_case("hidden");
        if hidden && value.is_some() {
            // `[hidden]` is a rule of the browser's sheet. It counts without a stylesheet of the app too, also when
            // the last one goes later.
            self.css.observe_inline_style();
        }
        if name.eq_ignore_ascii_case("role") || name.eq_ignore_ascii_case("accessibilityrole") {
            let next = value.and_then(AxRole::from_aria_role);
            let prev = (*node).a11y.role_override;
            if prev != next {
                // A text with a press handler is a label until it has a role.
                if (*node).kind == Tag::Text && (*node).handlers & HANDLER_PRESS != 0 {
                    self.relabel(node);
                }
                (*node).a11y.role_override = next;
                mark_dirty(node, DIRTY_A11Y);
                if prev == Some(AxRole::Banner) || next == Some(AxRole::Banner) {
                    self.sync_banner_role(node, next == Some(AxRole::Banner));
                }
            }
            if matches!(value, Some("status") | Some("log")) && (*node).a11y.live_region == 0 {
                (*node).a11y.live_region = 1;
                mark_dirty(node, DIRTY_A11Y);
            } else if matches!(value, Some("alert")) && (*node).a11y.live_region == 0 {
                (*node).a11y.live_region = 2;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-live") {
            let next = match value {
                Some(v) if v.eq_ignore_ascii_case("assertive") => 2,
                Some(v) if v.eq_ignore_ascii_case("polite") => 1,
                _ => 0,
            };
            if (*node).a11y.live_region != next {
                (*node).a11y.live_region = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-description")
            || name.eq_ignore_ascii_case("accessibilityhint")
        {
            let next: Option<Box<str>> = value.filter(|s| !s.is_empty()).map(|s| s.into());
            if (*node).a11y.hint != next {
                (*node).a11y.hint = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-describedby") {
            let next: Option<Box<str>> = value.filter(|s| !s.is_empty()).map(|s| s.into());
            if (*node).a11y.described_by != next {
                (*node).a11y.described_by = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-errormessage") {
            let next: Option<Box<str>> = value.filter(|s| !s.is_empty()).map(|s| s.into());
            if (*node).a11y.error_message != next {
                self.references.forget(node);
                (*node).a11y.error_message = next;
                self.references.add(node);
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-labelledby") {
            let next: Option<Box<str>> = value.filter(|s| !s.is_empty()).map(|s| s.into());
            if (*node).a11y.labelled_by != next {
                self.references.forget(node);
                (*node).a11y.labelled_by = next;
                self.references.add(node);
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-label")
            || name.eq_ignore_ascii_case("accessibilitylabel")
        {
            let next: Option<Box<str>> = value.map(|s| s.into()).or_else(|| {
                if (*node).kind == Tag::Image {
                    (*node)
                        .get_attr("alt")
                        .filter(|s| !s.is_empty())
                        .map(|s| s.into())
                } else {
                    None
                }
            });
            if (*node).a11y.label != next {
                (*node).a11y.label = next;
                mark_dirty(node, DIRTY_A11Y);
                self.rename_outer(node);
            }
        } else if name.eq_ignore_ascii_case("alt")
            && (*node).kind == Tag::Image
        {
            let has_explicit_aria = (*node).get_attr("aria-label").is_some()
                || (*node).get_attr("accessibilitylabel").is_some();
            if !has_explicit_aria {
                let next: Option<Box<str>> = value.filter(|s| !s.is_empty()).map(|s| s.into());
                if (*node).a11y.label != next {
                    (*node).a11y.label = next;
                    mark_dirty(node, DIRTY_A11Y);
                    self.rename_outer(node);
                }
            }
        } else if name.eq_ignore_ascii_case("aria-hidden") {
            let next = matches!(value, Some("true") | Some("1"));
            if (*node).a11y.hidden != next {
                (*node).a11y.hidden = next;
                mark_dirty(node, DIRTY_A11Y);
                self.rename_outer(node);
                // Also the labels in it: what gives them a name can change too.
                self.ask_in_page(&[node], false);
            }
        } else if name.eq_ignore_ascii_case("aria-disabled") {
            let dis = resolve_disabled((*node).get_attr("disabled"), value);
            if (*node).a11y.disabled != dis {
                (*node).a11y.disabled = dis;
                mark_dirty(node, DIRTY_A11Y);
            }
            if let Some(ctrl) = &mut (*node).control {
                if ctrl.disabled != dis {
                    ctrl.disabled = dis;
                    mark_dirty(node, DIRTY_CONTROL | DIRTY_A11Y);
                }
            }
        } else if name.eq_ignore_ascii_case("aria-checked") {
            let (next, mixed, chk) = resolve_checked((*node).get_attr("checked"), value, false);
            if (*node).a11y.checked != next || (*node).a11y.checked_mixed != mixed {
                (*node).a11y.checked = next;
                (*node).a11y.checked_mixed = mixed;
                mark_dirty(node, DIRTY_A11Y);
            }
            if let Some(ctrl) = &mut (*node).control {
                if ctrl.checked != chk {
                    ctrl.checked = chk;
                    mark_dirty(node, DIRTY_CONTROL | DIRTY_A11Y);
                }
            }
        } else if name.eq_ignore_ascii_case("aria-pressed") {
            let next = value.and_then(TriState::from_aria);
            if (*node).a11y.pressed != next {
                (*node).a11y.pressed = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-busy") {
            let next = matches!(value, Some("true") | Some("1"));
            if (*node).a11y.busy != next {
                (*node).a11y.busy = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-invalid") {
            let next = value.is_some_and(|v| !v.is_empty() && v != "false" && v != "0");
            if (*node).a11y.invalid != next {
                (*node).a11y.invalid = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-required") || name.eq_ignore_ascii_case("required") {
            let next = value.is_some_and(|v| v != "false" && v != "0");
            if (*node).a11y.required != next {
                (*node).a11y.required = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-haspopup") {
            let next: Option<Box<str>> = value
                .filter(|v| !v.is_empty() && *v != "false")
                .map(|v| if v == "true" { "menu" } else { v }.into());
            if (*node).a11y.has_popup != next {
                (*node).a11y.has_popup = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-valuemin") {
            let next = value.and_then(|v| v.parse::<f64>().ok());
            if (*node).a11y.range_min != next {
                (*node).a11y.range_min = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-valuemax") {
            let next = value.and_then(|v| v.parse::<f64>().ok());
            if (*node).a11y.range_max != next {
                (*node).a11y.range_max = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-selected") || name.eq_ignore_ascii_case("selected")
        {
            let next = matches!(value, Some("true") | Some("1") | Some(""));
            if (*node).a11y.selected != next {
                (*node).a11y.selected = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-expanded") {
            let next = value.map(|v| v == "true" || v == "1");
            if (*node).a11y.expanded != next {
                (*node).a11y.expanded = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-modal") {
            let next = matches!(value, Some("true") | Some("1"));
            if (*node).a11y.modal != next {
                (*node).a11y.modal = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-level") {
            let next = value.and_then(|v| v.parse::<u8>().ok()).unwrap_or(0);
            if (*node).a11y.heading_level != next {
                (*node).a11y.heading_level = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-valuenow") {
            let next: Option<Box<str>> = value.map(|s| s.into());
            let num = value.and_then(|v| v.parse::<f64>().ok());
            if (*node).a11y.value != next || (*node).a11y.range_now != num {
                (*node).a11y.value = next;
                (*node).a11y.range_now = num;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("aria-valuetext") {
            let next: Option<Box<str>> = value.map(|s| s.into());
            if (*node).a11y.value_text != next || (*node).a11y.value != next {
                (*node).a11y.value_text = next.clone();
                (*node).a11y.value = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("data-testid") || name.eq_ignore_ascii_case("testid") {
            let next: Option<Box<str>> = value.map(|s| s.into());
            if (*node).a11y.test_id != next {
                (*node).a11y.test_id = next;
                mark_dirty(node, DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("disabled") {
            let dis = resolve_disabled(value, (*node).get_attr("aria-disabled"));
            if (*node).a11y.disabled != dis {
                (*node).a11y.disabled = dis;
                mark_dirty(node, DIRTY_A11Y);
            }
            if let Some(ctrl) = &mut (*node).control {
                if ctrl.disabled != dis {
                    ctrl.disabled = dis;
                    mark_dirty(node, DIRTY_CONTROL | DIRTY_A11Y);
                }
            }
        } else if name.eq_ignore_ascii_case("checked") {
            let (next, mixed, chk) = resolve_checked(value, (*node).get_attr("aria-checked"), true);
            (*node).a11y.checked = next;
            (*node).a11y.checked_mixed = mixed;
            mark_dirty(node, DIRTY_A11Y);
            if let Some(ctrl) = &mut (*node).control {
                ctrl.checked = chk;
                ctrl.checked_generation = ctrl.checked_generation.wrapping_add(1);
                mark_dirty(node, DIRTY_CONTROL | DIRTY_A11Y);
            }
        } else if name.eq_ignore_ascii_case("value") {
            if let Some(ctrl) = &mut (*node).control {
                let v = value.unwrap_or("");
                let changed = ctrl.value != v;
                if changed {
                    ctrl.value.clear();
                    ctrl.value.push_str(v);
                    if let Ok(num) = v.parse::<f64>() {
                        ctrl.numeric_value = num;
                    }
                }
                // Always mark DIRTY_CONTROL even when `ctrl.value == v`: native text inputs mutate
                // locally on user typing without updating `ctrl.value`, so controlled-input clamping
                // back to the previous prop value must still flush `set_control` to the host.
                mark_dirty(node, if changed { DIRTY_CONTROL | DIRTY_A11Y } else { DIRTY_CONTROL });
                if changed && (*node).computed.field_sizing_content {
                    mark_dirty(node, DIRTY_LAYOUT);
                    self.layout.mark_dirty((*node).layout_id);
                    self.layout_state.invalidate();
                }
            }
        } else if name.eq_ignore_ascii_case("placeholder") {
            if let Some(ctrl) = &mut (*node).control {
                let p = value.unwrap_or("");
                if ctrl.placeholder != p {
                    ctrl.placeholder = p.to_owned();
                    mark_dirty(node, DIRTY_CONTROL);
                    self.references.ask_for(node);
                    if (*node).computed.field_sizing_content {
                        mark_dirty(node, DIRTY_LAYOUT);
                        self.layout.mark_dirty((*node).layout_id);
                        self.layout_state.invalidate();
                    }
                }
            }
        } else if name.eq_ignore_ascii_case("placeholdertextcolor") {
            mark_dirty(node, DIRTY_STYLE);
        } else if name.eq_ignore_ascii_case("min") {
            if let Some(ctrl) = &mut (*node).control {
                ctrl.min = value.and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
                mark_dirty(node, DIRTY_CONTROL);
            }
        } else if name.eq_ignore_ascii_case("max") {
            if let Some(ctrl) = &mut (*node).control {
                ctrl.max = value.and_then(|v| v.parse::<f64>().ok()).unwrap_or(100.0);
                mark_dirty(node, DIRTY_CONTROL);
            }
        } else if name.eq_ignore_ascii_case("step") {
            if let Some(ctrl) = &mut (*node).control {
                ctrl.step = value.and_then(|v| v.parse::<f64>().ok()).unwrap_or(1.0);
                mark_dirty(node, DIRTY_CONTROL);
            }
        } else if (*node).kind == Tag::TextInput
            && (name.eq_ignore_ascii_case("multiline") || name.eq_ignore_ascii_case("type"))
        {
            // Both attributes can be replayed in either order from a snapshot.
            let multiline = if name.eq_ignore_ascii_case("multiline") {
                matches!(value, Some("true" | "1"))
            } else {
                (*node).control.as_ref().is_some_and(|c| c.multiline)
            };
            let ty = if name.eq_ignore_ascii_case("type") { value } else { (*node).get_attr("type") };
            let kind = if multiline { ControlKind::TextArea } else { ControlKind::from_input_type(ty.unwrap_or("text")) };
            let secure = ty == Some("password");
            let ctrl = (*node).control.get_or_insert_with(ControlState::default);
            ctrl.multiline = multiline;
            ctrl.kind = kind;
            if name.eq_ignore_ascii_case("type") {
                ctrl.secure = secure;
            }
            mark_dirty(node, DIRTY_CONTROL | DIRTY_LAYOUT | DIRTY_A11Y);
            self.layout.mark_dirty((*node).layout_id);
            self.layout_state.invalidate();
        } else if name.eq_ignore_ascii_case("securetextentry") {
            let sec = matches!(value, Some("true") | Some("1"));
            let ctrl = (*node).control.get_or_insert_with(ControlState::default);
            ctrl.secure = sec;
            mark_dirty(node, DIRTY_CONTROL);
        } else if name.eq_ignore_ascii_case("maxlength") {
            let ml = value.and_then(|v| v.parse::<u32>().ok());
            let ctrl = (*node).control.get_or_insert_with(ControlState::default);
            ctrl.max_length = ml;
            mark_dirty(node, DIRTY_CONTROL);
        } else if name == super::touch::ROW_CHANGE_ATTR {
            // Unknown to CSS and to the hosts, so nothing is restyled for it.
            (*node).set_attr(name, value);
            self.end_press_in(node);
            return;
        } else if (*node).kind == Tag::List && name == scroll_wish::SCROLL_INDEX {
            // A command for the host, so nothing is restyled for it.
            if (*node).set_attr(name, value) {
                self.note_scroll_index(node);
            }
            return;
        } else if self.set_refresh_attr(node, name, value) {
            return;
        } else if name.eq_ignore_ascii_case(STYLE_SCOPE_ATTR) {
            // A style scope (`css_bridge::scope`): the subtree restyles against its sheet alone.
            if let Some(key) = value.filter(|k| !k.is_empty()) {
                self.css.style_scope(key);
            }
            if (*node).set_attr(name, value) {
                self.layout_state.invalidate();
                mark_dirty(node, DIRTY_STYLE | DIRTY_RESTYLE_SUBTREE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT);
            }
            return;
        } else if name.eq_ignore_ascii_case("dir") {
            if value.is_some_and(|s| !s.trim().is_empty()) {
                self.css.observe_inline_style();
            }
            if (*node).set_attr(name, value) {
                self.layout_state.invalidate();
                mark_dirty(
                    node,
                    DIRTY_STYLE | DIRTY_RESTYLE_SUBTREE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT,
                );
            }
            return;
        } else if hidden && self.css.is_empty() {
            if (*node).set_attr(name, value) {
                self.layout_state.invalidate();
                mark_dirty(node, DIRTY_STYLE | DIRTY_RESTYLE_SUBTREE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT);
            }
            return;
        } else if name.eq_ignore_ascii_case("style") {
            if value.is_some_and(|s| !s.trim().is_empty()) {
                self.css.observe_inline_style();
            }
            if (*node).set_attr(name, value) {
                self.layout_state.invalidate();
                mark_dirty(
                    node,
                    DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT | DIRTY_TRANSFORM | DIRTY_A11Y,
                );
            }
            return;
        }

        let changed = (*node).set_attr(name, value);
        if names_other {
            self.references.add_label(node);
        }
        if changed {
            // Options travel with the handler binding even when the listener mask stays the same.
            if (*node).kind == Tag::ScrollView && [
                "data-bake-snap-interval", "data-bake-paging", "data-bake-scroll-horizontal", "data-bake-scroll-drag",
            ].iter().any(|key| name.eq_ignore_ascii_case(key)) {
                mark_dirty(node, DIRTY_HANDLERS);
            }
            if (*node).kind == Tag::List && name.eq_ignore_ascii_case(crate::list_place::FULL_WIDTH_ROWS) {
                self.layout_state.invalidate();
                for &slot in &(*node).children {
                    mark_dirty(slot, DIRTY_LAYOUT);
                }
                scroll_wish::visit_list(node);
            }
            if (*node).kind == Tag::List && name == crate::list_place::LIST_ROWS {
                scroll_wish::visit_list(node);
            }
            if (*node).kind == Tag::Modal && matches!(name, "data-bake-level" | "data-bake-pass" | "aria-modal") {
                self.configure_overlay(node, self.overlays.focus_scope());
            }
            if !self.css.is_empty()
                || ((matches!((*node).kind, Tag::Svg | Tag::Image) || (*node).is_custom(crate::custom_view::CUSTOM_TYPE_CANVAS))
                    && (name.eq_ignore_ascii_case("width") || name.eq_ignore_ascii_case("height")))
                || ((*node).kind == Tag::Text && name.eq_ignore_ascii_case("data-bake-text"))
                || ((*node).kind == Tag::TextInput
                    && (name.eq_ignore_ascii_case("size") || name.eq_ignore_ascii_case("rows")))
            {
                if (*node).kind == Tag::TextInput
                    && (name.eq_ignore_ascii_case("size") || name.eq_ignore_ascii_case("rows"))
                {
                    (*node).default_width.set(None);
                    self.layout.mark_dirty((*node).layout_id);
                }
                self.layout_state.invalidate();
                mark_dirty(node, DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL);
            }
        }
    }

    /// Dev-only validation of a raw inline CSS `style` attribute via `bake-css`.
    pub fn lint_inline_style(&self, style_attr: &str) -> Option<String> {
        self.css.lint_inline_style(style_attr)
    }

    pub unsafe fn set_handlers(&mut self, node: *mut Node, mask: u32) {
        if node.is_null() || (*node).removed {
            return;
        }
        if (*node).handlers == mask {
            return;
        }
        let press_changed = ((*node).handlers ^ mask) & HANDLER_PRESS != 0;
        (*node).handlers = mask;
        if press_changed {
            self.relabel(node);
            mark_dirty(node, DIRTY_HANDLERS | DIRTY_A11Y);
        } else {
            mark_dirty(node, DIRTY_HANDLERS);
        }
        // The host view of a text inside a paragraph is the one of the paragraph.
        let mut outer = (*node).parent;
        while !outer.is_null() && (*outer).paragraph.is_some() {
            mark_dirty(outer, DIRTY_HANDLERS);
            outer = (*outer).parent;
        }
    }
}
