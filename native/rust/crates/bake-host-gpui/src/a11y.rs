//! Desktop accessibility (a11y) semantic tree, live-region announcement tracker,
//! query helpers, and programmatic action dispatch for `bake-host-gpui`.

mod live;
pub use live::A11yLiveTracker;

use bake_core::a11y::{AxNodeSnapshot, AxRole, TriState};
use crate::host::DesktopDoc as Doc;
use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_SCROLL};
use serde_json::{Value, json};

mod chrome;
mod controls;
pub(crate) mod layers;
#[cfg(test)]
mod layers_tests;
pub(crate) mod sheet;

pub use chrome::{ChromeInvoke, is_chrome_part_key, node_key_of, resolve_chrome_invoke};
pub use controls::{SECURE_MASK, masked_value, range_input_step};

pub fn ax_role_name(role: AxRole) -> &'static str {
    role.aria_name()
}

pub fn live_region_name(level: u8) -> Option<&'static str> {
    match level {
        1 => Some("polite"),
        2 => Some("assertive"),
        _ => None,
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct DesktopA11yNode {
    pub node_key: u64,
    pub role: &'static str,
    pub label: String,
    pub value: String,
    pub value_text: String,
    pub hint: String,
    pub test_id: String,
    pub frame: Frame,
    pub disabled: bool,
    pub focused: bool,
    /// Keyboard focus can move to the node (the core's focusability, `tabindex` included).
    pub focusable: bool,
    pub selected: bool,
    pub modal: bool,
    pub busy: bool,
    pub invalid: bool,
    pub required: bool,
    /// A password field: `value` is [`masked_value`] of its text, never the text.
    pub secure: bool,
    pub has_popup: Option<String>,
    pub checked: Option<bool>,
    pub checked_mixed: bool,
    pub pressed: Option<TriState>,
    pub expanded: Option<bool>,
    pub heading_level: u8,
    pub live_region: Option<&'static str>,
    pub range_min: Option<f64>,
    pub range_max: Option<f64>,
    pub range_now: Option<f64>,
    /// The step of a range control whose step is known (an `<input type="range">`).
    pub range_step: Option<f64>,
    /// Whether scrolling the node sideways shows more of it. The root is the page.
    pub scrolls_x: bool,
    /// Whether scrolling the node up or down shows more of it. The root is the page.
    pub scrolls_y: bool,
    /// The window shows none of the node: it is scrolled out of view, or has no size (UI
    /// Automation's `IsOffscreen`, as Chromium reports it).
    pub offscreen: bool,
    /// A text field's selection, `(start, end)` in UTF-16 units of `value` with `start <= end`:
    /// the caret when they are equal. `None` for anything that is not a text field.
    pub text_selection: Option<(u32, u32)>,
    pub actions: Vec<&'static str>,
    pub children: Vec<DesktopA11yNode>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct A11yAnnouncement {
    pub politeness: &'static str,
    pub text: String,
    pub test_id: String,
    pub node_key: u64,
}

impl DesktopA11yNode {
    fn from_snapshot(snap: &AxNodeSnapshot) -> Self {
        let role = ax_role_name(snap.role);
        let mut actions = Vec::new();
        if !snap.disabled {
            match snap.role {
                AxRole::Button | AxRole::Link | AxRole::Tab | AxRole::MenuItem | AxRole::Option => {
                    actions.push("invoke");
                    actions.push("focus");
                }
                AxRole::CheckBox
                | AxRole::Switch
                | AxRole::Radio
                | AxRole::MenuItemCheckBox
                | AxRole::MenuItemRadio => {
                    actions.push("toggle");
                    actions.push("invoke");
                    actions.push("focus");
                }
                AxRole::TextField | AxRole::SearchBox => {
                    actions.push("setValue");
                    actions.push("focus");
                }
                AxRole::Slider
                | AxRole::SpinButton
                | AxRole::ComboBox
                | AxRole::ListBox
                | AxRole::Date
                | AxRole::Time
                | AxRole::DateTime
                | AxRole::Color => {
                    actions.push("setValue");
                    actions.push("focus");
                }
                _ => {}
            }
        }
        Self {
            node_key: snap.node_key,
            role,
            label: snap.label.clone(),
            value: snap.value.clone(),
            value_text: snap.value_text.clone(),
            hint: snap.hint.clone(),
            test_id: snap.test_id.clone(),
            frame: snap.frame,
            disabled: snap.disabled,
            focused: snap.focused,
            focusable: snap.focusable,
            selected: snap.selected,
            modal: snap.modal,
            busy: snap.busy,
            invalid: snap.invalid,
            required: snap.required,
            secure: false,
            has_popup: snap.has_popup.clone(),
            checked: snap.checked,
            checked_mixed: snap.checked_mixed,
            pressed: snap.pressed,
            expanded: snap.expanded,
            heading_level: snap.heading_level,
            live_region: live_region_name(snap.live_region),
            range_min: snap.range_min,
            range_max: snap.range_max,
            range_now: snap.range_now,
            range_step: None,
            scrolls_x: false,
            scrolls_y: false,
            offscreen: false,
            text_selection: None,
            actions,
            children: snap.children.iter().map(Self::from_snapshot).collect(),
        }
    }

    /// Recursively find the first node matching `data-testid` / `id`.
    pub fn find_by_test_id(&self, id: &str) -> Option<&DesktopA11yNode> {
        if self.test_id == id {
            return Some(self);
        }
        for c in &self.children {
            if let Some(hit) = c.find_by_test_id(id) {
                return Some(hit);
            }
        }
        None
    }

    /// Recursively find all nodes matching `role` and optional exact/substring `name`.
    pub fn find_by_role<'a>(&'a self, role: &str, name: Option<&str>) -> Vec<&'a DesktopA11yNode> {
        let mut out = Vec::new();
        fn walk<'a>(
            node: &'a DesktopA11yNode,
            role: &str,
            name: Option<&str>,
            out: &mut Vec<&'a DesktopA11yNode>,
        ) {
            if node.role == role {
                let name_ok = match name {
                    None => true,
                    Some(n) => node.label == n || node.label.contains(n),
                };
                if name_ok {
                    out.push(node);
                }
            }
            for c in &node.children {
                walk(c, role, name, out);
            }
        }
        walk(self, role, name, &mut out);
        out
    }

    /// Aggregate visible text under this node (for live region announcements).
    pub fn aggregate_text(&self) -> String {
        let mut buf = String::new();
        fn walk(n: &DesktopA11yNode, out: &mut String) {
            let label = n.label.trim();
            let value = n.value.trim();
            let candidate = if !label.is_empty() { label } else { value };
            let mut child_buf = String::new();
            for c in &n.children {
                walk(c, &mut child_buf);
            }
            let own = if !candidate.is_empty() && candidate != child_buf { candidate } else { "" };
            for part in [own, child_buf.as_str()] {
                if !part.is_empty() {
                    if !out.is_empty() {
                        out.push(' ');
                    }
                    out.push_str(part);
                }
            }
        }
        walk(self, &mut buf);
        buf
    }

    pub fn to_json_value(&self) -> Value {
        let mut obj = serde_json::Map::new();
        obj.insert("nodeKey".into(), json!(self.node_key));
        obj.insert("role".into(), json!(self.role));
        if !self.label.is_empty() {
            obj.insert("name".into(), json!(self.label));
        }
        if !self.value.is_empty() {
            obj.insert("value".into(), json!(self.value));
        }
        if !self.hint.is_empty() {
            obj.insert("hint".into(), json!(self.hint));
        }
        if !self.test_id.is_empty() {
            obj.insert("testId".into(), json!(self.test_id));
        }
        obj.insert(
            "rect".into(),
            json!([self.frame.x, self.frame.y, self.frame.w, self.frame.h]),
        );
        if self.disabled {
            obj.insert("disabled".into(), json!(true));
        }
        if self.focused {
            obj.insert("focused".into(), json!(true));
        }
        if self.selected {
            obj.insert("selected".into(), json!(true));
        }
        if self.modal {
            obj.insert("modal".into(), json!(true));
        }
        if self.secure {
            obj.insert("secure".into(), json!(true));
        }
        if let Some(c) = self.checked {
            obj.insert(
                "checked".into(),
                if self.checked_mixed {
                    json!("mixed")
                } else {
                    json!(c)
                },
            );
        }
        if let Some(p) = self.pressed {
            let v = match p {
                TriState::True => json!(true),
                TriState::False => json!(false),
                TriState::Mixed => json!("mixed"),
            };
            obj.insert("pressed".into(), v);
        }
        if let Some(e) = self.expanded {
            obj.insert("expanded".into(), json!(e));
        }
        if self.busy {
            obj.insert("busy".into(), json!(true));
        }
        if self.invalid {
            obj.insert("invalid".into(), json!(true));
        }
        if self.required {
            obj.insert("required".into(), json!(true));
        }
        if let Some(hp) = &self.has_popup {
            obj.insert("hasPopup".into(), json!(hp));
        }
        if self.heading_level > 0 {
            obj.insert("level".into(), json!(self.heading_level));
        }
        if let Some(live) = self.live_region {
            obj.insert("live".into(), json!(live));
        }
        let mut states = serde_json::Map::new();
        if self.disabled {
            states.insert("disabled".into(), json!(true));
        }
        if self.selected {
            states.insert("selected".into(), json!(true));
        }
        if let Some(c) = self.checked {
            states.insert(
                "checked".into(),
                if self.checked_mixed {
                    json!("mixed")
                } else {
                    json!(c)
                },
            );
        }
        if let Some(p) = self.pressed {
            let v = match p {
                TriState::True => json!(true),
                TriState::False => json!(false),
                TriState::Mixed => json!("mixed"),
            };
            states.insert("pressed".into(), v);
        }
        if let Some(e) = self.expanded {
            states.insert("expanded".into(), json!(e));
        }
        if self.busy {
            states.insert("busy".into(), json!(true));
        }
        if self.invalid {
            states.insert("invalid".into(), json!(true));
        }
        if self.required {
            states.insert("required".into(), json!(true));
        }
        if let Some(hp) = &self.has_popup {
            states.insert("hasPopup".into(), json!(hp));
        }
        if !states.is_empty() {
            obj.insert("states".into(), Value::Object(states));
        }
        if self.range_min.is_some()
            || self.range_max.is_some()
            || self.range_now.is_some()
            || !self.value_text.is_empty()
        {
            let mut range = serde_json::Map::new();
            if let Some(min) = self.range_min {
                range.insert("min".into(), json!(min));
            }
            if let Some(max) = self.range_max {
                range.insert("max".into(), json!(max));
            }
            if let Some(now) = self.range_now {
                range.insert("now".into(), json!(now));
            }
            if let Some(step) = self.range_step {
                range.insert("step".into(), json!(step));
            }
            if !self.value_text.is_empty() {
                range.insert("text".into(), json!(self.value_text));
            }
            obj.insert("range".into(), Value::Object(range));
        }
        if !self.actions.is_empty() {
            obj.insert("actions".into(), json!(self.actions));
        }
        if !self.children.is_empty() {
            obj.insert(
                "children".into(),
                Value::Array(self.children.iter().map(Self::to_json_value).collect()),
            );
        }
        Value::Object(obj)
    }
}

/// The axes along which scrolling `node` shows more of it: the page when it is taller than the
/// window, a scroll view whose content overflows it, a virtualized list along its one axis.
unsafe fn scroll_axes(doc: &Doc, node: *const Node) -> (bool, bool) {
    if std::ptr::eq(node, doc.root) {
        let hidden_below = unsafe { doc.content_height() } - doc.viewport_h;
        return (
            false,
            hidden_below > 0.5 && !unsafe { doc.root_scroll_locked() },
        );
    }
    match unsafe { (*node).effective_view_kind() } {
        VIEW_KIND_SCROLL | VIEW_KIND_LIST => {
            let (_, (max_x, max_y)) = unsafe { doc.node_scroll_metrics(node) };
            (max_x > 0.5, max_y > 0.5)
        }
        _ => (false, false),
    }
}

/// Build the desktop accessibility tree from `bake-core::Doc`, enriching empty input labels with
/// placeholder fallback to match Web / UIA / VoiceOver accessible name computation.
///
/// Each frame is where the window shows the node (its `getBoundingClientRect`). A desktop host
/// scrolls the page itself, so the page's scroll offset and sticky and fixed positions are in the
/// frames here; the snapshot leaves them to a host that puts the page in a native scroll view.
/// For the same reason the tree says which nodes scroll: the host is what scrolls them.
///
/// A native control adds what its own state says (a password field's masked value, a range
/// input's step), and a painted `<Header>` or `<TabBar>` gets its title, buttons and tabs. A
/// presented sheet and what is in it are where the host shows the sheet.
pub unsafe fn build_desktop_a11y_tree(doc: &Doc) -> Option<DesktopA11yNode> {
    let snap = unsafe { doc.a11y_snapshot()? };
    let mut tree = DesktopA11yNode::from_snapshot(&snap);
    fn place_frames(doc: &Doc, node: &mut DesktopA11yNode) {
        let ptr = node.node_key as usize as *const Node;
        if !ptr.is_null() {
            node.frame = if std::ptr::eq(ptr, doc.root) {
                // The page is laid out without a box of its own: it is what the window shows.
                Frame {
                    x: 0.0,
                    y: 0.0,
                    w: doc.viewport_w,
                    h: doc.viewport_h,
                }
            } else {
                unsafe { bake_core::events::bounding_client_rect(ptr) }
            };
            (node.scrolls_x, node.scrolls_y) = unsafe { scroll_axes(doc, ptr) };
        }
        for c in &mut node.children {
            place_frames(doc, c);
        }
    }
    place_frames(doc, &mut tree);
    // The host shows a sheet centred in the window, not where the page lays the dialog out.
    if let Some(shown) = unsafe { crate::scene::find_open_sheet_node(doc) } {
        let viewport = Frame {
            x: 0.0,
            y: 0.0,
            w: doc.viewport_w,
            h: doc.viewport_h,
        };
        let bounds = unsafe { crate::scene::compute_sheet_bounds(shown, viewport) };
        sheet::place_subtree_at(&mut tree, node_key_of(shown as usize), bounds);
    }
    // Attach placeholder fallback for TextField nodes lacking explicit aria-label / <label>
    fn fill_placeholders(doc: &Doc, node: &mut DesktopA11yNode) {
        if (node.role == "textbox" || node.role == "searchbox") && node.label.is_empty() {
            let ptr = node.node_key as usize as *const bake_core::node::Node;
            if !ptr.is_null() {
                unsafe {
                    if let Some(ctrl) = &(*ptr).control {
                        if !ctrl.placeholder.is_empty() {
                            node.label = ctrl.placeholder.clone();
                        }
                    }
                }
            }
        }
        for c in &mut node.children {
            fill_placeholders(doc, c);
        }
    }
    fill_placeholders(doc, &mut tree);
    fn apply_control_state(node: &mut DesktopA11yNode) {
        let ptr = node.node_key as usize as *const bake_core::node::Node;
        if !ptr.is_null() {
            let n = unsafe { &*ptr };
            // An accessibility invoke dispatches pointerdown/up and press even when the
            // target's own role is generic. Keep that fact while the node is live.
            if node.actions.is_empty()
                && !node.disabled
                && n.handlers & (HANDLER_POINTER | HANDLER_PRESS) != 0
            {
                node.actions.push("invoke");
            }
            if node.role == "slider" {
                node.range_step = range_input_step(n.get_attr("step"));
            }
            if let Some(ctrl) = &n.control {
                if ctrl.secure {
                    node.secure = true;
                    node.value = masked_value(&node.value);
                }
                if matches!(
                    ctrl.kind,
                    bake_core::controls::ControlKind::TextInput
                        | bake_core::controls::ControlKind::TextArea
                ) {
                    node.text_selection = Some(text_selection(
                        &node.value,
                        ctrl.selection_start,
                        ctrl.selection_end,
                    ));
                }
            }
        }
        for c in &mut node.children {
            apply_control_state(c);
        }
    }
    apply_control_state(&mut tree);
    // Last: the parts of a native header and tab bar are not nodes, so nothing above reads them.
    // A bar the shell hosts itself (`Doc::set_external_chrome`) is not painted here, and its
    // parts are the shell's to expose.
    let (mut headers, mut tab_bars) = unsafe { crate::scene::collect_chrome_from_doc(doc) };
    if doc.external_header {
        headers.clear();
    }
    if doc.external_tabbar {
        tab_bars.clear();
    }
    chrome::attach_chrome(&mut tree, &headers, &tab_bars);
    let window = Frame {
        x: 0.0,
        y: 0.0,
        w: doc.viewport_w,
        h: doc.viewport_h,
    };
    mark_offscreen(&mut tree, window);
    Some(tree)
}

/// Whether the window, at `window`, shows none of a node shown at `frame`.
pub fn is_offscreen(frame: Frame, window: Frame) -> bool {
    let left = frame.x.max(window.x);
    let top = frame.y.max(window.y);
    let right = (frame.x + frame.w).min(window.x + window.w);
    let bottom = (frame.y + frame.h).min(window.y + window.h);
    right <= left || bottom <= top
}

fn mark_offscreen(node: &mut DesktopA11yNode, window: Frame) {
    node.offscreen = is_offscreen(node.frame, window);
    for c in &mut node.children {
        mark_offscreen(c, window);
    }
}

/// A text field's selection as the tree reports it: in order, and inside `text` (UTF-16 units).
pub fn text_selection(text: &str, start: u32, end: u32) -> (u32, u32) {
    let len = text.encode_utf16().count() as u32;
    let (a, b) = (start.min(len), end.min(len));
    (a.min(b), a.max(b))
}

#[cfg(test)]
mod tests;
