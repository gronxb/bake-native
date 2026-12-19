//! Unit tests for CSS Color 4 inline `currentColor` (`UNIT_AUTO` on color `StyleKey`s)
//! across pure inline styles, CSS cascade merging, inheritance, dynamic updates, and `.baked`.

use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style_keys::{StyleKey, UNIT_AUTO, UNIT_POINT};
use bake_core::tags::Tag;

const ROSE: u32 = 0xFFE1_1D48;
const EMERALD: u32 = 0xFF05_9669;
const BLUE: u32 = 0xFF25_63EB;
const AMBER: u32 = 0xFFD9_7706;

#[test]
fn inline_background_current_color_inherits_css_class_and_updates_dynamically() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            ".rose { color: #e11d48; } .emerald { color: #059669; } .bg-blue { background-color: #2563eb; }",
        );

        let parent = doc.create_node(Tag::Div);
        doc.set_class_list(parent, "rose");
        let child = doc.create_node(Tag::Div);
        doc.set_class_list(child, "bg-blue");
        doc.set_style(child, StyleKey::Width, 48.0, UNIT_POINT);
        doc.set_style(child, StyleKey::Height, 48.0, UNIT_POINT);
        doc.set_style(child, StyleKey::BackgroundColor, 0.0, UNIT_AUTO);

        doc.insert_node(parent, child, std::ptr::null_mut());
        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        doc.commit(390.0, 400.0);

        assert_eq!(
            (*child).computed.background_color,
            ROSE,
            "inline backgroundColor: currentColor must beat stylesheet bg-blue and resolve to inherited rose"
        );
        assert_eq!(
            doc.computed_style_prop(child, "background-color"),
            "rgb(225, 29, 72)"
        );

        // Dynamically toggle parent color class -> child backgroundColor must update.
        doc.set_class_list(parent, "emerald");
        doc.commit(390.0, 400.0);
        assert_eq!(
            (*child).computed.background_color,
            EMERALD,
            "dynamic ancestor color change must re-resolve child inline currentColor"
        );
    }
}

#[test]
fn inline_background_current_color_with_own_inline_color_and_css_class_color() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(".rose { color: #e11d48; } .emerald { color: #059669; }");

        // Own CSS class color + inline backgroundColor: currentColor
        let css_colored = doc.create_node(Tag::Div);
        doc.set_class_list(css_colored, "rose");
        doc.set_style(css_colored, StyleKey::BackgroundColor, 0.0, UNIT_AUTO);
        doc.insert_node(doc.root, css_colored, std::ptr::null_mut());

        // Own inline color + inline backgroundColor: currentColor (beating CSS class color)
        let inline_colored = doc.create_node(Tag::Div);
        doc.set_class_list(inline_colored, "rose");
        doc.set_style(inline_colored, StyleKey::Color, BLUE as f64, UNIT_POINT);
        doc.set_style(inline_colored, StyleKey::BackgroundColor, 0.0, UNIT_AUTO);
        doc.insert_node(doc.root, inline_colored, std::ptr::null_mut());

        // Inline `color: currentColor` inherits from parent (overriding own `.rose` class!)
        let parent = doc.create_node(Tag::Div);
        doc.set_class_list(parent, "emerald");
        let inherit_self = doc.create_node(Tag::Div);
        doc.set_class_list(inherit_self, "rose");
        doc.set_style(inherit_self, StyleKey::Color, 0.0, UNIT_AUTO);
        doc.set_style(inherit_self, StyleKey::BackgroundColor, 0.0, UNIT_AUTO);
        doc.insert_node(parent, inherit_self, std::ptr::null_mut());
        doc.insert_node(doc.root, parent, std::ptr::null_mut());

        doc.commit(390.0, 400.0);

        assert_eq!((*css_colored).computed.background_color, ROSE);
        assert_eq!((*inline_colored).computed.inherited.color, BLUE);
        assert_eq!((*inline_colored).computed.background_color, BLUE);
        assert_eq!((*inherit_self).computed.inherited.color, EMERALD);
        assert_eq!((*inherit_self).computed.background_color, EMERALD);

        // Dynamic inline color update on self
        doc.set_style(inline_colored, StyleKey::Color, AMBER as f64, UNIT_POINT);
        doc.commit(390.0, 400.0);
        assert_eq!((*inline_colored).computed.background_color, AMBER);
    }
}

#[test]
fn inline_current_color_works_without_any_stylesheet_for_all_color_keys() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());

        let parent = doc.create_node(Tag::View);
        doc.set_style(parent, StyleKey::Color, ROSE as f64, UNIT_POINT);

        let box_all = doc.create_node(Tag::View);
        doc.set_style(box_all, StyleKey::BackgroundColor, 0.0, UNIT_AUTO);
        doc.set_style(box_all, StyleKey::BorderWidth, 2.0, UNIT_POINT);
        doc.set_style(box_all, StyleKey::BorderColor, 0.0, UNIT_AUTO);
        doc.set_style(box_all, StyleKey::BorderTopColor, BLUE as f64, UNIT_POINT);
        doc.set_style(box_all, StyleKey::OutlineColor, 0.0, UNIT_AUTO);
        doc.set_style(box_all, StyleKey::ShadowColor, 0.0, UNIT_AUTO);
        doc.set_style(box_all, StyleKey::LineColor, 0.0, UNIT_AUTO);

        let box_side = doc.create_node(Tag::View);
        doc.set_style(box_side, StyleKey::BorderWidth, 2.0, UNIT_POINT);
        doc.set_style(box_side, StyleKey::BorderColor, BLUE as f64, UNIT_POINT);
        doc.set_style(box_side, StyleKey::BorderTopColor, 0.0, UNIT_AUTO);

        doc.insert_node(parent, box_all, std::ptr::null_mut());
        doc.insert_node(parent, box_side, std::ptr::null_mut());
        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        doc.commit(390.0, 400.0);

        assert_eq!((*box_all).computed.background_color, ROSE);
        assert_eq!((*box_all).computed.border_color_top, BLUE);
        assert_eq!((*box_all).computed.border_color_right, ROSE);
        assert_eq!((*box_all).computed.border_color_bottom, ROSE);
        assert_eq!((*box_all).computed.border_color_left, ROSE);
        assert_eq!((*box_all).computed.outline_color, ROSE);
        assert_eq!((*box_all).computed.shadow.color_argb, ROSE);
        assert_eq!((*box_all).computed.line_color, ROSE);

        assert_eq!((*box_side).computed.border_color_top, ROSE);
        assert_eq!((*box_side).computed.border_color_right, BLUE);
        assert_eq!((*box_side).computed.border_color_bottom, BLUE);
        assert_eq!((*box_side).computed.border_color_left, BLUE);

        // Update parent inline color without stylesheets -> children re-resolve
        doc.set_style(parent, StyleKey::Color, EMERALD as f64, UNIT_POINT);
        doc.commit(390.0, 400.0);

        assert_eq!((*box_all).computed.background_color, EMERALD);
        assert_eq!((*box_all).computed.border_color_top, BLUE);
        assert_eq!((*box_all).computed.border_color_right, EMERALD);
        assert_eq!((*box_side).computed.border_color_top, EMERALD);
        assert_eq!((*box_side).computed.border_color_right, BLUE);
    }
}

#[test]
fn css_current_color_and_default_border_color_track_inline_color_override() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            ".bg-cc { background-color: currentColor; border: 2px solid; } .mixed { background-color: color-mix(in oklab, currentcolor 50%, transparent); }",
        );

        let a = doc.create_node(Tag::Div);
        doc.set_class_list(a, "bg-cc");
        doc.set_style(a, StyleKey::Color, ROSE as f64, UNIT_POINT);
        doc.insert_node(doc.root, a, std::ptr::null_mut());

        let b = doc.create_node(Tag::Div);
        doc.set_class_list(b, "mixed");
        doc.set_style(b, StyleKey::Color, EMERALD as f64, UNIT_POINT);
        doc.insert_node(doc.root, b, std::ptr::null_mut());

        doc.commit(390.0, 400.0);

        assert_eq!((*a).computed.background_color, ROSE);
        assert_eq!((*a).computed.border_color_top, ROSE);
        assert_eq!((*a).computed.border_color_bottom, ROSE);
        // 50% alpha emerald (0x80_05_96_69)
        assert_eq!((*b).computed.background_color & 0x00FF_FFFF, EMERALD & 0x00FF_FFFF);
        let alpha = ((*b).computed.background_color >> 24) & 0xFF;
        assert!((126..=129).contains(&alpha), "expected ~50% alpha, got {alpha}");
    }
}

#[test]
fn leaf_text_with_inline_background_current_color_updates_when_own_color_changes() {
    unsafe extern "C" fn fake_create_view(_ctx: *mut std::ffi::c_void, _kind: u32) -> *mut std::ffi::c_void {
        1usize as *mut std::ffi::c_void
    }

    unsafe {
        let host = HostCallbacks {
            create_view: Some(fake_create_view),
            ..HostCallbacks::default()
        };
        let mut doc = Doc::new(host, std::ptr::null_mut());

        let txt = doc.create_node(Tag::Text);
        doc.set_text(txt, "Badge");
        doc.set_style(txt, StyleKey::Color, ROSE as f64, UNIT_POINT);
        doc.set_style(txt, StyleKey::BackgroundColor, 0.0, UNIT_AUTO);
        doc.insert_node(doc.root, txt, std::ptr::null_mut());
        doc.commit(390.0, 400.0);

        assert_eq!((*txt).computed.inherited.color, ROSE);
        assert_eq!((*txt).computed.background_color, ROSE);

        // Changing `StyleKey::Color` on a live leaf Text must NOT skip background_color recompute.
        doc.set_style(txt, StyleKey::Color, EMERALD as f64, UNIT_POINT);
        doc.commit(390.0, 400.0);

        assert_eq!((*txt).computed.inherited.color, EMERALD);
        assert_eq!((*txt).computed.background_color, EMERALD);
        assert_eq!((*txt).applied.visual.unwrap().bg_argb, EMERALD);
    }
}

#[test]
fn baked_round_trip_preserves_inline_current_color() {
    unsafe {
        let mut src = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let parent = src.create_node(Tag::Div);
        src.set_style(parent, StyleKey::Color, ROSE as f64, UNIT_POINT);
        let child = src.create_node(Tag::Div);
        src.set_style(child, StyleKey::BackgroundColor, 0.0, UNIT_AUTO);
        src.set_style(child, StyleKey::BorderColor, 0.0, UNIT_AUTO);
        src.insert_node(parent, child, std::ptr::null_mut());
        src.insert_node(src.root, parent, std::ptr::null_mut());

        let bytes = encode_baked_from_doc(&src, "", 0, 0, 390.0, 844.0);
        let mut dst = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        load_baked(&mut dst, &bytes, None).expect("load_baked should accept UNIT_AUTO color entries");
        dst.commit(390.0, 844.0);

        let dst_parent = (&(*dst.root).children)[0];
        let dst_child = (&(*dst_parent).children)[0];
        assert_eq!((*dst_child).computed.background_color, ROSE);
        assert_eq!((*dst_child).computed.border_color_top, ROSE);
    }
}
