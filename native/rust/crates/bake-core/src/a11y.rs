//! Semantic accessibility (a11y) tree model for BakeNative.
//! Maps DOM/RN nodes and ARIA/accessibility attributes onto a lightweight platform-neutral
//! tree consumable by VoiceOver, TalkBack, UIA, GPUI accessibility, and `bake inspect a11y`.

mod inline;
mod json;
pub use inline::inline_accessibility;
pub(crate) mod name;
pub(crate) mod reach;
mod role;
mod snapshot;
mod text_value;

pub use name::{
    collect_descendant_text, effective_role, is_labelable, labelled_control, named_by_another,
    names_another,
};
pub use role::{AxRole, TriState};
pub(crate) use snapshot::{applied_a11y, named_by_content, shown_text_is_name};
pub use snapshot::{build_a11y_snapshot, compute_applied_a11y, AxNodeSnapshot};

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
    /// The error an invalid field names (`aria-errormessage`), for hosts that show it apart.
    pub error: String,
}

impl AppliedA11y {
    pub fn is_trivial(&self) -> bool {
        self.role == AxRole::Generic as u8
            && self.heading_level == 0
            && self.flags == 0
            && self.label.is_empty()
            && self.value.is_empty()
            && self.test_id.is_empty()
            && self.error.is_empty()
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct A11yProps {
    pub role_override: Option<AxRole>,
    pub label: Option<Box<str>>,
    pub labelled_by: Option<Box<str>>,
    pub hint: Option<Box<str>>,
    pub described_by: Option<Box<str>>,
    /// `aria-errormessage`: the ids of the elements that say why the value is invalid.
    pub error_message: Option<Box<str>>,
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

impl A11yProps {
    /// Whether the app wrote the role `none`.
    pub fn has_role_none(&self) -> bool {
        self.role_override == Some(AxRole::Generic)
    }
}
