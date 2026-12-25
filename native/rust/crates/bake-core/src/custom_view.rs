//! Extensible CustomView(type_id) registry for BakeNative.
//! Handles charts, video, SVG, controls, SwiftUI, and app-registered custom native views
//! without hardcoding app-specific hacks into the core.

use std::collections::HashMap;

pub type CustomViewTypeId = u32;

/// Reserved well-known CustomView type IDs (1..99).
/// Dynamic app-registered CustomViews are assigned IDs >= 100.
pub const CUSTOM_TYPE_NONE: CustomViewTypeId = 0;
pub const CUSTOM_TYPE_CHART: CustomViewTypeId = 1;
pub const CUSTOM_TYPE_VIDEO: CustomViewTypeId = 2;
pub const CUSTOM_TYPE_SVG: CustomViewTypeId = 3;
pub const CUSTOM_TYPE_CONTROL: CustomViewTypeId = 4;
pub const CUSTOM_TYPE_SWIFTUI: CustomViewTypeId = 5;
pub const CUSTOM_TYPE_CANVAS: CustomViewTypeId = 6;
/// Not a view type: the type a select's payload goes to the host with when its box is the
/// author's (`appearance: none` or author paint), so the host draws its label as plain text.
pub const CUSTOM_TYPE_AUTHOR_CONTROL: CustomViewTypeId = 7;
/// View creation discriminators for native chrome and controls that share a host kind.
pub const CUSTOM_TYPE_HEADER: CustomViewTypeId = 8;
pub const CUSTOM_TYPE_TABBAR: CustomViewTypeId = 9;
pub const CUSTOM_TYPE_CHECKBOX: CustomViewTypeId = 10;
pub const CUSTOM_TYPE_RADIO: CustomViewTypeId = 11;
pub const CUSTOM_TYPE_SELECT: CustomViewTypeId = 12;
pub const CUSTOM_TYPE_PROGRESS: CustomViewTypeId = 13;
pub const CUSTOM_TYPE_METER: CustomViewTypeId = 14;
pub const CUSTOM_TYPE_DATE: CustomViewTypeId = 15;
pub const CUSTOM_TYPE_TIME: CustomViewTypeId = 16;
pub const CUSTOM_TYPE_DATETIME: CustomViewTypeId = 17;
pub const CUSTOM_TYPE_COLOR: CustomViewTypeId = 18;
/// A text that holds the views of the images in its lines, for a host that needs another view for it.
pub const CUSTOM_TYPE_TEXT_WITH_IMAGES: CustomViewTypeId = 19;
pub const CUSTOM_TYPE_FIRST_USER: CustomViewTypeId = 100;

/// Deterministic `CustomViewTypeId` from a view name (FNV-1a 32-bit over UTF-8 bytes, mapped into
/// `[1000, 60999]`). Matches `customViewTypeId(name)` in JS, `BakeNativeCustomViewRegistry.typeId(for:)`
/// in Swift, and `BakeNativeCustomViewRegistry.typeIdFor(name)` in Kotlin.
pub fn custom_view_type_id(name: &str) -> CustomViewTypeId {
    let mut h: u32 = 0x811c_9dc5;
    for &b in name.as_bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    1000 + (h % 60_000)
}

#[derive(Debug, Clone, Default)]
pub struct CustomViewRegistry {
    by_name: HashMap<String, CustomViewTypeId>,
    by_id: HashMap<CustomViewTypeId, String>,
    next_id: CustomViewTypeId,
}

impl CustomViewRegistry {
    pub fn new() -> Self {
        let mut reg = Self {
            by_name: HashMap::new(),
            by_id: HashMap::new(),
            next_id: CUSTOM_TYPE_FIRST_USER,
        };
        reg.register_builtin("Chart", CUSTOM_TYPE_CHART);
        reg.register_builtin("Video", CUSTOM_TYPE_VIDEO);
        reg.register_builtin("Svg", CUSTOM_TYPE_SVG);
        reg.register_builtin("Control", CUSTOM_TYPE_CONTROL);
        reg.register_builtin("SwiftUi", CUSTOM_TYPE_SWIFTUI);
        reg.register_builtin("Canvas", CUSTOM_TYPE_CANVAS);
        reg
    }

    fn register_builtin(&mut self, name: &str, id: CustomViewTypeId) {
        self.by_name.insert(name.to_owned(), id);
        self.by_id.insert(id, name.to_owned());
    }

    /// Register (or return existing ID for) a named CustomView type.
    pub fn register(&mut self, name: &str) -> CustomViewTypeId {
        if let Some(&existing) = self.by_name.get(name) {
            return existing;
        }
        let id = self.next_id;
        self.next_id += 1;
        self.by_name.insert(name.to_owned(), id);
        self.by_id.insert(id, name.to_owned());
        id
    }

    pub fn lookup_id(&self, name: &str) -> Option<CustomViewTypeId> {
        self.by_name.get(name).copied()
    }

    pub fn lookup_name(&self, id: CustomViewTypeId) -> Option<&str> {
        self.by_id.get(&id).map(|s| s.as_str())
    }
}

#[derive(Debug, PartialEq)]
pub struct CanvasFrame {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// Extensible payload attached to a node with `custom_type_id != 0` (or SVG/Video/Chart).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CustomViewData {
    pub type_id: CustomViewTypeId,
    pub canvas: Option<std::sync::Arc<CanvasFrame>>,
    /// Fast numeric float buffer (e.g. Chart sparkline points, direct Float32Array).
    pub floats: Option<Box<[f32]>>,
    /// UTF-8 payload (e.g. serialized props JSON, inline SVG XML, video source/state).
    pub payload: Option<Box<str>>,
    pub styled_svg: Option<Box<str>>,
    /// Optional host-reported natural/intrinsic size `(width, height)` in logical px.
    pub intrinsic_size: Option<(f32, f32)>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;
    use crate::doc::Doc;
    use crate::style_keys::{StyleKey, UNIT_POINT};
    use crate::tags::Tag;

    #[test]
    fn custom_view_type_id_is_deterministic_and_in_user_u16_range() {
        let em = custom_view_type_id("EnrichedMarkdown");
        let cam = custom_view_type_id("CameraView");
        let wv = custom_view_type_id("WebView");
        for row in include_str!("../../../../../tests/fixtures/custom-view-type-ids.tsv").lines() {
            let (id, name) = row.split_once('\t').unwrap();
            assert_eq!(custom_view_type_id(name), id.parse::<u32>().unwrap(), "{name}");
        }
        for id in [em, cam, wv] {
            assert!(id >= 1000 && id < 61_000, "id {id} out of range");
        }
        assert_eq!(em, custom_view_type_id("EnrichedMarkdown"));
        assert_ne!(em, cam);
        assert_ne!(em, wv);
        assert_ne!(cam, wv);
    }

    #[test]
    fn custom_view_intrinsic_height_does_not_aspect_scale_with_width() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let custom = doc.create_node(Tag::Custom);
            doc.set_custom_type(custom, custom_view_type_id("EnrichedMarkdown"));
            doc.set_style(custom, StyleKey::Width, 350.0, UNIT_POINT);
            doc.insert_node(doc.root, custom, std::ptr::null_mut());

            // Narrow initial intrinsic report (80x24) inside a 350px wide container must keep height 24,
            // NOT aspect-ratio scale to 350 * (24 / 80) = 105.
            doc.set_intrinsic_size(custom, 80.0, 24.0);
            doc.commit(400.0, 800.0);
            let f1 = (*custom).applied.frame.unwrap();
            assert!((f1.w - 350.0).abs() < 0.5, "expected width 350, got {}", f1.w);
            assert!((f1.h - 24.0).abs() < 0.5, "expected height 24, got {}", f1.h);

            // Streaming grows height to 120px at 350px width.
            doc.set_intrinsic_size(custom, 350.0, 120.0);
            doc.commit(400.0, 800.0);
            let f2 = (*custom).applied.frame.unwrap();
            assert!((f2.w - 350.0).abs() < 0.5, "expected width 350, got {}", f2.w);
            assert!((f2.h - 120.0).abs() < 0.5, "expected height 120, got {}", f2.h);
        }
    }
}
