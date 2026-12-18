//! Actions assistive technology asks for on a node of the accessibility tree: focus, invoke,
//! toggle, set value and scroll. Each goes down the path the same act of a user takes, so the app
//! hears the events it would hear from a mouse, a wheel or a keyboard.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::a11y::{AxRole, effective_role};
use bake_core::controls::ControlKind;
use bake_core::node::{DIRTY_A11Y, DIRTY_CONTROL, Node, mark_dirty};
use bake_jsi::JsiValue;

use crate::a11y::select_menu::split_options_key;
use crate::a11y::{ChromeInvoke, is_chrome_part_key, node_key_of, resolve_chrome_invoke};
use crate::scene::collect_chrome_from_doc;

use crate::text_edit::{TextEditState, utf16_to_utf8_offset};

use super::BakeDesktopHost;
use super::slider_seek::SliderSeek;
use super::test_bridge::find_live_node;

impl BakeDesktopHost {
    /// Perform a semantic accessibility action (`"invoke"`, `"toggle"`, `"focus"`, `"setValue"`,
    /// a page step `"scrollUp"` / `"scrollDown"` / `"scrollLeft"` / `"scrollRight"`, or
    /// `"scrollIntoView"`) on a live node identified by its `node_key` from [`Self::a11y_tree`].
    pub fn a11y_perform_action(
        &mut self,
        node_key: u64,
        action: &str,
        value: Option<&str>,
    ) -> bool {
        // A title, a bar button or a tab of a native header or tab bar: not a node, a part of one.
        // A client that reads a tab as a toggle presses it with `toggle`.
        // A select's options menu is open until an item is chosen or anything else is done.
        if let Some(part) = split_options_key(node_key) {
            return self.a11y_options_action(part, action);
        }
        self.a11y_options_open = 0;
        if is_chrome_part_key(node_key) {
            return matches!(action, "invoke" | "toggle") && self.invoke_chrome_part(node_key);
        }
        let target = unsafe {
            find_live_node(self.doc.root, |n| {
                node_key_of(n as *const Node as usize) == node_key
            })
        };
        if target.is_null() {
            return false;
        }
        // Scrolling shows a node, it does not use it: a disabled one scrolls like any other.
        if let Some(moved) = self.a11y_scroll(target, action) {
            return moved;
        }
        if unsafe {
            (*target).a11y.disabled || (*target).control.as_ref().is_some_and(|c| c.disabled)
        } {
            return false;
        }
        match action {
            "showOptions" => self.a11y_show_options(target),
            "showMenu" => self.a11y_context_menu(target),
            "focus" => {
                self.set_focus_with_events(target, true);
                self.commit_current();
                true
            }
            "setValue" => {
                let text = value.unwrap_or("");
                self.set_focus_with_events(target, false);
                let ctrl_kind = unsafe { (*target).control.as_ref().map(|c| c.kind) };
                match ctrl_kind {
                    Some(ControlKind::Slider) => {
                        if let Ok(num) = text.trim().parse::<f64>() {
                            unsafe {
                                if let Some(ctrl) = &mut (*target).control {
                                    let clamped = num.clamp(ctrl.min, ctrl.max);
                                    ctrl.numeric_value = clamped;
                                    let s = if clamped.fract() == 0.0 {
                                        format!("{}", clamped as i64)
                                    } else {
                                        format!("{clamped}")
                                    };
                                    ctrl.value = s.clone();
                                    mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                                    if let Some(rt) = &self.runtime {
                                        let extra = JsiValue::String(s);
                                        rt.dispatch_event(target, "input", clamped, Some(&extra));
                                        rt.dispatch_event(target, "change", clamped, Some(&extra));
                                    }
                                    self.commit_current();
                                    return true;
                                }
                            }
                        }
                        false
                    }
                    Some(ControlKind::Select) => {
                        unsafe {
                            if let Some(ctrl) = &mut (*target).control {
                                ctrl.value = text.to_owned();
                                mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                                if let Some(rt) = &self.runtime {
                                    let extra = JsiValue::String(text.to_owned());
                                    rt.dispatch_event(target, "change", 0.0, Some(&extra));
                                }
                                self.commit_current();
                                return true;
                            }
                        }
                        false
                    }
                    None if unsafe { effective_role(target) } == AxRole::Slider => {
                        match text.trim().parse::<f64>() {
                            Ok(num) if num.is_finite() => self.seek_role_slider(target, num),
                            _ => false,
                        }
                    }
                    _ => self.handle_text_input(text),
                }
            }
            // A text field's selection, `"start,end"` in UTF-16 units, and typing over it.
            "setSelection" => self.a11y_set_selection(target, value.unwrap_or("")),
            "replaceSelection" => {
                if !self.focus_text_field(target) {
                    return false;
                }
                self.insert_text_at_cursor(value.unwrap_or(""))
            }
            "toggle" => {
                if self.activate_checkable_control(target, false).is_some() {
                    return true;
                }
                // A menu item, a pressed button or any role that toggles without a native
                // control toggles on a click.
                self.a11y_click(target)
            }
            "invoke" => self.a11y_click(target),
            _ => false,
        }
    }

    /// Focuses `target` when it is a text field, as a click into it would. Returns whether it is one.
    fn focus_text_field(&mut self, target: *mut Node) -> bool {
        if unsafe { !Self::is_text_control(target) } {
            return false;
        }
        if self.doc.input.focused != target {
            self.set_focus_with_events(target, false);
        }
        true
    }

    /// Selects `"start,end"` (UTF-16 units, either order) of a text field, focusing it first.
    fn a11y_set_selection(&mut self, target: *mut Node, range: &str) -> bool {
        let Some((start, end)) = parse_utf16_range(range) else {
            return false;
        };
        if !self.focus_text_field(target) {
            return false;
        }
        let text = unsafe {
            (*target)
                .control
                .as_ref()
                .map(|c| c.value.clone())
                .unwrap_or_default()
        };
        let (anchor, cursor) = (
            utf16_to_utf8_offset(&text, start),
            utf16_to_utf8_offset(&text, end),
        );
        self.text_edits
            .entry(target as usize)
            .or_insert_with(|| TextEditState::at_end(&text))
            .set_selection(&text, anchor, cursor);
        self.sync_control_selection(target);
        unsafe { mark_dirty(target, DIRTY_A11Y) };
        self.commit_current();
        true
    }

    /// Invoke a header's bar button or a tab bar's tab: the event a click on it sends.
    fn invoke_chrome_part(&mut self, part_key: u64) -> bool {
        let (headers, tab_bars) = unsafe { collect_chrome_from_doc(&self.doc) };
        match resolve_chrome_invoke(&headers, &tab_bars, part_key) {
            Some(invoke) => self.dispatch_chrome_invoke(invoke),
            None => false,
        }
    }

    /// Send a painted bar's event (`headeritem`, `tabselect`) for one of its items to the bar's
    /// node. A click on the item and assistive technology both take this one path.
    pub(super) fn dispatch_chrome_invoke(&mut self, invoke: ChromeInvoke) -> bool {
        let Some(rt) = &self.runtime else {
            return false;
        };
        let extra = JsiValue::String(invoke.item_id);
        let ok = rt.dispatch_event(
            invoke.node_ptr as *mut Node,
            invoke.event,
            0.0,
            Some(&extra),
        );
        self.commit_current();
        ok
    }

    /// Bring a slider that is only a role to `value` with the keys its user would press, each a
    /// `keydown` and `keyup` on the focused slider. Returns whether the slider's value moved.
    fn seek_role_slider(&mut self, slider: *mut Node, value: f64) -> bool {
        let read = |node: *mut Node| unsafe {
            if (*node).removed {
                return None;
            }
            let a11y = &(*node).a11y;
            Some((a11y.range_now?, a11y.range_min, a11y.range_max))
        };
        let Some((start, min, max)) = read(slider) else {
            return false;
        };
        let mut seek = SliderSeek::new(value, min, max);
        let mut now = start;
        while let Some(key) = seek.next_key(now) {
            if self.doc.input.focused != slider {
                break;
            }
            self.handle_key_down_full(key.name(), false, false, false, false, None, false);
            self.handle_key_up(key.name(), None);
            match read(slider) {
                Some((after, _, _)) => now = after,
                None => break,
            }
        }
        self.commit_current();
        now != start
    }
}

/// `"start,end"`: two UTF-16 offsets.
fn parse_utf16_range(range: &str) -> Option<(usize, usize)> {
    let (start, end) = range.split_once(',')?;
    Some((start.trim().parse().ok()?, end.trim().parse().ok()?))
}

#[cfg(test)]
mod tests {
    use bake_core::style::Frame;
    use bake_core::style_keys::HANDLER_KEY;
    use bake_core::tags::Tag;

    use crate::a11y::DesktopA11yNode;
    use crate::host::BakeDesktopHost;

    fn events(host: &BakeDesktopHost) -> Vec<String> {
        host.logs()
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev=").map(str::to_owned))
            .collect()
    }

    fn find<'a>(tree: &'a DesktopA11yNode, role: &str, name: &str) -> &'a DesktopA11yNode {
        let found = tree.find_by_role(role, Some(name));
        assert_eq!(found.len(), 1, "one {role} named {name}");
        found[0]
    }

    /// A page with a native header (a title, a back button, a star and a disabled add button)
    /// whose events are logged as `ev=<type>:<detail>`.
    fn host_with_header() -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(400.0, 800.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
            var header = __bn.create({header});
            __bn.customPayload(header, JSON.stringify({{
                title: "Contacts",
                leftItems: [{{ id: "back", title: "Back" }}],
                rightItems: [
                    {{ id: "star", systemImage: "star.fill", badge: 2 }},
                    {{ id: "add", systemImage: "plus", disabled: true }}
                ]
            }}));
            __bn.insert(root, header, null);
            var body = __bn.create({button});
            __bn.text(body, "Large title");
            __bn.insert(root, body, null);
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                console.log("ev=" + type + ":" + extra + ":" + (key === __bn.key(header)));
                return 1;
            }};
            __bn.commit();
            "#,
            header = Tag::NativeHeader as u32,
            button = Tag::Button as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_header.js")
            .expect("eval");
        host.build_scene(400.0, 800.0, 1.0);
        host
    }

    #[test]
    fn a_native_header_is_a_banner_with_its_title_and_bar_buttons() {
        let host = host_with_header();
        let tree = host.a11y_tree().expect("a tree");

        let title = find(&tree, "heading", "Contacts");
        assert_eq!(title.heading_level, 1);
        let star = find(&tree, "button", "star");
        // Its badge is its hint: the value of a button is the state it is in.
        assert_eq!((star.hint.as_str(), star.value.as_str()), ("2", ""));
        assert_eq!(star.actions, ["invoke"]);
        assert!(find(&tree, "button", "add").disabled);
        // The parts are where the bar paints them: along the top of the window, in order.
        let back = find(&tree, "button", "Back");
        assert!(back.frame.x < title.frame.x && title.frame.x < star.frame.x);
        for part in [back, title, star] {
            assert!(
                part.frame.y >= 0.0 && part.frame.y + part.frame.h <= 44.0,
                "{:?}",
                part.frame
            );
            assert!(part.frame.w > 0.0 && part.frame.h > 0.0);
        }
        let bars = tree.find_by_role("banner", None);
        assert_eq!(bars.len(), 1);
        assert_eq!(
            bars[0].frame,
            Frame {
                x: 0.0,
                y: 0.0,
                w: 400.0,
                h: 44.0
            }
        );
        assert_eq!(bars[0].children.len(), 4);
        // The page's own nodes are still there.
        find(&tree, "button", "Large title");
    }

    #[test]
    fn invoking_a_bar_button_sends_the_event_its_click_sends() {
        let mut host = host_with_header();
        let tree = host.a11y_tree().expect("a tree");
        let star = find(&tree, "button", "star").clone();

        assert!(host.a11y_perform_action(star.node_key, "invoke", None));
        assert_eq!(events(&host), ["headeritem:star:true"]);
        // A click in the middle of the same button does the same.
        assert!(host.handle_click(
            star.frame.x + star.frame.w / 2.0,
            star.frame.y + star.frame.h / 2.0
        ));
        assert_eq!(
            events(&host),
            ["headeritem:star:true", "headeritem:star:true"]
        );
        // A client that reads it as a toggle presses it the same way.
        assert!(host.a11y_perform_action(star.node_key, "toggle", None));
        assert_eq!(events(&host).len(), 3);

        // A disabled button, the title and a part that is not there take no press.
        let seen = events(&host).len();
        assert!(!host.a11y_perform_action(find(&tree, "button", "add").node_key, "invoke", None));
        assert!(!host.a11y_perform_action(
            find(&tree, "heading", "Contacts").node_key,
            "invoke",
            None
        ));
        assert!(!host.a11y_perform_action(star.node_key + (40 << 48), "invoke", None));
        assert!(!host.a11y_perform_action(star.node_key, "setValue", Some("x")));
        assert_eq!(events(&host).len(), seen);
    }

    #[test]
    fn a_header_the_shell_hosts_itself_is_not_in_the_tree() {
        let mut host = host_with_header();
        host.set_external_chrome(true, true);
        host.commit_current();
        let tree = host.a11y_tree().expect("a tree");
        assert!(tree.find_by_role("heading", Some("Contacts")).is_empty());
        assert!(tree.find_by_role("button", Some("star")).is_empty());
    }

    /// A `role="slider"` box that steps by `step` on arrow keys and jumps on Home and End, as an
    /// app's own slider does, logging each key as `ev=<key>`.
    fn host_with_role_slider(now: f64, step: f64) -> (BakeDesktopHost, u64) {
        let mut host = BakeDesktopHost::new(400.0, 800.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
            var slider = __bn.create({div});
            __bn.attr(slider, "role", "slider");
            __bn.attr(slider, "tabindex", "0");
            __bn.attr(slider, "aria-label", "Volume");
            __bn.attr(slider, "aria-valuemin", "0");
            __bn.attr(slider, "aria-valuemax", "100");
            __bn.attr(slider, "aria-valuenow", "{now}");
            __bn.handlers(slider, {keys});
            __bn.insert(root, slider, null);
            var value = {now};
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type !== "keydown" || key !== __bn.key(slider)) return 0;
                console.log("ev=" + extra.key);
                if (extra.key === "ArrowRight") value += {step};
                else if (extra.key === "ArrowLeft") value -= {step};
                else if (extra.key === "Home") value = 0;
                else if (extra.key === "End") value = 100;
                value = Math.min(100, Math.max(0, value));
                __bn.attr(slider, "aria-valuenow", String(value));
                __bn.commit();
                return 1;
            }};
            __bn.commit();
            "#,
            div = Tag::Div as u32,
            keys = HANDLER_KEY,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_slider.js")
            .expect("eval");
        host.build_scene(400.0, 800.0, 1.0);
        let key = find(&host.a11y_tree().expect("a tree"), "slider", "Volume").node_key;
        (host, key)
    }

    fn slider_now(host: &BakeDesktopHost) -> Option<f64> {
        find(&host.a11y_tree().expect("a tree"), "slider", "Volume").range_now
    }

    #[test]
    fn setting_the_value_of_a_role_slider_presses_the_keys_its_user_would() {
        let (mut host, slider) = host_with_role_slider(50.0, 1.0);
        assert_eq!(slider_now(&host), Some(50.0));

        assert!(host.a11y_perform_action(slider, "setValue", Some("53")));
        assert_eq!(slider_now(&host), Some(53.0));
        assert_eq!(events(&host), ["ArrowRight", "ArrowRight", "ArrowRight"]);
        assert!(
            find(&host.a11y_tree().unwrap(), "slider", "Volume").focused,
            "the slider takes focus"
        );

        assert!(host.a11y_perform_action(slider, "setValue", Some("100")));
        assert_eq!(slider_now(&host), Some(100.0));
        assert_eq!(events(&host).last().map(String::as_str), Some("End"));

        assert!(host.a11y_perform_action(slider, "setValue", Some("98")));
        assert_eq!(slider_now(&host), Some(98.0));

        // The value it already has, and text that is no number, press nothing.
        let seen = events(&host).len();
        assert!(!host.a11y_perform_action(slider, "setValue", Some("98")));
        assert!(!host.a11y_perform_action(slider, "setValue", Some("loud")));
        assert_eq!(events(&host).len(), seen);
    }

    #[test]
    fn a_role_slider_ends_on_the_step_nearest_the_value_asked_for() {
        let (mut host, slider) = host_with_role_slider(0.0, 10.0);
        assert!(host.a11y_perform_action(slider, "setValue", Some("34")));
        assert_eq!(slider_now(&host), Some(30.0));
    }

    /// A page with one text field labelled "City" holding `value`.
    fn host_with_field(value: &str) -> (BakeDesktopHost, u64) {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
            var field = __bn.create({input});
            __bn.attr(field, "type", "text");
            __bn.attr(field, "aria-label", "City");
            __bn.attr(field, "value", {value:?});
            __bn.insert(root, field, null);
            __bn.commit();
            "#,
            input = Tag::Input as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "a11y_field.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        let key = find(&host.a11y_tree().unwrap(), "textbox", "City").node_key;
        (host, key)
    }

    fn field(host: &BakeDesktopHost) -> DesktopA11yNode {
        find(&host.a11y_tree().unwrap(), "textbox", "City").clone()
    }

    #[test]
    fn a_text_field_reports_its_selection_and_types_over_the_one_set_through_accessibility() {
        let (mut host, key) = host_with_field("Seoul é");
        assert!(
            field(&host).text_selection.is_some(),
            "a text field has a selection"
        );

        // Offsets are UTF-16 units: "é" is one, as AppKit counts it.
        assert!(host.a11y_perform_action(key, "setSelection", Some("6,7")));
        let now = field(&host);
        assert!(now.focused, "selecting text focuses the field");
        assert_eq!(now.text_selection, Some((6, 7)));

        assert!(host.a11y_perform_action(key, "replaceSelection", Some("ok")));
        let now = field(&host);
        assert_eq!(now.value, "Seoul ok");
        assert_eq!(
            now.text_selection,
            Some((8, 8)),
            "the caret follows what was typed"
        );

        // A backwards range is the same selection; one past the end stops at the end.
        assert!(host.a11y_perform_action(key, "setSelection", Some("5,0")));
        assert_eq!(field(&host).text_selection, Some((0, 5)));
        assert!(host.a11y_perform_action(key, "setSelection", Some("3,99")));
        assert_eq!(field(&host).text_selection, Some((3, 8)));

        assert!(!host.a11y_perform_action(key, "setSelection", Some("three")));
    }

    #[test]
    fn only_a_text_field_has_a_selection() {
        let (mut host, slider) = host_with_role_slider(50.0, 1.0);
        let tree = host.a11y_tree().unwrap();
        assert_eq!(find(&tree, "slider", "Volume").text_selection, None);
        assert!(!host.a11y_perform_action(slider, "setSelection", Some("0,0")));
        assert!(!host.a11y_perform_action(slider, "replaceSelection", Some("x")));
    }

    /// A page with an unchecked checkbox and an unchecked radio logging every dispatched event as
    /// `ev=<type>:<payload>:<checked_extra>`. Sets `globalThis.__preventPress = true` to test
    /// `preventDefault()` on click.
    fn host_with_checkables() -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } .c { display: block; width: 40px; height: 40px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var cb = __bn.create({input});
            __bn.className(cb, "c");
            __bn.attr(cb, "type", "checkbox");
            __bn.attr(cb, "aria-label", "Accept");
            __bn.handlers(cb, {press});
            __bn.insert(root, cb, null);

            var radio = __bn.create({input});
            __bn.className(radio, "c");
            __bn.attr(radio, "type", "radio");
            __bn.attr(radio, "aria-label", "Pro");
            __bn.handlers(radio, {press});
            __bn.insert(root, radio, null);

            var disabledCb = __bn.create({input});
            __bn.className(disabledCb, "c");
            __bn.attr(disabledCb, "type", "checkbox");
            __bn.attr(disabledCb, "disabled", "true");
            __bn.attr(disabledCb, "aria-label", "Locked");
            __bn.handlers(disabledCb, {press});
            __bn.insert(root, disabledCb, null);

            var preventCb = __bn.create({input});
            __bn.className(preventCb, "c");
            __bn.attr(preventCb, "type", "checkbox");
            __bn.attr(preventCb, "checked", "true");
            __bn.attr(preventCb, "aria-label", "Prevented");
            __bn.handlers(preventCb, {press});
            __bn.insert(root, preventCb, null);

            var syncPreventCb = __bn.create({input});
            __bn.className(syncPreventCb, "c");
            __bn.attr(syncPreventCb, "type", "checkbox");
            __bn.attr(syncPreventCb, "aria-label", "SyncPrevent");
            __bn.handlers(syncPreventCb, {press});
            __bn.insert(root, syncPreventCb, null);

            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "focus" || type === "blur" || type === "keydown" || type === "keyup") return 0;
                var name = key === __bn.key(cb) ? "cb"
                    : key === __bn.key(radio) ? "radio"
                    : key === __bn.key(preventCb) ? "prevent"
                    : key === __bn.key(syncPreventCb) ? "syncPrevent"
                    : "locked";
                var chk = extra && typeof extra === "object" && "checked" in extra ? String(extra.checked) : String(extra);
                console.log("ev=" + name + ":" + type + ":" + payload + ":" + chk);
                if (type === "press" && name === "prevent") return 3;
                if (type === "press" && name === "syncPrevent") {{
                    __bn.attr(syncPreventCb, "checked", "true");
                    return 3;
                }}
                return 1;
            }};
            __bn.commit();
            "#,
            input = Tag::Input as u32,
            press = bake_core::style_keys::HANDLER_PRESS,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "checkable_click.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        host
    }

    #[test]
    fn checkbox_and_radio_fire_press_before_input_and_change_on_click_keyboard_and_a11y_toggle() {
        let mut host = host_with_checkables();
        let tree = host.a11y_tree().unwrap();
        let cb = find(&tree, "checkbox", "Accept").clone();
        let radio = find(&tree, "radio", "Pro").clone();
        let locked = find(&tree, "checkbox", "Locked").clone();
        let prevented = find(&tree, "checkbox", "Prevented").clone();
        let sync_prevented = find(&tree, "checkbox", "SyncPrevent").clone();

        // 1. Mouse click on checkbox: press -> input -> change in HTML order.
        host.handle_click(cb.frame.x + cb.frame.w / 2.0, cb.frame.y + cb.frame.h / 2.0);
        assert_eq!(
            events(&host),
            ["cb:press:1:true", "cb:input:1:true", "cb:change:1:true"]
        );

        // 2. Keyboard Space on focused checkbox: press -> input -> change (unchecking).
        let before = events(&host).len();
        host.handle_key_down(" ", false);
        assert_eq!(
            &events(&host)[before..],
            ["cb:press:0:false", "cb:input:0:false", "cb:change:0:false"]
        );

        // 3. A11y toggle on checkbox: press -> input -> change (checking).
        let before = events(&host).len();
        assert!(host.a11y_perform_action(cb.node_key, "toggle", None));
        assert_eq!(
            &events(&host)[before..],
            ["cb:press:1:true", "cb:input:1:true", "cb:change:1:true"]
        );

        // 4. Mouse click on unchecked radio -> press, input, change; second click -> press only.
        let before = events(&host).len();
        host.handle_click(radio.frame.x + radio.frame.w / 2.0, radio.frame.y + radio.frame.h / 2.0);
        assert_eq!(
            &events(&host)[before..],
            ["radio:press:1:true", "radio:input:1:true", "radio:change:1:true"]
        );
        let before = events(&host).len();
        host.handle_click(radio.frame.x + radio.frame.w / 2.0, radio.frame.y + radio.frame.h / 2.0);
        assert_eq!(&events(&host)[before..], ["radio:press:1:true"]);

        // 5. Disabled checkbox emits nothing on click.
        let before = events(&host).len();
        host.handle_click(locked.frame.x + locked.frame.w / 2.0, locked.frame.y + locked.frame.h / 2.0);
        assert_eq!(&events(&host)[before..], Vec::<String>::new());

        // 6. preventDefault() in press reverts checked state and suppresses input & change.
        let before = events(&host).len();
        host.handle_click(
            prevented.frame.x + prevented.frame.w / 2.0,
            prevented.frame.y + prevented.frame.h / 2.0,
        );
        assert_eq!(&events(&host)[before..], ["prevent:press:0:false"]);
        assert_eq!(
            find(&host.a11y_tree().unwrap(), "checkbox", "Prevented").checked,
            Some(true),
            "preventDefault must revert checkbox back to checked"
        );

        // 7. preventDefault() + synchronous checked attr update keeps the JS-written checked state.
        let before = events(&host).len();
        host.handle_click(
            sync_prevented.frame.x + sync_prevented.frame.w / 2.0,
            sync_prevented.frame.y + sync_prevented.frame.h / 2.0,
        );
        assert_eq!(&events(&host)[before..], ["syncPrevent:press:1:true"]);
        assert_eq!(
            find(&host.a11y_tree().unwrap(), "checkbox", "SyncPrevent").checked,
            Some(true),
            "synchronous checked update during preventDefault must not be reverted"
        );
    }
}
