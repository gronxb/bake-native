//! Platform-independent W3C Core-AAM macOS `NSAccessibility` role, subrole, attribute, value,
//! range, action, and coordinate-mapping logic.

#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use bake_core::a11y::TriState;
use bake_core::style::Frame;

use crate::a11y::DesktopA11yNode;

/// Map a WAI-ARIA role string to its W3C Core-AAM macOS `NSAccessibilityRole`.
pub fn mac_ax_role(role: &str) -> &'static str {
    match role {
        "button" => "AXButton",
        "link" => "AXLink",
        "text" | "option" => "AXStaticText",
        "heading" => "AXHeading",
        "img" => "AXImage",
        "textbox" | "searchbox" => "AXTextField",
        "checkbox" | "switch" => "AXCheckBox",
        "radio" | "tab" => "AXRadioButton",
        "radiogroup" => "AXRadioGroup",
        "slider" => "AXSlider",
        "spinbutton" => "AXIncrementor",
        "combobox" => "AXPopUpButton",
        "date" | "time" | "datetime" => "AXDateField",
        "color" => "AXColorWell",
        "progressbar" => "AXProgressIndicator",
        "meter" => "AXLevelIndicator",
        "list" | "listbox" => "AXList",
        "listitem" => "AXGroup",
        "dialog" | "alertdialog" => "AXGroup",
        "tablist" => "AXTabGroup",
        "menu" => "AXMenu",
        "menubar" => "AXMenuBar",
        "menuitem" | "menuitemcheckbox" | "menuitemradio" => "AXMenuItem",
        "toolbar" => "AXToolbar",
        "table" | "grid" => "AXTable",
        "row" => "AXRow",
        "cell" | "gridcell" | "columnheader" => "AXCell",
        "separator" => "AXSplitter",
        _ => "AXGroup",
    }
}

/// Map a WAI-ARIA role string to its W3C Core-AAM macOS `NSAccessibilitySubrole`.
pub fn mac_ax_subrole(role: &str) -> Option<&'static str> {
    match role {
        "switch" => Some("AXSwitch"),
        "searchbox" => Some("AXSearchField"),
        "dialog" | "alertdialog" => Some("AXDialog"),
        "tab" => Some("AXTabButton"),
        "tabpanel" => Some("AXTabPanel"),
        "navigation" => Some("AXLandmarkNavigation"),
        "main" => Some("AXLandmarkMain"),
        "banner" => Some("AXLandmarkBanner"),
        "contentinfo" => Some("AXLandmarkContentInfo"),
        "region" => Some("AXLandmarkRegion"),
        "complementary" => Some("AXLandmarkComplementary"),
        "search" => Some("AXLandmarkSearch"),
        "form" => Some("AXLandmarkForm"),
        "article" => Some("AXDocumentArticle"),
        "note" => Some("AXDocumentNote"),
        "status" => Some("AXApplicationStatus"),
        "alert" => Some("AXApplicationAlert"),
        "log" => Some("AXApplicationLog"),
        "tooltip" => Some("AXUserInterfaceTooltip"),
        _ => None,
    }
}

/// Whether a node should be materialized in the macOS `NSAccessibility` tree (eliding transparent
/// anonymous `generic` wrappers while preserving their meaningful children).
pub fn is_meaningful_mac_node(node: &DesktopA11yNode) -> bool {
    node.role != "generic"
        || !node.label.is_empty()
        || !node.value.is_empty()
        || !node.test_id.is_empty()
        || node.focused
        || node.modal
        || node.live_region.is_some()
        || node.expanded.is_some()
        || node.pressed.is_some()
        || node.checked.is_some()
        || node.scrolls_x
        || node.scrolls_y
}

/// The accessibility actions of an element, as the accessibility API names them.
///
/// Every element takes a press and a show-menu (the app decides what they do), and can be
/// brought into view. A range control steps, and a node that scrolls takes page steps along the
/// axes it scrolls: the page itself is one, so a client scrolls the window by asking its root.
pub(super) fn mac_ax_action_names(role: &str, scrolls_x: bool, scrolls_y: bool) -> Vec<&'static str> {
    let mut names = vec!["AXPress", "AXShowMenu"];
    if matches!(role, "slider" | "spinbutton") {
        names.extend(["AXIncrement", "AXDecrement"]);
    }
    if scrolls_y {
        names.extend(["AXScrollUpByPage", "AXScrollDownByPage"]);
    }
    if scrolls_x {
        names.extend(["AXScrollLeftByPage", "AXScrollRightByPage"]);
    }
    names.push("AXScrollToVisible");
    names
}

/// The host's scroll action (`BakeDesktopHost::a11y_perform_action`) for an accessibility one.
pub(super) fn mac_scroll_action(ax_action: &str) -> Option<&'static str> {
    match ax_action {
        "AXScrollUpByPage" => Some("scrollUp"),
        "AXScrollDownByPage" => Some("scrollDown"),
        "AXScrollLeftByPage" => Some("scrollLeft"),
        "AXScrollRightByPage" => Some("scrollRight"),
        "AXScrollToVisible" => Some("scrollIntoView"),
        _ => None,
    }
}

/// Whether a button has a pressed state (`aria-pressed`): a toggle button.
fn is_toggle_button(role: &str, pressed: Option<TriState>) -> bool {
    role == "button" && pressed.is_some()
}

/// What an element is called when its role does not say it; `None` leaves AppKit's own words.
///
/// A toggle button stays an `AXButton`, as it is a `button` on every other platform. Core-AAM's
/// `AXCheckBox` with `AXToggle` reads as a switch to a client that takes roles from AppKit (the
/// desktop test engine), so its role would differ between macOS and the web. What it is, and
/// whether it is on, are said here and by [`mac_ax_selected`].
pub(super) fn mac_role_description(role: &str, pressed: Option<TriState>) -> Option<&'static str> {
    is_toggle_button(role, pressed).then_some("toggle button")
}

/// `AXSelected`: the node's own selected state, and a toggle button that is pressed.
pub(super) fn mac_ax_selected(role: &str, selected: bool, pressed: Option<TriState>) -> bool {
    selected || (is_toggle_button(role, pressed) && pressed == Some(TriState::True))
}

/// Whether a node's `value` is what a control holds or the state it is in (a field's text, a
/// slider's position, a checked box): `AXValue` reads it, and it is never the node's name.
fn value_is_control_state(node: &DesktopA11yNode) -> bool {
    matches!(
        node.role,
        "textbox"
            | "searchbox"
            | "combobox"
            | "listbox"
            | "checkbox"
            | "switch"
            | "radio"
            | "menuitemcheckbox"
            | "menuitemradio"
            | "slider"
            | "spinbutton"
            | "progressbar"
            | "meter"
            | "date"
            | "time"
            | "datetime"
            | "color"
    ) || node.checked.is_some()
        || node.pressed.is_some()
        || node.expanded.is_some()
        || node.range_now.is_some()
}

/// The accessible label of a node and the text its `AXValue` holds.
///
/// An element that only shows text (a paragraph, a status line) carries that text as `value` and
/// has no name of its own. AppKit clients read a group by its label and pass over its value, so
/// the text is the label there, as it is the UIA `Name` on Windows (`uia_name`). Static text and
/// headings keep their text as `AXValue`, where AppKit clients read it.
pub(super) fn mac_label_and_value(node: &DesktopA11yNode) -> (&str, &str) {
    let shown_text = node.label.is_empty()
        && !node.value.is_empty()
        && !matches!(node.role, "text" | "option" | "heading")
        && !value_is_control_state(node);
    if shown_text {
        (&node.value, "")
    } else {
        (&node.label, &node.value)
    }
}

pub(super) fn exposes_ax_title(role: &str) -> bool {
    matches!(
        role,
        "button"
            | "link"
            | "heading"
            | "checkbox"
            | "switch"
            | "radio"
            | "tab"
            | "menuitem"
            | "menuitemcheckbox"
            | "menuitemradio"
            | "combobox"
            | "option"
    )
}

/// Leaf controls own their accessible name directly; avoid exposing redundant AXStaticText
/// children inside them.
pub(super) fn is_leaf_control_role(role: &str) -> bool {
    matches!(
        role,
        "button"
            | "textbox"
            | "searchbox"
            | "checkbox"
            | "switch"
            | "radio"
            | "tab"
            | "slider"
            | "spinbutton"
            | "heading"
            | "option"
    )
}

/// Whether a node holds anything but text, at any depth.
fn holds_more_than_text(node: &DesktopA11yNode) -> bool {
    node.children
        .iter()
        .any(|child| !matches!(child.role, "text" | "generic") || holds_more_than_text(child))
}

/// Whether an element lists its node's children. A control is one element: the text in it is
/// its name, not something under it. A heading is too, unless it holds more than text: the
/// heading of an accordion section holds the button that opens the section.
pub(super) fn lists_children(node: &DesktopA11yNode) -> bool {
    if node.role == "heading" {
        holds_more_than_text(node)
    } else {
        !is_leaf_control_role(node.role)
    }
}

#[derive(Debug, PartialEq)]
pub(super) enum AxValueKind<'a> {
    None,
    Str(&'a str),
    Int(i64),
    Float(f64),
}

#[allow(clippy::too_many_arguments)]
pub(super) fn resolve_ax_value<'a>(
    role: &str,
    label: &'a str,
    value: &'a str,
    heading_level: u8,
    checked: Option<bool>,
    checked_mixed: bool,
    pressed: Option<TriState>,
    range_now: Option<f64>,
) -> AxValueKind<'a> {
    match role {
        "textbox" | "searchbox" => AxValueKind::Str(value),
        "text" | "option" => {
            if !value.is_empty() {
                AxValueKind::Str(value)
            } else {
                AxValueKind::Str(label)
            }
        }
        "heading" => {
            if heading_level > 0 {
                AxValueKind::Int(heading_level as i64)
            } else if !value.is_empty() {
                AxValueKind::Str(value)
            } else {
                AxValueKind::Str(label)
            }
        }
        "checkbox" | "switch" | "radio" | "menuitemcheckbox" | "menuitemradio" => {
            let v = if checked_mixed {
                2
            } else if checked.unwrap_or(false) {
                1
            } else {
                0
            };
            AxValueKind::Int(v)
        }
        "button" if pressed.is_some() => {
            let v = match pressed {
                Some(TriState::True) => 1,
                Some(TriState::Mixed) => 2,
                _ => 0,
            };
            AxValueKind::Int(v)
        }
        "slider" | "spinbutton" | "progressbar" | "meter" => {
            if let Some(now) = range_now.or_else(|| value.trim().parse::<f64>().ok()) {
                AxValueKind::Float(now)
            } else if !value.is_empty() {
                AxValueKind::Str(value)
            } else {
                AxValueKind::None
            }
        }
        _ => {
            if !value.is_empty() {
                AxValueKind::Str(value)
            } else {
                AxValueKind::None
            }
        }
    }
}

pub(super) fn press_action_for(role: &str, pressed: Option<TriState>) -> &'static str {
    match role {
        "checkbox" | "switch" | "radio" | "menuitemcheckbox" | "menuitemradio" => "toggle",
        "button" if pressed.is_some() => "toggle",
        _ => "invoke",
    }
}

pub(super) fn supports_show_menu(
    role: &str,
    has_popup: Option<&str>,
    expanded: Option<bool>,
) -> bool {
    role == "combobox" || has_popup.is_some() || expanded.is_some()
}

pub(super) fn format_range_value(v: f64) -> String {
    if v.fract() == 0.0 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

pub(super) fn step_range_value(
    range_now: Option<f64>,
    value: &str,
    range_min: Option<f64>,
    range_max: Option<f64>,
    delta: f64,
) -> String {
    let now = range_now
        .or_else(|| value.trim().parse::<f64>().ok())
        .unwrap_or(0.0);
    let min = range_min.unwrap_or(0.0);
    let max = range_max.unwrap_or(100.0);
    format_range_value((now + delta).clamp(min, max))
}

pub(super) fn find_focused_key(node: &DesktopA11yNode) -> Option<u64> {
    if node.focused {
        return Some(node.node_key);
    }
    for c in &node.children {
        if let Some(k) = find_focused_key(c) {
            return Some(k);
        }
    }
    None
}

pub(super) fn announcement_priority(politeness: &str) -> i64 {
    if politeness == "assertive" { 90 } else { 50 }
}

pub(super) fn point_in_frame(vx: f32, vy: f32, frame: Frame) -> bool {
    vx >= frame.x && vy >= frame.y && vx <= frame.x + frame.w && vy <= frame.y + frame.h
}

pub(super) fn view_local_y(frame_y: f32, frame_h: f32, bounds_h: f64, flipped: bool) -> f64 {
    if flipped {
        frame_y as f64
    } else {
        bounds_h - (frame_y as f64) - (frame_h as f64)
    }
}

pub(super) fn view_point_y_top_left(local_y: f64, bounds_h: f64, flipped: bool) -> f32 {
    if flipped {
        local_y as f32
    } else {
        (bounds_h - local_y) as f32
    }
}

/// What a text field answers for AppKit's text attributes (`AXNumberOfCharacters`,
/// `AXSelectedTextRange`, `AXSelectedText`, `AXInsertionPointLineNumber`): its text and its
/// selection in UTF-16 units, as `NSString` counts them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct AxTextField {
    pub text: String,
    /// `(start, end)`, in order and inside `text`.
    pub selection: (u32, u32),
}

impl AxTextField {
    /// The text attributes of a node that is a text field (it has a selection), else `None`.
    pub(super) fn of(node: &DesktopA11yNode) -> Option<Self> {
        let (start, end) = node.text_selection?;
        Some(Self {
            text: node.value.clone(),
            selection: crate::a11y::text_selection(&node.value, start, end),
        })
    }

    pub(super) fn length(&self) -> usize {
        self.text.encode_utf16().count()
    }

    /// `AXSelectedTextRange`: `(location, length)`.
    pub(super) fn selected_range(&self) -> (usize, usize) {
        let (start, end) = self.selection;
        (start as usize, (end - start) as usize)
    }

    /// `AXSelectedText`.
    pub(super) fn selected_text(&self) -> String {
        let (start, end) = self.selection;
        let units: Vec<u16> = self.text.encode_utf16().collect();
        String::from_utf16_lossy(&units[start as usize..end as usize])
    }

    /// `AXInsertionPointLineNumber`: the line the selection starts on, from 0.
    pub(super) fn insertion_line(&self) -> usize {
        let units: Vec<u16> = self.text.encode_utf16().collect();
        units[..self.selection.0 as usize]
            .iter()
            .filter(|&&unit| unit == u16::from(b'\n'))
            .count()
    }
}

/// The `"start,end"` of the host's `setSelection` for an `NSRange` a client sets.
pub(super) fn selection_action_value(location: usize, length: usize) -> String {
    format!("{location},{}", location.saturating_add(length))
}

#[cfg(test)]
pub(super) fn test_node(key: u64, role: &'static str) -> DesktopA11yNode {
    DesktopA11yNode {
        node_key: key,
        role,
        label: String::new(),
        value: String::new(),
        value_text: String::new(),
        hint: String::new(),
        test_id: String::new(),
        frame: Frame {
            x: 0.0,
            y: 0.0,
            w: 100.0,
            h: 32.0,
        },
        disabled: false,
        focused: false,
        focusable: false,
        selected: false,
        modal: false,
        busy: false,
        invalid: false,
        required: false,
        secure: false,
        has_popup: None,
        checked: None,
        checked_mixed: false,
        pressed: None,
        expanded: None,
        heading_level: 0,
        live_region: None,
        range_min: None,
        range_max: None,
        range_now: None,
        range_step: None,
        scrolls_x: false,
        scrolls_y: false,
        offscreen: false,
        text_selection: None,
        options: Vec::new(),
        actions: Vec::new(),
        children: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mac_ax_roles_and_subroles_match_core_aam_and_e2e_contract() {
        assert_eq!(mac_ax_role("button"), "AXButton");
        assert_eq!(mac_ax_subrole("button"), None);
        assert_eq!(mac_ax_role("link"), "AXLink");
        assert_eq!(mac_ax_role("text"), "AXStaticText");
        assert_eq!(mac_ax_role("heading"), "AXHeading");
        assert_eq!(mac_ax_role("img"), "AXImage");

        assert_eq!(mac_ax_role("textbox"), "AXTextField");
        assert_eq!(mac_ax_subrole("textbox"), None);
        assert_eq!(mac_ax_role("searchbox"), "AXTextField");
        assert_eq!(mac_ax_subrole("searchbox"), Some("AXSearchField"));

        assert_eq!(mac_ax_role("checkbox"), "AXCheckBox");
        assert_eq!(mac_ax_subrole("checkbox"), None);
        assert_eq!(mac_ax_role("switch"), "AXCheckBox");
        assert_eq!(mac_ax_subrole("switch"), Some("AXSwitch"));
        assert_eq!(mac_ax_role("radio"), "AXRadioButton");
        assert_eq!(mac_ax_role("radiogroup"), "AXRadioGroup");
        assert_eq!(mac_ax_role("tab"), "AXRadioButton");
        assert_eq!(mac_ax_subrole("tab"), Some("AXTabButton"));
        assert_eq!(mac_ax_role("tablist"), "AXTabGroup");
        assert_eq!(mac_ax_role("tabpanel"), "AXGroup");
        assert_eq!(mac_ax_subrole("tabpanel"), Some("AXTabPanel"));

        assert_eq!(mac_ax_role("slider"), "AXSlider");
        assert_eq!(mac_ax_role("spinbutton"), "AXIncrementor");
        assert_eq!(mac_ax_role("combobox"), "AXPopUpButton");
        assert_eq!(mac_ax_role("progressbar"), "AXProgressIndicator");
        assert_eq!(mac_ax_role("meter"), "AXLevelIndicator");
        assert_eq!(mac_ax_role("list"), "AXList");
        assert_eq!(mac_ax_role("listbox"), "AXList");
        assert_eq!(mac_ax_role("option"), "AXStaticText");
        assert_eq!(mac_ax_role("menu"), "AXMenu");
        assert_eq!(mac_ax_role("menubar"), "AXMenuBar");
        assert_eq!(mac_ax_role("menuitem"), "AXMenuItem");
        assert_eq!(mac_ax_role("menuitemcheckbox"), "AXMenuItem");
        assert_eq!(mac_ax_role("menuitemradio"), "AXMenuItem");
        assert_eq!(mac_ax_role("toolbar"), "AXToolbar");
        assert_eq!(mac_ax_role("table"), "AXTable");
        assert_eq!(mac_ax_role("grid"), "AXTable");
        assert_eq!(mac_ax_role("row"), "AXRow");
        assert_eq!(mac_ax_role("cell"), "AXCell");
        assert_eq!(mac_ax_role("gridcell"), "AXCell");
        assert_eq!(mac_ax_role("columnheader"), "AXCell");
        assert_eq!(mac_ax_role("separator"), "AXSplitter");

        assert_eq!(mac_ax_role("dialog"), "AXGroup");
        assert_eq!(mac_ax_subrole("dialog"), Some("AXDialog"));
        assert_eq!(mac_ax_role("alertdialog"), "AXGroup");
        assert_eq!(mac_ax_subrole("alertdialog"), Some("AXDialog"));

        assert_eq!(mac_ax_role("navigation"), "AXGroup");
        assert_eq!(mac_ax_subrole("navigation"), Some("AXLandmarkNavigation"));
        assert_eq!(mac_ax_role("main"), "AXGroup");
        assert_eq!(mac_ax_subrole("main"), Some("AXLandmarkMain"));
        assert_eq!(mac_ax_role("banner"), "AXGroup");
        assert_eq!(mac_ax_subrole("banner"), Some("AXLandmarkBanner"));
        assert_eq!(mac_ax_role("contentinfo"), "AXGroup");
        assert_eq!(mac_ax_subrole("contentinfo"), Some("AXLandmarkContentInfo"));
        assert_eq!(mac_ax_role("region"), "AXGroup");
        assert_eq!(mac_ax_subrole("region"), Some("AXLandmarkRegion"));
        assert_eq!(mac_ax_role("complementary"), "AXGroup");
        assert_eq!(
            mac_ax_subrole("complementary"),
            Some("AXLandmarkComplementary")
        );
        assert_eq!(mac_ax_role("search"), "AXGroup");
        assert_eq!(mac_ax_subrole("search"), Some("AXLandmarkSearch"));
        assert_eq!(mac_ax_role("form"), "AXGroup");
        assert_eq!(mac_ax_subrole("form"), Some("AXLandmarkForm"));

        assert_eq!(mac_ax_role("status"), "AXGroup");
        assert_eq!(mac_ax_subrole("status"), Some("AXApplicationStatus"));
        assert_eq!(mac_ax_role("alert"), "AXGroup");
        assert_eq!(mac_ax_subrole("alert"), Some("AXApplicationAlert"));
        assert_eq!(mac_ax_role("log"), "AXGroup");
        assert_eq!(mac_ax_subrole("log"), Some("AXApplicationLog"));
        assert_eq!(mac_ax_subrole("tooltip"), Some("AXUserInterfaceTooltip"));
        assert_eq!(mac_ax_subrole("article"), Some("AXDocumentArticle"));
        assert_eq!(mac_ax_subrole("note"), Some("AXDocumentNote"));
    }

    #[test]
    fn is_meaningful_mac_node_elides_anonymous_generics_and_keeps_attributed_nodes() {
        let plain_generic = test_node(1, "generic");
        assert!(!is_meaningful_mac_node(&plain_generic));

        let mut with_test_id = test_node(2, "generic");
        with_test_id.test_id = "chat-shell".into();
        assert!(is_meaningful_mac_node(&with_test_id));

        let mut with_live = test_node(3, "generic");
        with_live.live_region = Some("polite");
        assert!(is_meaningful_mac_node(&with_live));

        let mut with_expanded = test_node(4, "generic");
        with_expanded.expanded = Some(false);
        assert!(is_meaningful_mac_node(&with_expanded));

        let mut with_pressed = test_node(5, "generic");
        with_pressed.pressed = Some(TriState::False);
        assert!(is_meaningful_mac_node(&with_pressed));

        let mut with_checked = test_node(6, "generic");
        with_checked.checked = Some(false);
        assert!(is_meaningful_mac_node(&with_checked));

        assert!(is_meaningful_mac_node(&test_node(7, "main")));
        assert!(is_meaningful_mac_node(&test_node(8, "status")));

        // The page is an anonymous wrapper until it scrolls: then a client scrolls it.
        let mut page = test_node(9, "generic");
        page.scrolls_y = true;
        assert!(is_meaningful_mac_node(&page));
        let mut carousel = test_node(10, "generic");
        carousel.scrolls_x = true;
        assert!(is_meaningful_mac_node(&carousel));
    }

    #[test]
    fn a_control_is_one_element_and_a_heading_lists_what_is_more_than_its_text() {
        let text = |key| {
            let mut node = test_node(key, "text");
            node.label = "Shipping".into();
            node
        };
        let mut button = test_node(1, "button");
        button.children.push(text(2));
        assert!(!lists_children(&button));
        // An option is static text in AX: the text in it is the option, not a second element.
        let mut option = test_node(13, "option");
        option.children.push(text(14));
        assert!(!lists_children(&option));

        let mut plain = test_node(3, "heading");
        plain.children.push(text(4));
        assert!(!lists_children(&plain), "a heading of text is one element");
        let mut wrapped = test_node(5, "heading");
        let mut span = test_node(6, "generic");
        span.children.push(text(7));
        wrapped.children.push(span);
        assert!(!lists_children(&wrapped), "text in a wrapper is still text");

        // An accordion's heading holds the button that opens its section, however deep.
        let mut section = test_node(8, "heading");
        section.children.push(button.clone());
        assert!(lists_children(&section));
        let mut deep = test_node(9, "heading");
        let mut wrapper = test_node(10, "generic");
        wrapper.children.push(button);
        deep.children.push(wrapper);
        assert!(lists_children(&deep));

        assert!(lists_children(&test_node(11, "main")));
        assert!(lists_children(&test_node(12, "generic")));
        for role in ["textbox", "checkbox", "switch", "radio", "tab", "slider", "spinbutton"] {
            assert!(!lists_children(&test_node(13, role)), "{role}");
        }
    }

    #[test]
    fn actions_are_press_menu_and_reveal_plus_the_steps_a_node_takes() {
        assert_eq!(
            mac_ax_action_names("button", false, false),
            ["AXPress", "AXShowMenu", "AXScrollToVisible"]
        );
        assert_eq!(
            mac_ax_action_names("slider", false, false),
            ["AXPress", "AXShowMenu", "AXIncrement", "AXDecrement", "AXScrollToVisible"]
        );
        assert_eq!(
            mac_ax_action_names("generic", false, true),
            ["AXPress", "AXShowMenu", "AXScrollUpByPage", "AXScrollDownByPage", "AXScrollToVisible"]
        );
        assert_eq!(
            mac_ax_action_names("list", true, false),
            ["AXPress", "AXShowMenu", "AXScrollLeftByPage", "AXScrollRightByPage", "AXScrollToVisible"]
        );
        assert_eq!(mac_ax_action_names("generic", true, true).len(), 7);

        assert_eq!(mac_scroll_action("AXScrollDownByPage"), Some("scrollDown"));
        assert_eq!(mac_scroll_action("AXScrollUpByPage"), Some("scrollUp"));
        assert_eq!(mac_scroll_action("AXScrollLeftByPage"), Some("scrollLeft"));
        assert_eq!(mac_scroll_action("AXScrollRightByPage"), Some("scrollRight"));
        assert_eq!(mac_scroll_action("AXScrollToVisible"), Some("scrollIntoView"));
        assert_eq!(mac_scroll_action("AXPress"), None);
        // Every scroll action a node lists is one the host knows.
        for name in mac_ax_action_names("generic", true, true) {
            assert_eq!(mac_scroll_action(name).is_some(), name.starts_with("AXScroll"), "{name}");
        }
    }

    #[test]
    fn a_toggle_button_stays_a_button_that_says_it_toggles_and_whether_it_is_on() {
        assert_eq!(mac_ax_role("button"), "AXButton");
        assert_eq!(mac_ax_subrole("button"), None);
        assert_eq!(mac_role_description("button", Some(TriState::False)), Some("toggle button"));
        assert_eq!(mac_role_description("button", Some(TriState::Mixed)), Some("toggle button"));
        assert_eq!(mac_role_description("button", None), None);
        assert_eq!(mac_role_description("checkbox", Some(TriState::True)), None);

        assert!(mac_ax_selected("button", false, Some(TriState::True)));
        assert!(!mac_ax_selected("button", false, Some(TriState::False)));
        assert!(!mac_ax_selected("button", false, Some(TriState::Mixed)));
        assert!(!mac_ax_selected("button", false, None));
        assert!(mac_ax_selected("tab", true, None));
        // Only a button's pressed state is its selection.
        assert!(!mac_ax_selected("generic", false, Some(TriState::True)));
        assert_eq!(
            resolve_ax_value("button", "Bold", "", 0, None, false, Some(TriState::True), None),
            AxValueKind::Int(1)
        );
    }

    #[test]
    fn the_label_is_the_name_else_the_text_an_element_only_shows() {
        let mut status = test_node(1, "status");
        assert_eq!(mac_label_and_value(&status), ("", ""));
        status.value = "2 of 4 shipped".into();
        assert_eq!(mac_label_and_value(&status), ("2 of 4 shipped", ""));
        status.label = "Progress".into();
        assert_eq!(mac_label_and_value(&status), ("Progress", "2 of 4 shipped"));

        let mut paragraph = test_node(2, "paragraph");
        paragraph.value = "Sprint 08".into();
        assert_eq!(mac_label_and_value(&paragraph), ("Sprint 08", ""));
        let mut generic = test_node(3, "generic");
        generic.value = "Drag the card".into();
        generic.test_id = "log".into();
        assert_eq!(mac_label_and_value(&generic), ("Drag the card", ""));

        // Static text and headings are read through AXValue.
        let mut text = test_node(4, "text");
        text.value = "Lisbon".into();
        assert_eq!(mac_label_and_value(&text), ("", "Lisbon"));
        let mut heading = test_node(5, "heading");
        heading.value = "Launch week".into();
        assert_eq!(mac_label_and_value(&heading), ("", "Launch week"));

        // What a control holds, and the state it is in, never becomes its name.
        for role in [
            "textbox", "searchbox", "combobox", "listbox", "checkbox", "switch", "radio", "slider",
            "spinbutton", "progressbar", "meter", "date", "time", "datetime", "color",
            "menuitemcheckbox", "menuitemradio",
        ] {
            let mut control = test_node(6, role);
            control.value = "4".into();
            assert_eq!(mac_label_and_value(&control), ("", "4"), "{role}");
        }
        let mut disclosure = test_node(7, "group");
        disclosure.value = "Details".into();
        disclosure.expanded = Some(false);
        assert_eq!(mac_label_and_value(&disclosure), ("", "Details"));
        let mut toggle = test_node(8, "generic");
        toggle.value = "on".into();
        toggle.pressed = Some(TriState::True);
        assert_eq!(mac_label_and_value(&toggle), ("", "on"));
        let mut gauge = test_node(9, "generic");
        gauge.value = "40%".into();
        gauge.range_now = Some(40.0);
        assert_eq!(mac_label_and_value(&gauge), ("", "40%"));
    }

    #[test]
    fn pure_value_action_range_and_coordinate_helpers_behave_consistently() {
        assert_eq!(
            resolve_ax_value("checkbox", "Agree", "", 0, Some(true), false, None, None),
            AxValueKind::Int(1)
        );
        assert_eq!(
            resolve_ax_value("checkbox", "Agree", "", 0, Some(false), true, None, None),
            AxValueKind::Int(2)
        );
        assert_eq!(
            resolve_ax_value("button", "Bold", "", 0, None, false, Some(TriState::Mixed), None),
            AxValueKind::Int(2)
        );
        assert_eq!(
            resolve_ax_value("slider", "Vol", "5.5", 0, None, false, None, None),
            AxValueKind::Float(5.5)
        );
        assert_eq!(step_range_value(Some(9.5), "", Some(0.0), Some(10.0), 1.0), "10");
        assert_eq!(step_range_value(Some(0.5), "", Some(0.0), Some(10.0), -1.0), "0");
        assert_eq!(press_action_for("button", Some(TriState::False)), "toggle");
        assert_eq!(press_action_for("button", None), "invoke");
        assert_eq!(announcement_priority("assertive"), 90);
        assert_eq!(announcement_priority("polite"), 50);
        assert_eq!(view_local_y(10.0, 20.0, 100.0, false), 70.0);
        assert_eq!(view_local_y(10.0, 20.0, 100.0, true), 10.0);
        assert_eq!(view_point_y_top_left(30.0, 100.0, false), 70.0);
        assert!(point_in_frame(
            10.0,
            15.0,
            Frame {
                x: 5.0,
                y: 10.0,
                w: 20.0,
                h: 10.0
            }
        ));
    }

    #[test]
    fn a_text_field_answers_the_text_attributes_in_utf16_units() {
        let mut node = test_node(1, "textbox");
        assert_eq!(
            AxTextField::of(&node),
            None,
            "no selection: not a text field"
        );

        node.value = "a😀b\ncd".to_owned();
        node.text_selection = Some((3, 6));
        let field = AxTextField::of(&node).unwrap();
        assert_eq!(field.length(), 7, "the emoji is two UTF-16 units");
        assert_eq!(field.selected_range(), (3, 3));
        assert_eq!(field.selected_text(), "b\nc");
        assert_eq!(field.insertion_line(), 0);

        node.text_selection = Some((7, 5));
        let field = AxTextField::of(&node).unwrap();
        assert_eq!(field.selected_range(), (5, 2), "a range is put in order");
        assert_eq!(field.insertion_line(), 1);

        node.text_selection = Some((40, 50));
        let field = AxTextField::of(&node).unwrap();
        assert_eq!(
            field.selected_range(),
            (7, 0),
            "a range past the text ends with it"
        );
        assert_eq!(field.selected_text(), "");
    }

    #[test]
    fn a_selection_a_client_sets_is_sent_as_start_and_end() {
        assert_eq!(selection_action_value(2, 3), "2,5");
        assert_eq!(selection_action_value(4, 0), "4,4");
        assert_eq!(
            selection_action_value(usize::MAX, 1),
            format!("{},{}", usize::MAX, usize::MAX)
        );
    }
}
