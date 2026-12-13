//! Semantic accessibility (a11y) tree model for BakeNative.
//! Maps DOM/RN nodes and ARIA/accessibility attributes onto a lightweight platform-neutral
//! tree consumable by VoiceOver, TalkBack, UIA, GPUI accessibility, and `bake inspect a11y`.

use crate::controls::ControlKind;
use crate::node::Node;
use crate::style::Frame;
use crate::style_keys::HANDLER_PRESS;
use crate::tags::Tag;

pub const BAKE_A11Y_HIDDEN: u32 = 1 << 0;
pub const BAKE_A11Y_DISABLED: u32 = 1 << 1;
pub const BAKE_A11Y_CHECKED: u32 = 1 << 2;
pub const BAKE_A11Y_SELECTED: u32 = 1 << 3;
pub const BAKE_A11Y_EXPANDED: u32 = 1 << 4;
pub const BAKE_A11Y_MODAL: u32 = 1 << 5;
pub const BAKE_A11Y_CLICKABLE: u32 = 1 << 6;
pub const BAKE_A11Y_HEADING: u32 = 1 << 7;
pub const BAKE_A11Y_CHECKABLE: u32 = 1 << 8;
pub const BAKE_A11Y_HAS_EXPANDED: u32 = 1 << 9;

#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct BakeA11yProps {
    pub role: u8,
    pub heading_level: u8,
    pub flags: u32,
    pub label: *const u8,
    pub label_len: usize,
    pub value: *const u8,
    pub value_len: usize,
    pub test_id: *const u8,
    pub test_id_len: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AppliedA11y {
    pub role: u8,
    pub heading_level: u8,
    pub flags: u32,
    pub label: String,
    pub value: String,
    pub test_id: String,
}

impl AppliedA11y {
    pub fn is_trivial(&self) -> bool {
        self.role == AxRole::Generic as u8
            && self.heading_level == 0
            && self.flags == 0
            && self.label.is_empty()
            && self.value.is_empty()
            && self.test_id.is_empty()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TriState {
    False,
    True,
    Mixed,
}

impl TriState {
    pub fn from_aria(v: &str) -> Option<Self> {
        match v {
            "true" | "1" => Some(Self::True),
            "false" | "0" => Some(Self::False),
            "mixed" => Some(Self::Mixed),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::False => "false",
            Self::True => "true",
            Self::Mixed => "mixed",
        }
    }
}

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum AxRole {
    #[default]
    Generic = 0,
    Button = 1,
    Link = 2,
    Text = 3,
    Heading = 4,
    Image = 5,
    TextField = 6,
    CheckBox = 7,
    Switch = 8,
    Radio = 9,
    Slider = 10,
    ComboBox = 11,
    ProgressIndicator = 12,
    List = 13,
    ListItem = 14,
    Dialog = 15,
    AlertDialog = 16,
    Navigation = 17,
    Main = 18,
    Banner = 19,
    ContentInfo = 20,
    Region = 21,
    Tab = 22,
    TabList = 23,
    TabPanel = 24,
    Menu = 25,
    MenuItem = 26,
    Table = 27,
    Row = 28,
    Cell = 29,
    ScrollView = 30,
    Group = 31,
    Status = 32,
    Alert = 33,
    Log = 34,
    Tooltip = 35,
    RadioGroup = 36,
    Toolbar = 37,
    Search = 38,
    Form = 39,
    Article = 40,
    Complementary = 41,
    Separator = 42,
    Option = 43,
    ListBox = 44,
    SpinButton = 45,
    Meter = 46,
    SearchBox = 47,
    MenuItemCheckBox = 48,
    MenuItemRadio = 49,
    Grid = 50,
    GridCell = 51,
    ColumnHeader = 52,
    Paragraph = 53,
    Figure = 54,
    Note = 55,
    MenuBar = 56,
    Date = 57,
    Time = 58,
    DateTime = 59,
    Color = 60,
}

impl AxRole {
    /// The ARIA role name (what Chromium's accessibility tree calls it).
    pub fn aria_name(self) -> &'static str {
        match self {
            AxRole::Generic => "generic",
            AxRole::Button => "button",
            AxRole::Link => "link",
            AxRole::Text => "text",
            AxRole::Heading => "heading",
            AxRole::Image => "img",
            AxRole::TextField => "textbox",
            AxRole::CheckBox => "checkbox",
            AxRole::Switch => "switch",
            AxRole::Radio => "radio",
            AxRole::Slider => "slider",
            AxRole::ComboBox => "combobox",
            AxRole::ProgressIndicator => "progressbar",
            AxRole::List => "list",
            AxRole::ListItem => "listitem",
            AxRole::Dialog => "dialog",
            AxRole::AlertDialog => "alertdialog",
            AxRole::Navigation => "navigation",
            AxRole::Main => "main",
            AxRole::Banner => "banner",
            AxRole::ContentInfo => "contentinfo",
            AxRole::Region => "region",
            AxRole::Tab => "tab",
            AxRole::TabList => "tablist",
            AxRole::TabPanel => "tabpanel",
            AxRole::Menu => "menu",
            AxRole::MenuBar => "menubar",
            AxRole::MenuItem => "menuitem",
            AxRole::Table => "table",
            AxRole::Row => "row",
            AxRole::Cell => "cell",
            AxRole::ScrollView => "generic",
            AxRole::Group => "group",
            AxRole::Status => "status",
            AxRole::Alert => "alert",
            AxRole::Log => "log",
            AxRole::Tooltip => "tooltip",
            AxRole::RadioGroup => "radiogroup",
            AxRole::Toolbar => "toolbar",
            AxRole::Search => "search",
            AxRole::Form => "form",
            AxRole::Article => "article",
            AxRole::Complementary => "complementary",
            AxRole::Separator => "separator",
            AxRole::Option => "option",
            AxRole::ListBox => "listbox",
            AxRole::SpinButton => "spinbutton",
            AxRole::Meter => "meter",
            AxRole::SearchBox => "searchbox",
            AxRole::MenuItemCheckBox => "menuitemcheckbox",
            AxRole::MenuItemRadio => "menuitemradio",
            AxRole::Grid => "grid",
            AxRole::GridCell => "gridcell",
            AxRole::ColumnHeader => "columnheader",
            AxRole::Paragraph => "paragraph",
            AxRole::Figure => "figure",
            AxRole::Note => "note",
            AxRole::Date => "date",
            AxRole::Time => "time",
            AxRole::DateTime => "datetime",
            AxRole::Color => "color",
        }
    }

    pub fn from_aria_role(role: &str) -> Option<Self> {
        match role {
            "button" => Some(Self::Button),
            "link" => Some(Self::Link),
            "text" => Some(Self::Text),
            "heading" | "header" => Some(Self::Heading),
            "img" | "image" => Some(Self::Image),
            "textbox" => Some(Self::TextField),
            "searchbox" => Some(Self::SearchBox),
            "checkbox" => Some(Self::CheckBox),
            "switch" => Some(Self::Switch),
            "radio" => Some(Self::Radio),
            "radiogroup" => Some(Self::RadioGroup),
            "slider" | "adjustable" => Some(Self::Slider),
            "spinbutton" => Some(Self::SpinButton),
            "combobox" => Some(Self::ComboBox),
            "listbox" => Some(Self::ListBox),
            "option" => Some(Self::Option),
            "progressbar" => Some(Self::ProgressIndicator),
            "meter" => Some(Self::Meter),
            "list" => Some(Self::List),
            "listitem" => Some(Self::ListItem),
            "dialog" => Some(Self::Dialog),
            "alertdialog" => Some(Self::AlertDialog),
            "alert" => Some(Self::Alert),
            "status" => Some(Self::Status),
            "log" => Some(Self::Log),
            "tooltip" => Some(Self::Tooltip),
            "toolbar" => Some(Self::Toolbar),
            "search" => Some(Self::Search),
            "form" => Some(Self::Form),
            "article" => Some(Self::Article),
            "complementary" => Some(Self::Complementary),
            "separator" => Some(Self::Separator),
            "navigation" => Some(Self::Navigation),
            "main" => Some(Self::Main),
            "banner" => Some(Self::Banner),
            "contentinfo" => Some(Self::ContentInfo),
            "region" => Some(Self::Region),
            "tab" => Some(Self::Tab),
            "tablist" => Some(Self::TabList),
            "tabpanel" => Some(Self::TabPanel),
            "menu" => Some(Self::Menu),
            "menubar" => Some(Self::MenuBar),
            "menuitem" => Some(Self::MenuItem),
            "menuitemcheckbox" => Some(Self::MenuItemCheckBox),
            "menuitemradio" => Some(Self::MenuItemRadio),
            "table" => Some(Self::Table),
            "grid" => Some(Self::Grid),
            "row" => Some(Self::Row),
            "cell" => Some(Self::Cell),
            "gridcell" => Some(Self::GridCell),
            "columnheader" | "rowheader" => Some(Self::ColumnHeader),
            "paragraph" => Some(Self::Paragraph),
            "figure" => Some(Self::Figure),
            "note" => Some(Self::Note),
            "group" => Some(Self::Group),
            "none" | "presentation" => Some(Self::Generic),
            _ => None,
        }
    }

    pub fn from_node(node: &Node) -> Self {
        if let Some(r) = node.a11y.role_override {
            return r;
        }
        if let Some(ctrl) = &node.control {
            match ctrl.kind {
                ControlKind::Checkbox => return Self::CheckBox,
                ControlKind::Radio => return Self::Radio,
                ControlKind::Toggle => return Self::Switch,
                ControlKind::Slider => return Self::Slider,
                ControlKind::Select => return Self::ComboBox,
                ControlKind::Meter => return Self::Meter,
                ControlKind::Progress | ControlKind::Spinner => return Self::ProgressIndicator,
                ControlKind::Date => return Self::Date,
                ControlKind::Time => return Self::Time,
                ControlKind::DateTime => return Self::DateTime,
                ControlKind::Color => return Self::Color,
                ControlKind::TextInput => {
                    if let Some(ty) = node.get_attr("type") {
                        if ty.eq_ignore_ascii_case("search") {
                            return Self::SearchBox;
                        }
                        if ty.eq_ignore_ascii_case("number") {
                            return Self::SpinButton;
                        }
                    }
                    return Self::TextField;
                }
                ControlKind::TextArea => return Self::TextField,
                _ => {}
            }
        }
        // W3C HTML-AAM: `<img alt="">` (explicitly empty `alt`, no author name, no explicit role,
        // and not focusable) is decorative (`presentation` / `generic`).
        if matches!(node.kind, Tag::Img | Tag::Image)
            && node.get_attr("alt") == Some("")
            && node.a11y.label.as_deref().is_none_or(|s| s.is_empty())
            && node.a11y.labelled_by.is_none()
            && node.tab_index.is_none()
        {
            return Self::Generic;
        }
        // Blink AXNodeObject::NativeRoleIgnoringAria(): `<p>` exposes role `paragraph` only when
        // laid out as a block-flow container (`block` / `inline-block`); `display: flex`, `grid`,
        // `inline-flex`, `inline`, etc. demote it to `generic`.
        if node.kind == Tag::P
            && !matches!(
                node.computed.display,
                crate::tags::DISPLAY_BLOCK | crate::tags::DISPLAY_INLINE_BLOCK
            )
        {
            return Self::Generic;
        }
        if matches!(
            node.kind,
            Tag::Text
                | Tag::Span
                | Tag::Label
                | Tag::Strong
                | Tag::B
                | Tag::Em
                | Tag::Code
                | Tag::Pre
                | Tag::Small
        ) && !node.children.is_empty()
        {
            return Self::Generic;
        }
        Self::from_tag(node.kind)
    }

    pub fn from_tag(tag: Tag) -> Self {
        match tag {
            Tag::Button | Tag::Pressable => Self::Button,
            Tag::A => Self::Link,
            Tag::P => Self::Paragraph,
            Tag::Text | Tag::Span | Tag::Label | Tag::Strong | Tag::B | Tag::Em | Tag::Code | Tag::Small => Self::Text,
            Tag::H1 | Tag::H2 | Tag::H3 | Tag::H4 | Tag::H5 | Tag::H6 => Self::Heading,
            Tag::Image | Tag::Img | Tag::Svg => Self::Image,
            Tag::TextInput | Tag::Input | Tag::Textarea => Self::TextField,
            Tag::Switch => Self::Switch,
            Tag::Select => Self::ComboBox,
            Tag::Option => Self::Option,
            Tag::Progress | Tag::ActivityIndicator => Self::ProgressIndicator,
            Tag::Meter => Self::Meter,
            Tag::List | Tag::Ul | Tag::Ol => Self::List,
            Tag::Li => Self::ListItem,
            Tag::Modal | Tag::Dialog => Self::Dialog,
            Tag::Details => Self::Group,
            Tag::Summary => Self::Button,
            Tag::Nav => Self::Navigation,
            Tag::Main => Self::Main,
            Tag::Header => Self::Banner,
            Tag::Footer => Self::ContentInfo,
            Tag::Section => Self::Region,
            Tag::Aside => Self::Complementary,
            Tag::Article => Self::Article,
            Tag::Form => Self::Form,
            Tag::Fieldset => Self::Group,
            Tag::Figure => Self::Figure,
            Tag::Hr => Self::Separator,
            Tag::NativeTabBar => Self::TabList,
            Tag::Table => Self::Table,
            Tag::Tr => Self::Row,
            Tag::Th => Self::ColumnHeader,
            Tag::Td => Self::Cell,
            Tag::ScrollView => Self::ScrollView,
            _ => Self::Generic,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct A11yProps {
    pub role_override: Option<AxRole>,
    pub label: Option<Box<str>>,
    pub labelled_by: Option<Box<str>>,
    pub hint: Option<Box<str>>,
    pub described_by: Option<Box<str>>,
    pub value: Option<Box<str>>,
    pub value_text: Option<Box<str>>,
    pub test_id: Option<Box<str>>,
    pub hidden: bool,
    pub disabled: bool,
    pub selected: bool,
    pub modal: bool,
    pub busy: bool,
    pub invalid: bool,
    pub required: bool,
    pub has_popup: Option<Box<str>>,
    pub checked: Option<bool>,
    pub checked_mixed: bool,
    pub pressed: Option<TriState>,
    pub expanded: Option<bool>,
    pub heading_level: u8,
    pub live_region: u8, // 0=none, 1=polite, 2=assertive
    pub range_min: Option<f64>,
    pub range_max: Option<f64>,
    pub range_now: Option<f64>,
}

/// Collect visible descendant text into `out` (separated by single spaces) as fallback label
/// for interactive containers like buttons, tabs, links, radios, checkboxes, and headings.
pub unsafe fn collect_descendant_text(node: *const Node, out: &mut String) {
    collect_text_ex(node, std::ptr::null(), false, out);
}

/// `collect_descendant_text`, leaving out the subtree of `skip` (a label's own control).
unsafe fn collect_text_except(node: *const Node, skip: *const Node, out: &mut String) {
    collect_text_ex(node, skip, false, out);
}

/// WAI-ARIA AccName text traversal. When `include_hidden` is true (an element directly
/// referenced by `aria-labelledby` / `aria-describedby`), hidden / `aria-hidden` targets still
/// contribute their text, matching Chromium's AXTree.
unsafe fn collect_text_ex(node: *const Node, skip: *const Node, include_hidden: bool, out: &mut String) {
    if node.is_null() || node == skip {
        return;
    }
    let n = &*node;
    if n.removed || (!include_hidden && (n.computed.is_hidden() || n.a11y.hidden)) {
        return;
    }
    let mut push = |t: &str| {
        let t = t.trim();
        if t.is_empty() {
            return false;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(t);
        true
    };
    if n.a11y.label.as_deref().is_some_and(&mut push) {
        return;
    }
    let has_anon_text = n
        .children
        .iter()
        .any(|&c| (*c).generated == Some(crate::node::GeneratedKind::AnonymousText));
    if !has_anon_text {
        if let Some(txt) = n.text.as_deref() {
            let transformed = crate::doc::apply_text_transform(txt, n.computed.inherited.text_transform);
            push(&transformed);
        }
    }
    for &c in &n.children {
        collect_text_ex(c, skip, include_hidden, out);
    }
}

unsafe fn root_of(mut node: *const Node) -> *const Node {
    while !node.is_null() && !(*node).parent.is_null() {
        node = (*node).parent;
    }
    node
}

unsafe fn find_node_by_id(cur: *const Node, id: &str) -> *const Node {
    if cur.is_null() || (*cur).removed {
        return std::ptr::null();
    }
    if (*cur).id.as_deref() == Some(id) {
        return cur;
    }
    for &c in &(*cur).children {
        let hit = find_node_by_id(c, id);
        if !hit.is_null() {
            return hit;
        }
    }
    std::ptr::null()
}

/// HTML's labelable elements, the ones a `<label>` names: button, input other than
/// type=hidden, meter, output, progress, select and textarea (and the core's own controls).
/// Not an element with a widget role: Chromium names `<div role=checkbox>` from no label.
pub fn is_labelable(n: &Node) -> bool {
    match n.kind {
        Tag::Button | Tag::Textarea | Tag::TextInput | Tag::Select | Tag::Meter | Tag::Progress => true,
        Tag::Input => !n.get_attr("type").is_some_and(|t| t.eq_ignore_ascii_case("hidden")),
        _ => n.control.is_some(),
    }
}

fn label_for(n: &Node) -> Option<&str> {
    n.get_attr("for").or_else(|| n.get_attr("htmlFor"))
}

unsafe fn first_labelable_descendant(cur: *const Node) -> *const Node {
    for &c in &(*cur).children {
        if c.is_null() || (*c).removed {
            continue;
        }
        if is_labelable(&*c) {
            return c;
        }
        let hit = first_labelable_descendant(c);
        if !hit.is_null() {
            return hit;
        }
    }
    std::ptr::null()
}

/// The control `label` labels (HTML `label.control`): the element its `for` names when that
/// element is labelable, else (no `for`) its first labelable descendant.
pub unsafe fn labelled_control(label: *const Node) -> *const Node {
    match label_for(&*label) {
        Some(id) => {
            let target = find_node_by_id(root_of(label), id);
            if !target.is_null() && is_labelable(&*target) {
                target
            } else {
                std::ptr::null()
            }
        }
        None => first_labelable_descendant(label),
    }
}

/// Whether `n` names another element: a `<label>` its control, a `<legend>` its fieldset, a
/// `<caption>` its table.
pub fn names_another(n: &Node) -> bool {
    matches!(n.kind, Tag::Label | Tag::Legend | Tag::Caption)
}

/// Whether another element can name `n` ([`label_element_name`]).
pub fn named_by_another(n: &Node) -> bool {
    matches!(n.kind, Tag::Fieldset | Tag::Table) || is_labelable(n)
}

/// The text of every `<label>` that labels `node`, in tree order, without `node`'s own subtree
/// (Chromium's name from `relatedElement`); for a `<fieldset>`, the text of its first `<legend>`
/// child (HTML-AAM; empty while that legend is hidden); for a `<table>`, the text of its first
/// `<caption>` child. Empty for any other element.
unsafe fn label_element_name(node: *const Node) -> String {
    let mut out = String::new();
    let names = match (*node).kind {
        Tag::Fieldset => Some(Tag::Legend),
        Tag::Table => Some(Tag::Caption),
        _ => None,
    };
    if let Some(kind) = names {
        if let Some(&first) = (*node).children.iter().find(|&&c| (*c).kind == kind) {
            collect_descendant_text(first, &mut out);
        }
        return out;
    }
    if !is_labelable(&*node) {
        return out;
    }
    let is_ancestor = |label: *const Node| {
        let mut cur = (*node).parent as *const Node;
        while !cur.is_null() {
            if cur == label {
                return true;
            }
            cur = (*cur).parent;
        }
        false
    };
    let id = (*node).id.as_deref().filter(|id| !id.is_empty());
    let mut labels = Vec::new();
    if id.is_some() {
        collect_labels(root_of(node), &mut labels);
    } else {
        // Only a wrapping label can label an element without an id.
        let mut cur = (*node).parent as *const Node;
        while !cur.is_null() {
            if (*cur).kind == Tag::Label {
                labels.push(cur);
            }
            cur = (*cur).parent;
        }
        labels.reverse();
    }
    for label in labels {
        let names_node = match label_for(&*label) {
            Some(f) => id == Some(f),
            None => is_ancestor(label) && first_labelable_descendant(label) == node,
        };
        if names_node {
            collect_text_except(label, node, &mut out);
        }
    }
    out
}

unsafe fn collect_labels(cur: *const Node, out: &mut Vec<*const Node>) {
    if cur.is_null() || (*cur).removed || (*cur).computed.is_hidden() {
        return;
    }
    if (*cur).kind == Tag::Label {
        out.push(cur);
    }
    for &c in &(*cur).children {
        collect_labels(c, out);
    }
}

/// WAI-ARIA roles whose accessible name comes ONLY from author attributes (`aria-label` /
/// `aria-labelledby`), NOT from their own text content (matching Chromium CDP AXTree).
fn role_name_from_author_only(role: AxRole) -> bool {
    matches!(
        role,
        AxRole::Paragraph
            | AxRole::Status
            | AxRole::Alert
            | AxRole::Log
            | AxRole::Note
            | AxRole::List
            | AxRole::ListItem
            | AxRole::Group
            | AxRole::Region
            | AxRole::Dialog
            | AxRole::AlertDialog
            | AxRole::Navigation
            | AxRole::Main
            | AxRole::Banner
            | AxRole::ContentInfo
            | AxRole::Complementary
            | AxRole::Form
            | AxRole::Article
            | AxRole::Search
            | AxRole::Toolbar
            | AxRole::Figure
            | AxRole::Table
            | AxRole::Grid
            | AxRole::Row
            | AxRole::TabList
            | AxRole::TabPanel
            | AxRole::Menu
            | AxRole::MenuBar
            | AxRole::ListBox
            | AxRole::RadioGroup
            | AxRole::ScrollView
    )
}

/// WAI-ARIA 1.2 / Chromium: `role="row"` inside a `grid` computes its accessible name from its
/// cell contents, whereas a `<tr>` inside a `<table>` takes its name from author attributes only.
unsafe fn is_grid_row(node: *const Node, role: AxRole) -> bool {
    if role != AxRole::Row {
        return false;
    }
    let mut cur = (*node).parent;
    while !cur.is_null() {
        let r = AxRole::from_node(&*cur);
        match r {
            AxRole::Grid => return true,
            AxRole::Table => return false,
            _ => cur = (*cur).parent,
        }
    }
    false
}

unsafe fn resolve_labelled_by(node: *const Node) -> String {
    let n = &*node;
    let mut out = String::new();
    if let Some(ids) = n.a11y.labelled_by.as_deref() {
        let root = root_of(node);
        for id in ids.split_whitespace() {
            let target = find_node_by_id(root, id);
            if !target.is_null() {
                collect_text_ex(target, std::ptr::null(), true, &mut out);
            }
        }
    }
    out
}

/// W3C HTML-AAM (`el-section`): `<section>` maps to `region` only when given an accessible name
/// (`aria-label`, `aria-labelledby`, or non-empty `title`), or an explicit `role="region"`.
unsafe fn has_section_accessible_name(node: *const Node) -> bool {
    let n = &*node;
    if n.a11y.label.as_deref().is_some_and(|s| !s.trim().is_empty()) {
        return true;
    }
    if !resolve_labelled_by(node).trim().is_empty() {
        return true;
    }
    n.get_attr("title").is_some_and(|s| !s.trim().is_empty())
}

/// Resolve a node's effective ARIA role, accounting for tree-dependent HTML-AAM rules
/// (such as unnamed `<section>` demoting from `region` to `generic`).
pub unsafe fn effective_role(node: *const Node) -> AxRole {
    let n = &*node;
    let role = AxRole::from_node(n);
    if n.a11y.role_override.is_none()
        && n.kind == Tag::Section
        && role == AxRole::Region
        && !has_section_accessible_name(node)
    {
        return AxRole::Generic;
    }
    role
}

/// W3C HTML-AAM: `<summary>` exposes `expanded` matching its parent `<details>` `open` attribute
/// unless explicitly overridden by `aria-expanded`.
unsafe fn effective_expanded(node: *const Node) -> Option<bool> {
    let n = &*node;
    if n.a11y.expanded.is_some() {
        return n.a11y.expanded;
    }
    if n.kind == Tag::Summary && !n.parent.is_null() && (*n.parent).kind == Tag::Details {
        let open = (*n.parent)
            .get_attr("open")
            .is_some_and(|v| !v.eq_ignore_ascii_case("false"));
        return Some(open);
    }
    None
}

pub unsafe fn compute_applied_a11y(node: *const Node) -> AppliedA11y {
    if node.is_null() {
        return AppliedA11y::default();
    }
    let n = &*node;
    let role = effective_role(node);
    let heading_level = if n.a11y.heading_level > 0 {
        n.a11y.heading_level
    } else {
        match n.kind {
            Tag::H1 => 1,
            Tag::H2 => 2,
            Tag::H3 => 3,
            Tag::H4 => 4,
            Tag::H5 => 5,
            Tag::H6 => 6,
            _ => 0,
        }
    };
    let checked = n
        .a11y
        .checked
        .or_else(|| match n.a11y.pressed {
            Some(TriState::True) => Some(true),
            Some(TriState::False) => Some(false),
            _ => None,
        })
        .or_else(|| {
            n.control.as_ref().and_then(|c| {
                if matches!(c.kind, ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle) {
                    Some(c.checked)
                } else {
                    None
                }
            })
        });
    // A label forwards a press to its control. Exposing it as another button would
    // turn the wrapper into an accessibility leaf and hide the control's checked state.
    let clickable = (n.kind != Tag::Label && (n.handlers & HANDLER_PRESS) != 0)
        || matches!(
            role,
            AxRole::Button
                | AxRole::Link
                | AxRole::Tab
                | AxRole::MenuItem
                | AxRole::CheckBox
                | AxRole::Radio
                | AxRole::Switch
        );
    let is_heading = role == AxRole::Heading || heading_level > 0;
    let mut flags = 0u32;
    if n.a11y.hidden || n.computed.is_hidden() {
        flags |= BAKE_A11Y_HIDDEN;
    }
    if n.a11y.disabled || n.control.as_ref().is_some_and(|c| c.disabled) {
        flags |= BAKE_A11Y_DISABLED;
    }
    if let Some(chk) = checked {
        flags |= BAKE_A11Y_CHECKABLE;
        if chk {
            flags |= BAKE_A11Y_CHECKED;
        }
    }
    if n.a11y.selected {
        flags |= BAKE_A11Y_SELECTED;
    }
    if let Some(exp) = effective_expanded(node) {
        flags |= BAKE_A11Y_HAS_EXPANDED;
        if exp {
            flags |= BAKE_A11Y_EXPANDED;
        }
    }
    if n.a11y.modal || matches!(n.kind, Tag::Modal | Tag::Dialog) {
        flags |= BAKE_A11Y_MODAL;
    }
    if clickable {
        flags |= BAKE_A11Y_CLICKABLE;
    }
    if is_heading {
        flags |= BAKE_A11Y_HEADING;
    }

    let label = if let Some(lbl) = n.a11y.label.as_deref() {
        lbl.to_owned()
    } else {
        let by = resolve_labelled_by(node);
        let labels = if by.is_empty() { label_element_name(node) } else { String::new() };
        if !by.is_empty() {
            by
        } else if !labels.is_empty() {
            labels
        } else if let Some(txt) = n.text.as_deref().filter(|s| !s.trim().is_empty()) {
            crate::doc::apply_text_transform(txt, n.computed.inherited.text_transform).into_owned()
        } else if clickable
            || is_heading
            || matches!(role, AxRole::Cell | AxRole::GridCell | AxRole::ColumnHeader)
            || is_grid_row(node, role)
        {
            let mut buf = String::new();
            for &c in &n.children {
                collect_descendant_text(c, &mut buf);
            }
            buf
        } else if role == AxRole::Region {
            n.get_attr("title")
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("")
                .to_owned()
        } else {
            String::new()
        }
    };

    let value = n
        .a11y
        .value
        .as_deref()
        .or_else(|| n.control.as_ref().map(|c| c.value.as_str()))
        .unwrap_or("")
        .to_owned();

    let test_id = n
        .a11y
        .test_id
        .as_deref()
        .or(n.id.as_deref())
        .unwrap_or("")
        .to_owned();

    AppliedA11y {
        role: role as u8,
        heading_level,
        flags,
        label,
        value,
        test_id,
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct AxNodeSnapshot {
    pub node_key: u64,
    pub role: AxRole,
    pub label: String,
    pub value: String,
    pub value_text: String,
    pub hint: String,
    pub test_id: String,
    /// The element's own text (`Node::text`: what Chromium shows as its static text child).
    pub text: String,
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
    pub live_region: u8,
    pub range_min: Option<f64>,
    pub range_max: Option<f64>,
    pub range_now: Option<f64>,
    pub children: Vec<AxNodeSnapshot>,
}

impl AxNodeSnapshot {
    /// The tree as JSON, in `bake inspect a11y`'s shape: nested `{role, name, description, value,
    /// testId, level, rect, states, range, children}`, where `name` is the accessible name,
    /// `description` the accessible description (`aria-describedby`), `rect` the frame in the
    /// root's coordinates, and `states` only the states that are set (`checked`, `pressed`,
    /// `expanded` also when false).
    pub fn write_json(&self, out: &mut String) {
        use crate::doc::json_escape;
        use std::fmt::Write;
        fn num(out: &mut String, v: f64) {
            if v.is_finite() {
                let _ = write!(out, "{v}");
            } else {
                out.push_str("null");
            }
        }
        fn key(out: &mut String, k: &str) {
            out.push(',');
            json_escape(k, out);
            out.push(':');
        }
        out.push_str("{\"role\":");
        json_escape(self.role.aria_name(), out);
        for (k, v) in [
            ("name", &self.label),
            ("description", &self.hint),
            ("value", &self.value),
            ("testId", &self.test_id),
        ] {
            if !v.is_empty() {
                key(out, k);
                json_escape(v, out);
            }
        }
        if self.heading_level > 0 {
            let _ = write!(out, ",\"level\":{}", self.heading_level);
        }
        out.push_str(",\"rect\":[");
        for (i, v) in [self.frame.x, self.frame.y, self.frame.w, self.frame.h]
            .into_iter()
            .enumerate()
        {
            if i > 0 {
                out.push(',');
            }
            // f32 as written (47.92, not 47.91999816894531); a frame is always finite.
            let _ = write!(out, "{}", if v.is_finite() { v } else { 0.0 });
        }
        out.push(']');
        let mut states = String::new();
        for (k, on) in [
            ("focused", self.focused),
            ("modal", self.modal),
            ("disabled", self.disabled),
            ("selected", self.selected),
            ("busy", self.busy),
            ("invalid", self.invalid),
            ("required", self.required),
        ] {
            if on {
                key(&mut states, k);
                states.push_str("true");
            }
        }
        let tri = |v: TriState| match v {
            TriState::True => "true",
            TriState::False => "false",
            TriState::Mixed => "\"mixed\"",
        };
        if let Some(c) = self.checked {
            key(&mut states, "checked");
            states.push_str(if self.checked_mixed {
                "\"mixed\""
            } else if c {
                "true"
            } else {
                "false"
            });
        }
        if let Some(p) = self.pressed {
            key(&mut states, "pressed");
            states.push_str(tri(p));
        }
        if let Some(e) = self.expanded {
            key(&mut states, "expanded");
            states.push_str(if e { "true" } else { "false" });
        }
        if let Some(h) = &self.has_popup {
            key(&mut states, "hasPopup");
            json_escape(h, &mut states);
        }
        if let Some(live) = match self.live_region {
            1 => Some("polite"),
            2 => Some("assertive"),
            _ => None,
        } {
            key(&mut states, "live");
            json_escape(live, &mut states);
        }
        if !states.is_empty() {
            states.replace_range(0..1, "{");
            states.push('}');
            out.push_str(",\"states\":");
            out.push_str(&states);
        }
        if self.range_min.is_some()
            || self.range_max.is_some()
            || self.range_now.is_some()
            || !self.value_text.is_empty()
        {
            let mut range = String::new();
            for (k, v) in [
                ("min", self.range_min),
                ("max", self.range_max),
                ("now", self.range_now),
            ] {
                if let Some(v) = v {
                    key(&mut range, k);
                    num(&mut range, v);
                }
            }
            if !self.value_text.is_empty() {
                key(&mut range, "text");
                json_escape(&self.value_text, &mut range);
            }
            range.replace_range(0..1, "{");
            range.push('}');
            out.push_str(",\"range\":");
            out.push_str(&range);
        }
        // The element's own text is a static text child, as in Chromium's tree, unless it is the
        // element's name already (a text node, a button named by its content).
        let own_text = !self.text.is_empty() && self.text != self.label;
        if own_text || !self.children.is_empty() {
            out.push_str(",\"children\":[");
            if own_text {
                out.push_str("{\"role\":\"text\",\"name\":");
                json_escape(&self.text, out);
                let _ = write!(out, ",\"rect\":[{},{},{},{}]}}", self.frame.x, self.frame.y, self.frame.w, self.frame.h);
            }
            for (i, c) in self.children.iter().enumerate() {
                if own_text || i > 0 {
                    out.push(',');
                }
                c.write_json(out);
            }
            out.push(']');
        }
        out.push('}');
    }
}

/// Build an accessibility snapshot for a node subtree in screen coordinates.
pub unsafe fn build_a11y_snapshot(
    node: *const Node,
    origin_x: f32,
    origin_y: f32,
    focused_node: *const Node,
) -> Option<AxNodeSnapshot> {
    if node.is_null() {
        return None;
    }
    let n = &*node;
    if n.computed.is_hidden() || n.a11y.hidden {
        return None;
    }
    let f = n.applied.frame.unwrap_or_default();
    let (lx, ly) = crate::node::list_slot_offset(node);
    let abs_frame = Frame {
        x: origin_x + f.x + lx + n.computed.transform.tx,
        y: origin_y + f.y + ly + n.computed.transform.ty,
        w: f.w,
        h: f.h,
    };
    let role = effective_role(node);

    let heading_level = if n.a11y.heading_level > 0 {
        n.a11y.heading_level
    } else {
        match n.kind {
            Tag::H1 => 1,
            Tag::H2 => 2,
            Tag::H3 => 3,
            Tag::H4 => 4,
            Tag::H5 => 5,
            Tag::H6 => 6,
            _ => 0,
        }
    };

    let label = if let Some(lbl) = n.a11y.label.as_deref() {
        lbl.to_owned()
    } else {
        let by = resolve_labelled_by(node);
        let labels = if by.is_empty() { label_element_name(node) } else { String::new() };
        if !by.is_empty() {
            by
        } else if !labels.is_empty() {
            labels
        } else if !role_name_from_author_only(role) || is_grid_row(node, role) {
            if let Some(txt) = n.text.as_deref().filter(|s| !s.trim().is_empty()) {
                crate::doc::apply_text_transform(txt, n.computed.inherited.text_transform).into_owned()
            } else if (n.kind != Tag::Label && (n.handlers & HANDLER_PRESS) != 0)
                || matches!(
                    role,
                    AxRole::Button
                        | AxRole::Link
                        | AxRole::Tab
                        | AxRole::MenuItem
                        | AxRole::MenuItemCheckBox
                        | AxRole::MenuItemRadio
                        | AxRole::CheckBox
                        | AxRole::Radio
                        | AxRole::Switch
                        | AxRole::Heading
                        | AxRole::Option
                        | AxRole::Tooltip
                        | AxRole::Cell
                        | AxRole::GridCell
                        | AxRole::ColumnHeader
                )
                || is_grid_row(node, role)
            {
                let mut buf = String::new();
                for &c in &n.children {
                    collect_descendant_text(c, &mut buf);
                }
                buf
            } else {
                String::new()
            }
        } else if role == AxRole::Region {
            n.get_attr("title")
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("")
                .to_owned()
        } else {
            String::new()
        }
    };
    let value = n
        .a11y
        .value
        .as_deref()
        .or_else(|| n.control.as_ref().map(|c| c.value.as_str()))
        .or_else(|| {
            if role_name_from_author_only(role) {
                n.text.as_deref()
            } else {
                None
            }
        })
        .unwrap_or("")
        .to_owned();
    let test_id = n
        .a11y
        .test_id
        .as_deref()
        .or(n.id.as_deref())
        .unwrap_or("")
        .to_owned();

    // A scrolled box's children are where it shows them: their frames move up and left by its
    // scroll offset, as Chromium's AX bounds do. The root's (the page's) scroll is the hosts':
    // they place the page's frames in its scroll view.
    let (child_x, child_y) = if n.parent.is_null() {
        (abs_frame.x, abs_frame.y)
    } else {
        (abs_frame.x - n.scroll_x, abs_frame.y - n.scroll_y)
    };
    let mut children = Vec::new();
    for &c in &n.children {
        if (*c).is_generated() {
            continue;
        }
        if let Some(snap) = build_a11y_snapshot(c, child_x, child_y, focused_node) {
            children.push(snap);
        }
    }

    let node_key = (node as usize as u64) & 0x0000_FFFF_FFFF_FFFF;
    let mut hint = n.a11y.hint.as_deref().unwrap_or("").to_owned();
    if hint.is_empty() {
        if let Some(ids) = n.a11y.described_by.as_deref() {
            let root_ptr = root_of(node);
            for id in ids.split_whitespace() {
                let target = find_node_by_id(root_ptr, id);
                if !target.is_null() {
                    collect_descendant_text(target, &mut hint);
                }
            }
        }
    }
    let is_range_ctrl = n.control.as_ref().is_some_and(|c| {
        matches!(c.kind, ControlKind::Slider | ControlKind::Progress | ControlKind::Meter)
    });
    let range_min = n
        .a11y
        .range_min
        .or_else(|| if is_range_ctrl { n.control.as_ref().map(|c| c.min) } else { None });
    let range_max = n
        .a11y
        .range_max
        .or_else(|| if is_range_ctrl { n.control.as_ref().map(|c| c.max) } else { None });
    let range_now = n.a11y.range_now.or_else(|| {
        if is_range_ctrl {
            n.control.as_ref().map(|c| c.numeric_value)
        } else {
            None
        }
    });
    let value_text = n.a11y.value_text.as_deref().unwrap_or("").to_owned();
    Some(AxNodeSnapshot {
        node_key,
        role,
        label,
        value,
        value_text,
        hint,
        test_id,
        text: if role == AxRole::Text { String::new() } else { n.text.as_deref().unwrap_or("").to_owned() },
        frame: abs_frame,
        disabled: n.a11y.disabled || n.control.as_ref().is_some_and(|c| c.disabled),
        focused: node == focused_node,
        selected: n.a11y.selected,
        modal: n.a11y.modal || matches!(n.kind, Tag::Modal | Tag::Dialog),
        busy: n.a11y.busy,
        invalid: n.a11y.invalid,
        required: n.a11y.required,
        has_popup: n.a11y.has_popup.as_deref().map(|s| s.to_owned()),
        checked: n.a11y.checked.or_else(|| {
            n.control.as_ref().and_then(|c| {
                if matches!(c.kind, ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle) {
                    Some(c.checked)
                } else {
                    None
                }
            })
        }),
        checked_mixed: n.a11y.checked_mixed,
        pressed: n.a11y.pressed,
        expanded: effective_expanded(node),
        heading_level,
        live_region: n.a11y.live_region,
        range_min,
        range_max,
        range_now,
        children,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aria_role_maps_all_compared_roles_1_to_1() {
        let pairs = [
            ("button", AxRole::Button),
            ("link", AxRole::Link),
            ("heading", AxRole::Heading),
            ("img", AxRole::Image),
            ("textbox", AxRole::TextField),
            ("searchbox", AxRole::SearchBox),
            ("checkbox", AxRole::CheckBox),
            ("switch", AxRole::Switch),
            ("radio", AxRole::Radio),
            ("radiogroup", AxRole::RadioGroup),
            ("slider", AxRole::Slider),
            ("spinbutton", AxRole::SpinButton),
            ("combobox", AxRole::ComboBox),
            ("listbox", AxRole::ListBox),
            ("option", AxRole::Option),
            ("progressbar", AxRole::ProgressIndicator),
            ("meter", AxRole::Meter),
            ("list", AxRole::List),
            ("listitem", AxRole::ListItem),
            ("dialog", AxRole::Dialog),
            ("alertdialog", AxRole::AlertDialog),
            ("alert", AxRole::Alert),
            ("status", AxRole::Status),
            ("log", AxRole::Log),
            ("tooltip", AxRole::Tooltip),
            ("toolbar", AxRole::Toolbar),
            ("search", AxRole::Search),
            ("form", AxRole::Form),
            ("article", AxRole::Article),
            ("complementary", AxRole::Complementary),
            ("separator", AxRole::Separator),
            ("navigation", AxRole::Navigation),
            ("main", AxRole::Main),
            ("banner", AxRole::Banner),
            ("contentinfo", AxRole::ContentInfo),
            ("region", AxRole::Region),
            ("tab", AxRole::Tab),
            ("tablist", AxRole::TabList),
            ("tabpanel", AxRole::TabPanel),
            ("menu", AxRole::Menu),
            ("menubar", AxRole::MenuBar),
            ("menuitem", AxRole::MenuItem),
            ("menuitemcheckbox", AxRole::MenuItemCheckBox),
            ("menuitemradio", AxRole::MenuItemRadio),
            ("table", AxRole::Table),
            ("grid", AxRole::Grid),
            ("row", AxRole::Row),
            ("cell", AxRole::Cell),
            ("gridcell", AxRole::GridCell),
            ("columnheader", AxRole::ColumnHeader),
            ("paragraph", AxRole::Paragraph),
            ("figure", AxRole::Figure),
            ("note", AxRole::Note),
            ("group", AxRole::Group),
        ];
        for (aria, expected) in pairs {
            assert_eq!(AxRole::from_aria_role(aria), Some(expected), "role {aria}");
        }
        assert_eq!(AxRole::from_aria_role("marquee"), None);
    }

    #[test]
    fn toggle_buttons_expose_pressed_state_to_native_hosts() {
        unsafe {
            let mut doc = crate::doc::Doc::new(crate::doc::HostCallbacks::default(), std::ptr::null_mut());
            let button = doc.create_node(Tag::Button);
            doc.insert_node(doc.root, button, std::ptr::null_mut());
            let mask = BAKE_A11Y_CHECKABLE | BAKE_A11Y_CHECKED;
            for (pressed, expected) in [
                (Some("true"), mask),
                (Some("false"), BAKE_A11Y_CHECKABLE),
                (None, 0),
            ] {
                doc.set_attr(button, "aria-pressed", pressed);
                assert_eq!(compute_applied_a11y(button).flags & mask, expected);
            }
        }
    }

    #[test]
    fn tristate_parses_true_false_mixed() {
        assert_eq!(TriState::from_aria("true"), Some(TriState::True));
        assert_eq!(TriState::from_aria("false"), Some(TriState::False));
        assert_eq!(TriState::from_aria("mixed"), Some(TriState::Mixed));
        assert_eq!(TriState::from_aria("bogus"), None);
    }

    #[test]
    fn pressing_a_label_does_not_turn_it_into_a_button_that_hides_its_checkbox() {
        unsafe {
            let mut doc = crate::doc::Doc::new(crate::doc::HostCallbacks::default(), std::ptr::null_mut());
            let label = doc.create_node(Tag::Label);
            doc.set_handlers(label, HANDLER_PRESS);
            doc.insert_node(doc.root, label, std::ptr::null_mut());
            let button = doc.create_node(Tag::Button);
            doc.set_attr(button, "role", Some("checkbox"));
            doc.insert_node(label, button, std::ptr::null_mut());
            let caption = doc.create_node(Tag::Text);
            doc.set_text(caption, "Accept terms");
            doc.insert_node(label, caption, std::ptr::null_mut());
            doc.commit(200.0, 200.0);

            assert_eq!(compute_applied_a11y(label).flags & BAKE_A11Y_CLICKABLE, 0);
            let control = compute_applied_a11y(button);
            assert_ne!(control.flags & BAKE_A11Y_CLICKABLE, 0);
            assert_eq!(control.label, "Accept terms");
        }
    }

    #[test]
    fn label_accessible_name_applies_css_text_transform() {
        unsafe {
            let mut doc = crate::doc::Doc::new(crate::doc::HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(".cap { text-transform: capitalize; }");
            let label = doc.create_node(crate::tags::Tag::Label);
            doc.set_class_list(label, "cap");
            doc.insert_node(doc.root, label, std::ptr::null_mut());

            let radio = doc.create_node(crate::tags::Tag::Button);
            doc.set_attr(radio, "role", Some("radio"));
            doc.insert_node(label, radio, std::ptr::null_mut());

            let txt = doc.create_node(crate::tags::Tag::Text);
            doc.set_text(txt, "comfortable");
            doc.insert_node(label, txt, std::ptr::null_mut());

            doc.commit(200.0, 200.0);
            let a11y = compute_applied_a11y(radio);
            assert_eq!(a11y.label, "Comfortable");
        }
    }

    #[test]
    fn aria_labelledby_reads_aria_hidden_target_and_heading_reads_button_child() {
        unsafe {
            let mut doc = crate::doc::Doc::new(crate::doc::HostCallbacks::default(), std::ptr::null_mut());
            // 1. aria-labelledby referencing an aria-hidden="true" heading (cmdk CommandGroup pattern)
            let hidden_head = doc.create_node(crate::tags::Tag::Div);
            doc.set_attr(hidden_head, "id", Some("grp-heading"));
            doc.set_attr(hidden_head, "aria-hidden", Some("true"));
            doc.set_text(hidden_head, "Suggestions");
            doc.insert_node(doc.root, hidden_head, std::ptr::null_mut());

            let grp = doc.create_node(crate::tags::Tag::Div);
            doc.set_attr(grp, "role", Some("group"));
            doc.set_attr(grp, "aria-labelledby", Some("grp-heading"));
            doc.insert_node(doc.root, grp, std::ptr::null_mut());

            // 2. <h3> with empty own text wrapping a <button> (Radix AccordionHeader pattern)
            let h3 = doc.create_node(crate::tags::Tag::H3);
            doc.set_text(h3, "");
            doc.insert_node(doc.root, h3, std::ptr::null_mut());

            let btn = doc.create_node(crate::tags::Tag::Button);
            let txt = doc.create_node(crate::tags::Tag::Text);
            doc.set_text(txt, "What are your shipping options?");
            doc.insert_node(btn, txt, std::ptr::null_mut());
            doc.insert_node(h3, btn, std::ptr::null_mut());

            doc.commit(200.0, 200.0);
            let grp_snap = build_a11y_snapshot(grp, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(grp_snap.label, "Suggestions", "aria-labelledby must read aria-hidden target");
            let h3_snap = build_a11y_snapshot(h3, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(h3_snap.label, "What are your shipping options?", "heading with empty own text must read descendant button");

            // 3. role="gridcell" computes accessible name from contents (Calendar day cell)
            let cell = doc.create_node(crate::tags::Tag::Div);
            doc.set_attr(cell, "role", Some("gridcell"));
            let cell_btn = doc.create_node(crate::tags::Tag::Button);
            doc.set_attr(cell_btn, "aria-label", Some("Saturday, December 12th, 2026"));
            doc.insert_node(cell, cell_btn, std::ptr::null_mut());
            doc.insert_node(doc.root, cell, std::ptr::null_mut());

            doc.commit(200.0, 200.0);
            let cell_snap = build_a11y_snapshot(cell, 0.0, 0.0, std::ptr::null()).unwrap();
            assert_eq!(cell_snap.label, "Saturday, December 12th, 2026", "gridcell must derive name from contents");
        }
    }

    #[test]
    fn a11y_snapshot_includes_css_transform_translation() {
        unsafe {
            let mut doc = crate::doc::Doc::new(crate::doc::HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                ".track { position: relative; width: 200px; height: 20px; }
                 .wrap { position: absolute; left: 75%; top: 0; width: 12px; height: 12px; transform: translateX(-75%); }
                 .thumb { width: 12px; height: 12px; }",
            );
            let track = doc.create_node(crate::tags::Tag::Div);
            doc.set_class_list(track, "track");
            doc.insert_node(doc.root, track, std::ptr::null_mut());

            let wrap = doc.create_node(crate::tags::Tag::Span);
            doc.set_class_list(wrap, "wrap");
            doc.insert_node(track, wrap, std::ptr::null_mut());

            let thumb = doc.create_node(crate::tags::Tag::Span);
            doc.set_class_list(thumb, "thumb");
            doc.set_attr(thumb, "role", Some("slider"));
            doc.set_attr(thumb, "aria-label", Some("Maximum"));
            doc.insert_node(wrap, thumb, std::ptr::null_mut());

            doc.commit(200.0, 200.0);
            let snap = build_a11y_snapshot(doc.root, 0.0, 0.0, std::ptr::null()).unwrap();
            let track_snap = &snap.children[0];
            let slider = &track_snap.children[0].children[0];
            assert_eq!(slider.label, "Maximum");
            // left: 75% of 200px = 150px; translateX(-75% of 12px) = -9px -> track.x + 141px.
            let expected_x = track_snap.frame.x + 141.0;
            assert!(
                (slider.frame.x - expected_x).abs() < 0.01,
                "expected x={expected_x}, got {}",
                slider.frame.x
            );
            assert!((slider.frame.w - 12.0).abs() < 0.01);
        }
    }
}
