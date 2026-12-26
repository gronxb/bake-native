//! FFI-safe (`#[repr(C)]`, `#[repr(u8)]`) control, custom, list, a11y, text-measure, HTTP, and module payloads.

use crate::types::utf8_from_raw;

/// Discriminator for native form / modal control updates.
#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum ControlKind {
    #[default]
    None = 0,
    TextInput = 1,
    Switch = 2,
    Slider = 3,
    ActivityIndicator = 4,
    Modal = 5,
}

impl ControlKind {
    #[inline]
    pub const fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::None),
            1 => Some(Self::TextInput),
            2 => Some(Self::Switch),
            3 => Some(Self::Slider),
            4 => Some(Self::ActivityIndicator),
            5 => Some(Self::Modal),
            _ => None,
        }
    }
}

/// Unified control property patch for text inputs, switches, sliders, spinners, and modals.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ControlPatch {
    pub kind: ControlKind,
    pub value_ptr: *const u8,
    pub value_len: usize,
    pub placeholder_ptr: *const u8,
    pub placeholder_len: usize,
    pub placeholder_argb: u32,
    pub checked: u8,
    pub disabled: u8,
    pub read_only: u8,
    pub secure: u8,
    pub multiline: u8,
    pub numeric_value: f64,
    pub min: f64,
    pub max: f64,
    pub step: f64,
}

impl Default for ControlPatch {
    fn default() -> Self {
        Self {
            kind: ControlKind::None,
            value_ptr: std::ptr::null(),
            value_len: 0,
            placeholder_ptr: std::ptr::null(),
            placeholder_len: 0,
            placeholder_argb: 0,
            checked: 0,
            disabled: 0,
            read_only: 0,
            secure: 0,
            multiline: 0,
            numeric_value: 0.0,
            min: 0.0,
            max: 1.0,
            step: 0.0,
        }
    }
}

impl ControlPatch {
    /// # Safety
    /// `value_ptr` must be valid for `value_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn value_str(&self) -> &str {
        unsafe { utf8_from_raw(self.value_ptr, self.value_len) }
    }

    /// # Safety
    /// `placeholder_ptr` must be valid for `placeholder_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn placeholder_str(&self) -> &str {
        unsafe { utf8_from_raw(self.placeholder_ptr, self.placeholder_len) }
    }
}

/// Payload for `HostNodeKind::Custom` / `Svg` / `WebView` host views.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CustomPayload {
    pub custom_type_id: u32,
    pub utf8_ptr: *const u8,
    pub utf8_len: usize,
    pub floats_ptr: *const f32,
    pub floats_len: usize,
    pub accent_argb: u32,
}

impl Default for CustomPayload {
    fn default() -> Self {
        Self {
            custom_type_id: 0,
            utf8_ptr: std::ptr::null(),
            utf8_len: 0,
            floats_ptr: std::ptr::null(),
            floats_len: 0,
            accent_argb: 0,
        }
    }
}

impl CustomPayload {
    /// # Safety
    /// `utf8_ptr` must be valid for `utf8_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn utf8_str(&self) -> &str {
        unsafe { utf8_from_raw(self.utf8_ptr, self.utf8_len) }
    }

    /// # Safety
    /// A nonempty buffer must be aligned and contain `floats_len` initialized
    /// floats in one allocation, readable and immutable for the borrow.
    /// The slice cannot outlive the synchronous host call.
    #[inline]
    pub unsafe fn floats(&self) -> &[f32] {
        if self.floats_len == 0 || self.floats_ptr.is_null() {
            return &[];
        }
        unsafe { std::slice::from_raw_parts(self.floats_ptr, self.floats_len) }
    }
}

/// Configuration for a native recycled list view.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct ListConfig {
    pub item_count: u32,
    pub item_height: f32,
    pub horizontal: u8,
    pub flags: u32,
    /// Top, right, bottom, left, resolved to px. The rows lie inside the padding, and it scrolls with them.
    pub padding: [f32; 4],
    /// The same sides. The border stays around the scrollport, so it is no part of what scrolls.
    pub border: [f32; 4],
}

/// Resolved accessibility metadata for a native view.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedA11y {
    pub role: u8,
    pub heading_level: u8,
    pub flags: u32,
    pub label_ptr: *const u8,
    pub label_len: usize,
    pub value_ptr: *const u8,
    pub value_len: usize,
    pub test_id_ptr: *const u8,
    pub test_id_len: usize,
    pub hint_ptr: *const u8,
    pub hint_len: usize,
}

impl Default for ResolvedA11y {
    fn default() -> Self {
        Self {
            role: 0,
            heading_level: 0,
            flags: 0,
            label_ptr: std::ptr::null(),
            label_len: 0,
            value_ptr: std::ptr::null(),
            value_len: 0,
            test_id_ptr: std::ptr::null(),
            test_id_len: 0,
            hint_ptr: std::ptr::null(),
            hint_len: 0,
        }
    }
}

impl ResolvedA11y {
    /// # Safety
    /// `label_ptr` must be valid for `label_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn label_str(&self) -> &str {
        unsafe { utf8_from_raw(self.label_ptr, self.label_len) }
    }

    /// # Safety
    /// `value_ptr` must be valid for `value_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn value_str(&self) -> &str {
        unsafe { utf8_from_raw(self.value_ptr, self.value_len) }
    }

    /// # Safety
    /// `test_id_ptr` must be valid for `test_id_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn test_id_str(&self) -> &str {
        unsafe { utf8_from_raw(self.test_id_ptr, self.test_id_len) }
    }

    /// # Safety
    /// `hint_ptr` must be valid for `hint_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn hint_str(&self) -> &str {
        unsafe { utf8_from_raw(self.hint_ptr, self.hint_len) }
    }
}

/// Request to measure text using the host's native typography engine.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TextMeasureReq {
    pub text_ptr: *const u8,
    pub text_len: usize,
    pub font_family_ptr: *const u8,
    pub font_family_len: usize,
    pub font_size: f32,
    pub weight: u16,
    pub italic: u8,
    pub max_lines: u8,
    pub max_width: f32,
    pub letter_spacing: f32,
    pub line_height: f32,
}

impl Default for TextMeasureReq {
    fn default() -> Self {
        Self {
            text_ptr: std::ptr::null(),
            text_len: 0,
            font_family_ptr: std::ptr::null(),
            font_family_len: 0,
            font_size: 16.0,
            weight: 400,
            italic: 0,
            max_lines: 0,
            max_width: f32::INFINITY,
            letter_spacing: 0.0,
            line_height: 0.0,
        }
    }
}

impl TextMeasureReq {
    /// # Safety
    /// `text_ptr` must be valid for `text_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn text_str(&self) -> &str {
        unsafe { utf8_from_raw(self.text_ptr, self.text_len) }
    }

    /// # Safety
    /// `font_family_ptr` must be valid for `font_family_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn font_family_str(&self) -> &str {
        unsafe { utf8_from_raw(self.font_family_ptr, self.font_family_len) }
    }
}

/// Outbound HTTP request dispatched to the platform networking stack.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HttpReq {
    pub request_id: u64,
    pub method_ptr: *const u8,
    pub method_len: usize,
    pub url_ptr: *const u8,
    pub url_len: usize,
    pub headers_json_ptr: *const u8,
    pub headers_json_len: usize,
    pub body_ptr: *const u8,
    pub body_len: usize,
    pub timeout_ms: u32,
    pub allow_http: u8,
}

impl Default for HttpReq {
    fn default() -> Self {
        Self {
            request_id: 0,
            method_ptr: std::ptr::null(),
            method_len: 0,
            url_ptr: std::ptr::null(),
            url_len: 0,
            headers_json_ptr: std::ptr::null(),
            headers_json_len: 0,
            body_ptr: std::ptr::null(),
            body_len: 0,
            timeout_ms: 0,
            allow_http: 0,
        }
    }
}

impl HttpReq {
    /// # Safety
    /// `method_ptr` must be valid for `method_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn method_str(&self) -> &str {
        unsafe { utf8_from_raw(self.method_ptr, self.method_len) }
    }

    /// # Safety
    /// `url_ptr` must be valid for `url_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn url_str(&self) -> &str {
        unsafe { utf8_from_raw(self.url_ptr, self.url_len) }
    }

    /// # Safety
    /// `headers_json_ptr` must be valid for `headers_json_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn headers_json_str(&self) -> &str {
        unsafe { utf8_from_raw(self.headers_json_ptr, self.headers_json_len) }
    }

    /// # Safety
    /// A nonempty body must contain `body_len` initialized bytes in one
    /// allocation, readable and immutable for the borrow. Copy the bytes
    /// before returning if the request continues asynchronously.
    #[inline]
    pub unsafe fn body_bytes(&self) -> &[u8] {
        if self.body_len == 0 || self.body_ptr.is_null() {
            return &[];
        }
        unsafe { std::slice::from_raw_parts(self.body_ptr, self.body_len) }
    }
}

/// Async native module invocation forwarded to the host platform.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ModuleCall {
    pub call_id: u64,
    pub module_ptr: *const u8,
    pub module_len: usize,
    pub method_ptr: *const u8,
    pub method_len: usize,
    pub args_json_ptr: *const u8,
    pub args_json_len: usize,
}

impl Default for ModuleCall {
    fn default() -> Self {
        Self {
            call_id: 0,
            module_ptr: std::ptr::null(),
            module_len: 0,
            method_ptr: std::ptr::null(),
            method_len: 0,
            args_json_ptr: std::ptr::null(),
            args_json_len: 0,
        }
    }
}

impl ModuleCall {
    /// # Safety
    /// `module_ptr` must be valid for `module_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn module_str(&self) -> &str {
        unsafe { utf8_from_raw(self.module_ptr, self.module_len) }
    }

    /// # Safety
    /// `method_ptr` must be valid for `method_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn method_str(&self) -> &str {
        unsafe { utf8_from_raw(self.method_ptr, self.method_len) }
    }

    /// # Safety
    /// `args_json_ptr` must be valid for `args_json_len` UTF-8 bytes for the lifetime of `&self`.
    #[inline]
    pub unsafe fn args_json_str(&self) -> &str {
        unsafe { utf8_from_raw(self.args_json_ptr, self.args_json_len) }
    }
}
