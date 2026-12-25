//! Native primitive IDs shared with hosts and generated Signal bindings.

use std::ffi::CStr;
use std::os::raw::c_char;

pub const KIND_TABLE_VERSION: u16 = 4;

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
    View = 0,
    Text = 1,
    Image = 2,
    ScrollView = 3,
    List = 4,
    TextInput = 5,
    Switch = 6,
    Slider = 7,
    ActivityIndicator = 8,
    Modal = 9,
    Svg = 10,
    WebView = 11,
    Custom = 12,
    Root = 13,
}

pub const TAG_NAMES_C: &[&CStr] = &[
    c"View",
    c"Text",
    c"Image",
    c"ScrollView",
    c"List",
    c"TextInput",
    c"Switch",
    c"Slider",
    c"ActivityIndicator",
    c"Modal",
    c"Svg",
    c"WebView",
    c"Custom",
    c"Root",
];

pub const TAG_COUNT: u32 = TAG_NAMES_C.len() as u32;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TagDefaults {
    pub display: u8,
    pub box_sizing: u8,      // 0=content-box (CSS initial), 1=border-box (View UA)
    pub flex_direction: u8,  // 0=row, 1=column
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
            Tag::View => "bake-container",
            Tag::Root => "bake-root",
            Tag::Text => "bake-text",
            Tag::ScrollView => "bake-scroll",
            Tag::List => "bake-list",
            Tag::Image => "img",
            Tag::TextInput | Tag::Switch | Tag::Slider => "input",
            Tag::ActivityIndicator => "bake-spinner",
            Tag::Modal => "bake-modal",
            Tag::Svg => "svg",
            Tag::WebView => "bake-webview",
            Tag::Custom => "bake-custom",
        }
    }

    pub fn host_view_kind(self) -> u32 {
        match self {
            Tag::View | Tag::Root => VIEW_KIND_VIEW,
            Tag::Text => VIEW_KIND_TEXT,
            Tag::ScrollView => VIEW_KIND_SCROLL,
            Tag::List => VIEW_KIND_LIST,
            Tag::Image => VIEW_KIND_IMAGE,
            Tag::Svg => VIEW_KIND_SVG,
            Tag::TextInput => VIEW_KIND_INPUT,
            Tag::ActivityIndicator | Tag::Switch | Tag::Slider => VIEW_KIND_CONTROL,
            Tag::Custom | Tag::WebView => VIEW_KIND_CUSTOM,
            Tag::Modal => VIEW_KIND_MODAL,
        }
    }

    pub fn is_text_host(self) -> bool {
        self == Tag::Text
    }

    pub fn is_scroll_or_list(self) -> bool {
        matches!(self, Tag::ScrollView | Tag::List)
    }

    pub fn defaults(self) -> TagDefaults {
        TagDefaults {
            display: match self {
                Tag::Text => DISPLAY_BLOCK,
                Tag::Image => DISPLAY_INLINE_BLOCK,
                _ => DISPLAY_FLEX,
            },
            box_sizing: 1,
            flex_direction: 1,
        }
    }
}

pub fn tag_name_cstr(tag: u32) -> *const c_char {
    TAG_NAMES_C
        .get(tag as usize)
        .map(|s| s.as_ptr())
        .unwrap_or(std::ptr::null())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A selector of the user-agent sheet for an element that no tag has is a rule for nothing.
    #[test]
    fn every_element_of_the_user_agent_sheet_exists() {
        let live: Vec<_> = (0..TAG_COUNT).filter_map(Tag::from_u32).map(Tag::css_tag_name).collect();
        let mut named = bake_css::USER_AGENT_CSS
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
            .filter(|word| word.starts_with("bake-"))
            .peekable();
        assert!(named.peek().is_some());
        assert_eq!(named.find(|name| !live.contains(name)), None);
    }
}
