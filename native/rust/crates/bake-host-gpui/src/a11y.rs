//! Desktop accessibility (a11y) semantic tree, live-region announcement tracker,
//! query helpers, and programmatic action dispatch for `bake-host-gpui`.

use std::collections::HashMap;

use bake_core::a11y::{AxNodeSnapshot, AxRole, TriState};
use bake_core::doc::Doc;
use bake_core::style::Frame;
use serde_json::{json, Value};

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

#[derive(Debug, Clone, PartialEq)]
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
    pub selected: bool,
    pub modal: bool,
    pub busy: bool,
    pub invalid: bool,
    pub required: bool,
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
                AxRole::Button
                | AxRole::Link
                | AxRole::Tab
                | AxRole::MenuItem
                | AxRole::Option => {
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
            selected: snap.selected,
            modal: snap.modal,
            busy: snap.busy,
            invalid: snap.invalid,
            required: snap.required,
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
            let candidate = if !n.label.trim().is_empty() {
                n.label.trim()
            } else if !n.value.trim().is_empty() {
                n.value.trim()
            } else {
                ""
            };
            if !candidate.is_empty() {
                if !out.is_empty() {
                    out.push(' ');
                }
                out.push_str(candidate);
                if n.children.is_empty() {
                    return;
                }
            }
            for c in &n.children {
                walk(c, out);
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
        if let Some(c) = self.checked {
            obj.insert("checked".into(), if self.checked_mixed { json!("mixed") } else { json!(c) });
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
            states.insert("checked".into(), if self.checked_mixed { json!("mixed") } else { json!(c) });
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

/// Build the desktop accessibility tree from `bake-core::Doc`, enriching empty input labels with
/// placeholder fallback to match Web / UIA / VoiceOver accessible name computation.
///
/// Each frame is where the window shows the node (its `getBoundingClientRect`). A desktop host
/// scrolls the page itself, so the page's scroll offset and sticky and fixed positions are in the
/// frames here; the snapshot leaves them to a host that puts the page in a native scroll view.
pub unsafe fn build_desktop_a11y_tree(doc: &Doc) -> Option<DesktopA11yNode> {
    let snap = unsafe { doc.a11y_snapshot()? };
    let mut tree = DesktopA11yNode::from_snapshot(&snap);
    fn place_frames(node: &mut DesktopA11yNode) {
        let ptr = node.node_key as usize as *const bake_core::node::Node;
        if !ptr.is_null() {
            node.frame = unsafe { bake_core::events::bounding_client_rect(ptr) };
        }
        for c in &mut node.children {
            place_frames(c);
        }
    }
    place_frames(&mut tree);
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
    Some(tree)
}

/// Tracks `aria-live` regions across commits and records announcements whenever their text changes.
#[derive(Debug, Default)]
pub struct A11yLiveTracker {
    last_text: HashMap<u64, String>,
    pub announcements: Vec<A11yAnnouncement>,
}

impl A11yLiveTracker {
    pub fn observe(&mut self, tree: &DesktopA11yNode) {
        let mut live_keys = HashMap::new();
        fn walk(n: &DesktopA11yNode, seen: &mut HashMap<u64, (&'static str, String, String)>) {
            if let Some(politeness) = n.live_region {
                let text = n.aggregate_text();
                seen.insert(n.node_key, (politeness, text, n.test_id.clone()));
            }
            for c in &n.children {
                walk(c, seen);
            }
        }
        walk(tree, &mut live_keys);

        self.last_text.retain(|k, _| live_keys.contains_key(k));
        for (key, (politeness, text, test_id)) in live_keys {
            let changed = match self.last_text.get(&key) {
                Some(prev) => prev != &text,
                None => !text.is_empty(),
            };
            if changed && !text.is_empty() {
                self.announcements.push(A11yAnnouncement {
                    politeness,
                    text: text.clone(),
                    test_id,
                    node_key: key,
                });
                if self.announcements.len() > 128 {
                    self.announcements.remove(0);
                }
            }
            self.last_text.insert(key, text);
        }
    }
}

#[cfg(test)]
mod tests {
    use bake_core::tags::Tag;

    #[test]
    fn frames_are_where_the_window_shows_a_node_after_the_page_scrolls() {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            let root = host.doc.root;
            host.doc.set_stylesheet("page.css", "#gap { height: 300px } #tall { height: 2000px }");
            for id in ["gap", "tall"] {
                let filler = host.doc.create_node(Tag::Div);
                host.doc.set_attr(filler, "id", Some(id));
                host.doc.insert_node(root, filler, std::ptr::null_mut());
            }
            let button = host.doc.create_node(Tag::Button);
            host.doc.set_attr(button, "aria-label", Some("Save"));
            host.doc.set_attr(button, "data-testid", Some("save"));
            host.doc.insert_node(root, button, (&(*root).children)[1]);
        }
        host.commit_current();
        let top = |host: &crate::host::BakeDesktopHost| {
            let tree = host.a11y_tree().expect("live a11y tree");
            tree.find_by_test_id("save").expect("the button").frame.y
        };
        let unscrolled = top(&host);
        assert!(unscrolled >= 300.0, "the button is below the 300px gap: {unscrolled}");

        unsafe { host.doc.set_scroll_offset(host.doc.root, 0.0, 120.0) };
        assert_eq!(top(&host), unscrolled - 120.0);
    }
}
