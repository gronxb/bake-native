//! Element vocabulary table for BakeNative:
//! React Native built-ins + Web HTML elements + Platform/Custom views on one mutable Node model.
//! The JS table is generated from this file by tools/signal-schema.ts.

use std::ffi::CStr;
use std::os::raw::c_char;

pub const KIND_TABLE_VERSION: u16 = 3;

/// Host view kinds passed to `bake_host.create_view`.
pub const VIEW_KIND_VIEW: u32 = 0;
pub const VIEW_KIND_TEXT: u32 = 1;
pub const VIEW_KIND_SCROLL: u32 = 2;
pub const VIEW_KIND_LIST: u32 = 3;
pub const VIEW_KIND_IMAGE: u32 = 4;
pub const VIEW_KIND_SVG: u32 = 5;
pub const VIEW_KIND_INPUT: u32 = 6;
pub const VIEW_KIND_TEXTAREA: u32 = 7;
pub const VIEW_KIND_CONTROL: u32 = 8;
pub const VIEW_KIND_CUSTOM: u32 = 9;
pub const VIEW_KIND_HEADER: u32 = 10;
pub const VIEW_KIND_TABBAR: u32 = 11;
pub const VIEW_KIND_MODAL: u32 = 12;
pub const VIEW_KIND_VIDEO: u32 = 13;

/// Display mode codes matching `StyleKey::Display`.
pub const DISPLAY_FLEX: u8 = 0;
pub const DISPLAY_BLOCK: u8 = 1;
pub const DISPLAY_GRID: u8 = 2;
pub const DISPLAY_NONE: u8 = 3;
pub const DISPLAY_INLINE: u8 = 4;
pub const DISPLAY_INLINE_BLOCK: u8 = 5;
pub const DISPLAY_INLINE_FLEX: u8 = 6;
pub const DISPLAY_CONTENTS: u8 = 7;

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Tag {
    // --- React Native built-ins (RN defaults: display: flex, flexDirection: column, boxSizing: border-box) ---
    View = 0,
    Text = 1,
    Pressable = 2,
    ScrollView = 3,
    List = 4,
    Image = 5,
    TextInput = 6,
    SafeAreaView = 7,
    ActivityIndicator = 8,
    Switch = 9,
    Modal = 10,

    // --- Web HTML block/container elements (CSS UA defaults) ---
    Div = 11,
    Section = 12,
    Header = 13,
    Nav = 14,
    Main = 15,
    Article = 16,
    Aside = 17,
    Footer = 18,
    Ul = 19,
    Ol = 20,
    Li = 21,
    Form = 22,
    Fieldset = 23,
    Figure = 24,
    Figcaption = 25,
    Blockquote = 26,
    Details = 27,
    Summary = 28,
    Dialog = 29,
    Hr = 30,
    Table = 31,
    Thead = 32,
    Tbody = 33,
    Tr = 34,
    Th = 35,
    Td = 36,

    // --- Web HTML text/inline elements ---
    Span = 37,
    P = 38,
    H1 = 39,
    H2 = 40,
    H3 = 41,
    H4 = 42,
    H5 = 43,
    H6 = 44,
    Label = 45,
    A = 46,
    Strong = 47,
    Em = 48,
    Code = 49,
    Pre = 50,
    Small = 51,
    Br = 52,

    // --- Web interactive / form / media elements ---
    Button = 53,
    Input = 54,
    Textarea = 55,
    Select = 56,
    Option = 57,
    Progress = 58,
    Meter = 59,
    Img = 60,
    Svg = 61,
    Video = 62,
    Canvas = 63,

    // --- Platform chrome & extensible CustomView ---
    Custom = 64,
    Chart = 65,
    NativeHeader = 66,
    NativeTabBar = 67,
    SwiftUi = 68,
    Portal = 69,

    // --- Appended after the platform tags (ids are stable) ---
    Legend = 70,
    Tfoot = 71,
    Caption = 72,
    Kbd = 73,
    B = 74,
    S = 75,
    Strike = 76,
    Del = 77,
}

pub const TAG_NAMES_C: &[&CStr] = &[
    // RN built-ins (0..10)
    c"View",
    c"Text",
    c"Pressable",
    c"ScrollView",
    c"List",
    c"Image",
    c"TextInput",
    c"SafeAreaView",
    c"ActivityIndicator",
    c"Switch",
    c"Modal",
    // Web block/container (11..36)
    c"div",
    c"section",
    c"header",
    c"nav",
    c"main",
    c"article",
    c"aside",
    c"footer",
    c"ul",
    c"ol",
    c"li",
    c"form",
    c"fieldset",
    c"figure",
    c"figcaption",
    c"blockquote",
    c"details",
    c"summary",
    c"dialog",
    c"hr",
    c"table",
    c"thead",
    c"tbody",
    c"tr",
    c"th",
    c"td",
    // Web text/inline (37..52)
    c"span",
    c"p",
    c"h1",
    c"h2",
    c"h3",
    c"h4",
    c"h5",
    c"h6",
    c"label",
    c"a",
    c"strong",
    c"em",
    c"code",
    c"pre",
    c"small",
    c"br",
    // Web interactive/media (53..63)
    c"button",
    c"input",
    c"textarea",
    c"select",
    c"option",
    c"progress",
    c"meter",
    c"img",
    c"svg",
    c"video",
    c"canvas",
    // Platform & CustomView (64..69)
    c"Custom",
    c"Chart",
    c"NativeHeader",
    c"NativeTabBar",
    c"SwiftUi",
    c"Portal",
    // Appended web elements (70..)
    c"legend",
    c"tfoot",
    c"caption",
    c"kbd",
    c"b",
    c"s",
    c"strike",
    c"del",
];

pub const TAG_COUNT: u32 = TAG_NAMES_C.len() as u32;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TagDefaults {
    pub display: u8,
    pub box_sizing: u8,      // 0=content-box (CSS default), 1=border-box (RN default)
    pub flex_direction: u8,  // 0=row, 1=column
    pub align_items: u8,     // 0=stretch, 1=flex-start, 2=flex-end, 3=center
    pub justify_content: u8, // 0=flex-start, 2=center
    pub margin_top: f32,
    pub margin_bottom: f32,
    pub padding_left: f32,
    pub font_size: Option<f32>,
    pub font_weight: Option<u16>,
    pub font_style_italic: bool,
    pub text_decoration: u8,
    pub is_rn_primitive: bool,
}

impl Tag {
    pub fn from_u32(raw: u32) -> Option<Self> {
        if raw < TAG_COUNT {
            // SAFETY: Tag is repr(u8) with contiguous discriminants 0..TAG_COUNT.
            Some(unsafe { std::mem::transmute::<u8, Tag>(raw as u8) })
        } else {
            None
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        for (i, cstr) in TAG_NAMES_C.iter().enumerate() {
            if cstr.to_str().ok() == Some(name) {
                return Self::from_u32(i as u32);
            }
        }
        None
    }

    /// Lowercase CSS tag name used by `bake-css` selector matching.
    pub fn css_tag_name(self) -> &'static str {
        match self {
            Tag::View | Tag::SafeAreaView => "bake-container",
            Tag::Text => "bake-text",
            Tag::Pressable => "button",
            Tag::ScrollView => "bake-scroll",
            Tag::List => "bake-list",
            Tag::Image => "img",
            Tag::TextInput => "input",
            Tag::ActivityIndicator => "bake-spinner",
            Tag::Switch => "input",
            Tag::Modal => "bake-modal",
            Tag::Custom => "bake-custom",
            Tag::Chart => "bake-chart",
            Tag::NativeHeader => "bake-header",
            Tag::NativeTabBar => "bake-tabbar",
            Tag::SwiftUi => "bake-swiftui",
            Tag::Portal => "bake-portal",
            other => TAG_NAMES_C[other as usize].to_str().unwrap_or("div"),
        }
    }

    pub fn is_rn_primitive(self) -> bool {
        matches!(
            self,
            Tag::View
                | Tag::Text
                | Tag::Pressable
                | Tag::ScrollView
                | Tag::List
                | Tag::Image
                | Tag::TextInput
                | Tag::SafeAreaView
                | Tag::ActivityIndicator
                | Tag::Switch
                | Tag::Modal
                | Tag::Chart
        )
    }

    pub fn host_view_kind(self) -> u32 {
        match self {
            Tag::View
            | Tag::Pressable
            | Tag::SafeAreaView
            | Tag::Div
            | Tag::Section
            | Tag::Header
            | Tag::Nav
            | Tag::Main
            | Tag::Article
            | Tag::Aside
            | Tag::Footer
            | Tag::Ul
            | Tag::Ol
            | Tag::Li
            | Tag::Form
            | Tag::Fieldset
            | Tag::Figure
            | Tag::Figcaption
            | Tag::Blockquote
            | Tag::Details
            | Tag::Summary
            | Tag::Hr
            | Tag::Table
            | Tag::Thead
            | Tag::Tbody
            | Tag::Tr
            | Tag::Th
            | Tag::Td
            | Tag::Button
            | Tag::Option
            | Tag::Portal
            | Tag::Legend
            | Tag::Tfoot
            | Tag::Caption => VIEW_KIND_VIEW,

            Tag::Text
            | Tag::Span
            | Tag::P
            | Tag::H1
            | Tag::H2
            | Tag::H3
            | Tag::H4
            | Tag::H5
            | Tag::H6
            | Tag::Label
            | Tag::A
            | Tag::Strong
            | Tag::B
            | Tag::Em
            | Tag::Code
            | Tag::Kbd
            | Tag::Pre
            | Tag::Small
            | Tag::S
            | Tag::Strike
            | Tag::Del
            | Tag::Br => VIEW_KIND_TEXT,

            Tag::ScrollView => VIEW_KIND_SCROLL,
            Tag::List => VIEW_KIND_LIST,
            Tag::Image | Tag::Img => VIEW_KIND_IMAGE,
            Tag::Svg => VIEW_KIND_SVG,
            Tag::TextInput | Tag::Input => VIEW_KIND_INPUT,
            Tag::Textarea => VIEW_KIND_TEXTAREA,
            Tag::ActivityIndicator | Tag::Switch | Tag::Select | Tag::Progress | Tag::Meter => {
                VIEW_KIND_CONTROL
            }
            Tag::Custom | Tag::Chart | Tag::Canvas | Tag::SwiftUi => VIEW_KIND_CUSTOM,
            Tag::NativeHeader => VIEW_KIND_HEADER,
            Tag::NativeTabBar => VIEW_KIND_TABBAR,
            Tag::Modal | Tag::Dialog => VIEW_KIND_MODAL,
            Tag::Video => VIEW_KIND_VIDEO,
        }
    }

    pub fn is_text_host(self) -> bool {
        self.host_view_kind() == VIEW_KIND_TEXT
    }

    pub fn is_scroll_or_list(self) -> bool {
        matches!(self.host_view_kind(), VIEW_KIND_SCROLL | VIEW_KIND_LIST)
    }

    pub fn defaults(self) -> TagDefaults {
        // React Native layout defaults: display: flex, flexDirection: column, boxSizing: border-box.
        let base_rn = TagDefaults {
            display: DISPLAY_FLEX,
            box_sizing: 1, // border-box
            flex_direction: 1, // column
            align_items: 0,    // stretch
            justify_content: 0,
            margin_top: 0.0,
            margin_bottom: 0.0,
            padding_left: 0.0,
            font_size: None,
            font_weight: None,
            font_style_italic: false,
            text_decoration: 0,
            is_rn_primitive: true,
        };
        // Web CSS block defaults: display: block, flexDirection: row (when switched to flex), content-box.
        let base_block = TagDefaults {
            display: DISPLAY_BLOCK,
            box_sizing: 0, // content-box
            flex_direction: 0, // row
            align_items: 0,
            justify_content: 0,
            margin_top: 0.0,
            margin_bottom: 0.0,
            padding_left: 0.0,
            font_size: None,
            font_weight: None,
            font_style_italic: false,
            text_decoration: 0,
            is_rn_primitive: false,
        };

        match self {
            Tag::View
            | Tag::Text
            | Tag::Pressable
            | Tag::ScrollView
            | Tag::List
            | Tag::Image
            | Tag::TextInput
            | Tag::SafeAreaView
            | Tag::ActivityIndicator
            | Tag::Switch
            | Tag::Modal
            | Tag::Chart => base_rn,

            Tag::Div
            | Tag::Section
            | Tag::Header
            | Tag::Nav
            | Tag::Main
            | Tag::Article
            | Tag::Aside
            | Tag::Footer
            | Tag::Li
            | Tag::Form
            | Tag::Fieldset
            | Tag::Legend
            | Tag::Tfoot
            | Tag::Caption
            | Tag::Figure
            | Tag::Figcaption
            | Tag::Details
            | Tag::Summary
            | Tag::Dialog
            | Tag::Hr
            | Tag::Table
            | Tag::Thead
            | Tag::Tbody
            | Tag::Tr
            | Tag::Th
            | Tag::Td
            | Tag::Custom
            | Tag::NativeHeader
            | Tag::NativeTabBar
            | Tag::SwiftUi
            | Tag::Portal
            | Tag::Img
            | Tag::Svg
            | Tag::Video
            | Tag::Canvas
            | Tag::Input
            | Tag::Textarea
            | Tag::Select
            | Tag::Option
            | Tag::Progress
            | Tag::Meter => base_block,

            Tag::Ul | Tag::Ol => TagDefaults {
                margin_top: 16.0,
                margin_bottom: 16.0,
                padding_left: 40.0,
                ..base_block
            },
            Tag::Blockquote => TagDefaults {
                margin_top: 16.0,
                margin_bottom: 16.0,
                padding_left: 40.0,
                ..base_block
            },
            Tag::P | Tag::Pre => TagDefaults {
                margin_top: 16.0,
                margin_bottom: 16.0,
                ..base_block
            },
            Tag::Span | Tag::Label | Tag::A | Tag::Code | Tag::Kbd | Tag::Br => base_block,
            Tag::Strong | Tag::B => TagDefaults {
                font_weight: Some(700),
                ..base_block
            },
            Tag::Em => TagDefaults {
                font_style_italic: true,
                ..base_block
            },
            Tag::Small => TagDefaults {
                font_size: Some(13.333),
                ..base_block
            },
            Tag::S | Tag::Strike | Tag::Del => TagDefaults {
                text_decoration: 2,
                ..base_block
            },
            Tag::H1 => TagDefaults {
                margin_top: 21.44,
                margin_bottom: 21.44,
                font_size: Some(32.0),
                font_weight: Some(700),
                ..base_block
            },
            Tag::H2 => TagDefaults {
                margin_top: 19.92,
                margin_bottom: 19.92,
                font_size: Some(24.0),
                font_weight: Some(700),
                ..base_block
            },
            Tag::H3 => TagDefaults {
                margin_top: 18.72,
                margin_bottom: 18.72,
                font_size: Some(18.72),
                font_weight: Some(700),
                ..base_block
            },
            Tag::H4 => TagDefaults {
                margin_top: 21.28,
                margin_bottom: 21.28,
                font_size: Some(16.0),
                font_weight: Some(700),
                ..base_block
            },
            Tag::H5 => TagDefaults {
                margin_top: 22.17,
                margin_bottom: 22.17,
                font_size: Some(13.28),
                font_weight: Some(700),
                ..base_block
            },
            Tag::H6 => TagDefaults {
                margin_top: 24.97,
                margin_bottom: 24.97,
                font_size: Some(10.72),
                font_weight: Some(700),
                ..base_block
            },
            Tag::Button => TagDefaults {
                display: DISPLAY_FLEX,
                flex_direction: 0,
                align_items: 3,     // center
                justify_content: 2, // center
                ..base_block
            },
        }
    }
}

pub fn tag_name_cstr(tag: u32) -> *const c_char {
    TAG_NAMES_C
        .get(tag as usize)
        .map(|s| s.as_ptr())
        .unwrap_or(std::ptr::null())
}
