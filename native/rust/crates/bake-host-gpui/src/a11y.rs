//! Desktop accessibility (a11y) semantic tree, live-region announcement tracker,
//! query helpers, and programmatic action dispatch for `bake-host-gpui`.

use std::collections::HashMap;

use bake_core::a11y::{AxNodeSnapshot, AxRole, TriState};
use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_SCROLL};
use serde_json::{Value, json};

mod chrome;
mod controls;
pub mod select_menu;
pub(crate) mod sheet;

pub use chrome::{ChromeInvoke, is_chrome_part_key, node_key_of, resolve_chrome_invoke};
pub use controls::{SECURE_MASK, masked_value, range_input_step, select_option_labels, select_shown_label};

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
    /// The labels of a native `<select>`'s options, in order; empty for anything else.
    pub options: Vec<String>,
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
            options: Vec::new(),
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
        VIEW_KIND_SCROLL => {
            let (_, (max_x, max_y)) = unsafe { doc.node_scroll_metrics(node) };
            (max_x > 0.5, max_y > 0.5)
        }
        VIEW_KIND_LIST => {
            let sideways = unsafe { (*node).computed.list_horizontal };
            (sideways, !sideways)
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
            if let Some(ctrl) = &n.control {
                if ctrl.secure {
                    node.secure = true;
                    node.value = masked_value(&node.value);
                }
                if ctrl.kind == bake_core::controls::ControlKind::Slider {
                    node.range_step = range_input_step(n.get_attr("step"));
                }
                if ctrl.kind == bake_core::controls::ControlKind::Select {
                    node.options = select_option_labels(n);
                }
                if ctrl.kind == bake_core::controls::ControlKind::Select && n.a11y.value.is_none() {
                    if let Some(label) = select_shown_label(n, &ctrl.value) {
                        node.value = label;
                    }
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
    use bake_core::style::Frame;
    use bake_core::tags::Tag;

    #[test]
    fn frames_are_where_the_window_shows_a_node_after_the_page_scrolls() {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            let root = host.doc.root;
            host.doc.set_stylesheet(
                "page.css",
                "#gap { height: 300px } #tall { height: 2000px }",
            );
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
        assert!(
            unscrolled >= 300.0,
            "the button is below the 300px gap: {unscrolled}"
        );

        unsafe { host.doc.set_scroll_offset(host.doc.root, 0.0, 120.0) };
        assert_eq!(top(&host), unscrolled - 120.0);
    }

    #[test]
    fn a_node_the_window_does_not_show_is_offscreen_until_the_page_scrolls_to_it() {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            let root = host.doc.root;
            host.doc
                .set_stylesheet("page.css", "#gap { height: 1500px } #tall { height: 2000px }");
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
        let save = |host: &crate::host::BakeDesktopHost| {
            let tree = host.a11y_tree().expect("live a11y tree");
            assert!(!tree.offscreen, "the page is what the window shows");
            tree.find_by_test_id("save").expect("the button").clone()
        };
        assert!(save(&host).offscreen, "below the fold: {:?}", save(&host).frame);

        unsafe { host.doc.set_scroll_offset(host.doc.root, 0.0, 1200.0) };
        assert!(!save(&host).offscreen, "scrolled into the window: {:?}", save(&host).frame);

        unsafe { host.doc.set_scroll_offset(host.doc.root, 0.0, 2600.0) };
        assert!(save(&host).offscreen, "scrolled past: {:?}", save(&host).frame);
    }

    #[test]
    fn offscreen_is_no_part_of_a_box_inside_the_window() {
        let window = Frame { x: 0.0, y: 0.0, w: 400.0, h: 800.0 };
        let f = |x, y, w, h| Frame { x, y, w, h };
        assert!(!super::is_offscreen(f(10.0, 10.0, 50.0, 20.0), window));
        assert!(!super::is_offscreen(f(10.0, 790.0, 50.0, 20.0), window), "partly shown");
        assert!(!super::is_offscreen(f(-40.0, 10.0, 50.0, 20.0), window), "partly shown");
        assert!(super::is_offscreen(f(10.0, 800.0, 50.0, 20.0), window), "just below");
        assert!(super::is_offscreen(f(10.0, -20.0, 50.0, 20.0), window), "just above");
        assert!(super::is_offscreen(f(500.0, 10.0, 50.0, 20.0), window), "to the right");
        assert!(super::is_offscreen(f(10.0, 10.0, 0.0, 20.0), window), "no size");
    }

    /// A page of `page_css`, with one `#box` that holds one `#inner`.
    fn boxed_page(page_css: &str) -> crate::host::BakeDesktopHost {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            let root = host.doc.root;
            host.doc.set_stylesheet("page.css", page_css);
            let outer = host.doc.create_node(Tag::Div);
            host.doc.set_attr(outer, "id", Some("box"));
            host.doc.insert_node(root, outer, std::ptr::null_mut());
            let inner = host.doc.create_node(Tag::Div);
            host.doc.set_attr(inner, "id", Some("inner"));
            host.doc.insert_node(outer, inner, std::ptr::null_mut());
        }
        host.commit_current();
        host
    }

    #[test]
    fn the_page_scrolls_when_it_is_taller_than_the_window_and_no_other_way() {
        let tall = boxed_page("#box { height: 2000px }");
        let tree = tall.a11y_tree().expect("live a11y tree");
        assert!(tree.scrolls_y, "2000px of page in an 844px window");
        assert!(!tree.scrolls_x);
        // The page's frame is the window's, however tall the page is or far it is scrolled.
        let window = Frame {
            x: 0.0,
            y: 0.0,
            w: 390.0,
            h: 844.0,
        };
        assert_eq!(tree.frame, window);
        let mut tall = tall;
        unsafe { tall.doc.set_scroll_offset(tall.doc.root, 0.0, 500.0) };
        assert_eq!(tall.a11y_tree().expect("scrolled tree").frame, window);
        assert!(
            !tree.find_by_test_id("box").expect("the box").scrolls_y,
            "a plain box"
        );

        let short = boxed_page("#box { height: 200px }");
        let tree = short.a11y_tree().expect("live a11y tree");
        assert!(
            !tree.scrolls_y && !tree.scrolls_x,
            "the page fits the window"
        );
    }

    #[test]
    fn a_native_header_and_tab_bar_list_their_parts_where_the_window_shows_them() {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            let root = host.doc.root;
            let header = host.doc.create_node(Tag::NativeHeader);
            host.doc.set_custom_payload(
                header,
                r#"{"title":"Contacts","rightItems":[{"id":"star","systemImage":"star.fill"}]}"#,
            );
            host.doc.insert_node(root, header, std::ptr::null_mut());
            let bar = host.doc.create_node(Tag::NativeTabBar);
            host.doc.set_custom_payload(
                bar,
                r#"{"selected":"inbox","tabs":[{"id":"home","label":"Home"},{"id":"inbox","label":"Inbox"}]}"#,
            );
            host.doc.insert_node(root, bar, std::ptr::null_mut());
        }
        host.commit_current();
        let tree = host.a11y_tree().expect("live a11y tree");

        let title = tree.find_by_role("heading", Some("Contacts"));
        assert_eq!(title.len(), 1, "the header's title");
        let star = tree.find_by_role("button", Some("star"));
        assert_eq!(star.len(), 1, "the header's item, by its id");
        assert_eq!(star[0].actions, ["invoke"]);
        assert!(
            star[0].frame.w > 0.0 && star[0].frame.y < 100.0,
            "in the bar: {:?}",
            star[0].frame
        );

        let tabs = tree.find_by_role("tab", None);
        let seen: Vec<_> = tabs
            .iter()
            .map(|tab| (tab.label.as_str(), tab.selected))
            .collect();
        assert_eq!(seen, [("Home", false), ("Inbox", true)]);
        for tab in &tabs {
            let bottom = tab.frame.y + tab.frame.h;
            assert!(
                tab.frame.w > 0.0 && bottom <= 844.0 && bottom > 744.0,
                "at the window's foot: {:?}",
                tab.frame
            );
        }
        // A part's key is not a node's: the host presses it as the bar's part.
        assert!(
            tabs.iter()
                .all(|tab| super::is_chrome_part_key(tab.node_key))
        );
        assert!(!super::is_chrome_part_key(tree.node_key));
        // With no app running there is nobody to hear a press: nothing happens, and nothing breaks.
        assert!(!host.a11y_perform_action(tabs[0].node_key, "invoke", None));
        assert!(!host.a11y_perform_action(tabs[0].node_key, "setValue", Some("x")));
    }

    #[test]
    fn a_scroll_box_scrolls_along_the_axis_its_content_overflows() {
        let css = "#box { height: 100px; width: 200px; overflow: auto } #inner { height: 500px }";
        let host = boxed_page(css);
        let tree = host.a11y_tree().expect("live a11y tree");
        let scroller = tree.find_by_test_id("box").expect("the box");
        assert!(scroller.scrolls_y, "500px in a 100px box");
        assert!(!scroller.scrolls_x);
        assert!(!tree.scrolls_y, "the page itself fits");

        let css = "#box { height: 100px; overflow: auto } #inner { height: 50px }";
        let fits = boxed_page(css);
        let tree = fits.a11y_tree().expect("live a11y tree");
        assert!(
            !tree.find_by_test_id("box").expect("the box").scrolls_y,
            "nothing is out of view"
        );
    }
}
