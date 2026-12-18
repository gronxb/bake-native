//! ARIA roles and tri-state accessibility values.

use crate::controls::ControlKind;
use crate::node::Node;
use crate::tags::Tag;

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
                | Tag::S
                | Tag::Strike
                | Tag::Del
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
            Tag::Text
            | Tag::Span
            | Tag::Label
            | Tag::Strong
            | Tag::B
            | Tag::Em
            | Tag::Code
            | Tag::Small
            | Tag::S
            | Tag::Strike
            | Tag::Del => Self::Text,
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

/// WAI-ARIA roles whose accessible name comes ONLY from author attributes (`aria-label` /
/// `aria-labelledby`), NOT from their own text content (matching Chromium CDP AXTree).
pub(super) fn role_name_from_author_only(role: AxRole) -> bool {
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

/// Implicit HTML heading level for `<h1>`..`<h6>`, or `0` for all other tags.
pub(super) fn heading_level_for_tag(tag: Tag) -> u8 {
    match tag {
        Tag::H1 => 1,
        Tag::H2 => 2,
        Tag::H3 => 3,
        Tag::H4 => 4,
        Tag::H5 => 5,
        Tag::H6 => 6,
        _ => 0,
    }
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
            assert_eq!(expected.aria_name(), aria, "round-trip {aria}");
        }
        assert_eq!(AxRole::from_aria_role("marquee"), None);
    }

    #[test]
    fn aria_role_aliases_and_presentation_map_correctly() {
        assert_eq!(AxRole::from_aria_role("header"), Some(AxRole::Heading));
        assert_eq!(AxRole::from_aria_role("image"), Some(AxRole::Image));
        assert_eq!(AxRole::from_aria_role("adjustable"), Some(AxRole::Slider));
        assert_eq!(AxRole::from_aria_role("rowheader"), Some(AxRole::ColumnHeader));
        assert_eq!(AxRole::from_aria_role("none"), Some(AxRole::Generic));
        assert_eq!(AxRole::from_aria_role("presentation"), Some(AxRole::Generic));
        assert_eq!(AxRole::ScrollView.aria_name(), "generic");
    }

    #[test]
    fn tristate_parses_and_formats_all_variants() {
        assert_eq!(TriState::from_aria("true"), Some(TriState::True));
        assert_eq!(TriState::from_aria("1"), Some(TriState::True));
        assert_eq!(TriState::from_aria("false"), Some(TriState::False));
        assert_eq!(TriState::from_aria("0"), Some(TriState::False));
        assert_eq!(TriState::from_aria("mixed"), Some(TriState::Mixed));
        assert_eq!(TriState::from_aria("bogus"), None);

        assert_eq!(TriState::True.as_str(), "true");
        assert_eq!(TriState::False.as_str(), "false");
        assert_eq!(TriState::Mixed.as_str(), "mixed");
    }

    #[test]
    fn heading_levels_and_author_only_roles() {
        assert_eq!(heading_level_for_tag(Tag::H1), 1);
        assert_eq!(heading_level_for_tag(Tag::H6), 6);
        assert_eq!(heading_level_for_tag(Tag::Div), 0);

        assert!(role_name_from_author_only(AxRole::Paragraph));
        assert!(role_name_from_author_only(AxRole::Region));
        assert!(role_name_from_author_only(AxRole::Row));
        assert!(!role_name_from_author_only(AxRole::Button));
        assert!(!role_name_from_author_only(AxRole::Heading));
        assert!(!role_name_from_author_only(AxRole::GridCell));
    }

    #[test]
    fn tag_role_mapping_covers_landmarks_and_widgets() {
        assert_eq!(AxRole::from_tag(Tag::Button), AxRole::Button);
        assert_eq!(AxRole::from_tag(Tag::Summary), AxRole::Button);
        assert_eq!(AxRole::from_tag(Tag::Details), AxRole::Group);
        assert_eq!(AxRole::from_tag(Tag::Nav), AxRole::Navigation);
        assert_eq!(AxRole::from_tag(Tag::Header), AxRole::Banner);
        assert_eq!(AxRole::from_tag(Tag::Footer), AxRole::ContentInfo);
        assert_eq!(AxRole::from_tag(Tag::Hr), AxRole::Separator);
        assert_eq!(AxRole::from_tag(Tag::Div), AxRole::Generic);
    }
}
