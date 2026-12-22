//! Issue #299 — W3C CSS Backgrounds & Borders Level 3 `border-style: none` default and RN compat
//! border calibrations across both the zero-CSS fast path and the CSS stylesheet merge path.
//!
//! Law: "For every View without a declared border-style, no border is drawn and it takes no space;
//! under RN compat, border-width alone draws a solid border, on all targets."

#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::css_bridge::{
    BORDER_STYLE_DASHED, BORDER_STYLE_NONE, BORDER_STYLE_SOLID,
};
use bake_core::style_keys::StyleKey;
use bake_core::tags::Tag;
use support::{mock_doc, MockDoc};

fn make_doc(css: Option<&str>) -> Box<MockDoc> {
    let mut doc = mock_doc();
    if let Some(sheet) = css {
        unsafe { doc.load_stylesheet(sheet) };
    }
    doc
}

#[test]
fn zero_css_undeclared_border_style_draws_nothing_and_takes_zero_space() {
    unsafe {
        let mut doc = make_doc(None);
        let root = doc.root;

        // Non-compat View with borderWidth: 4, borderColor: red, NO borderStyle.
        let box_node = doc.create_node(Tag::View);
        doc.set_style(box_node, StyleKey::Width, 100.0, 0);
        doc.set_style(box_node, StyleKey::Height, 40.0, 0);
        doc.set_style(box_node, StyleKey::BorderWidth, 4.0, 0);
        doc.set_style(box_node, StyleKey::BorderColor, 0xFFFF_0000u32 as f64, 0);
        let child = doc.create_node(Tag::View);
        doc.set_style(child, StyleKey::Height, 20.0, 0);
        doc.insert_node(box_node, child, std::ptr::null_mut());
        doc.insert_node(root, box_node, std::ptr::null_mut());

        // Empty View with only borderBottomWidth: 4 (no borderStyle) must take 0px height.
        let divider = doc.create_node(Tag::View);
        doc.set_style(divider, StyleKey::BorderBottomWidth, 4.0, 0);
        doc.set_style(divider, StyleKey::BorderBottomColor, 0xFF00_00FFu32 as f64, 0);
        doc.insert_node(root, divider, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        // Box takes zero border space: child starts at (0, 0) and spans full 100px width.
        let child_frame = (*child).applied.frame.expect("child frame");
        assert_eq!(child_frame.x, 0.0);
        assert_eq!(child_frame.y, 0.0);
        assert_eq!(child_frame.w, 100.0);
        assert_eq!((*box_node).computed.border_style, BORDER_STYLE_NONE);
        assert_eq!((*box_node).computed.uniform_border_width(), 0.0);
        assert_eq!((*box_node).computed.border_sides_mask(), 0);
        let vis = (*box_node).applied.visual.expect("visual");
        assert_eq!(vis.border_width, 0.0);
        assert_eq!(vis.border_widths, [0.0; 4]);

        // Divider takes zero vertical space.
        let div_frame = (*divider).applied.frame.expect("divider frame");
        assert_eq!(div_frame.h, 0.0);
        assert_eq!((*divider).computed.border_width_bottom, 0.0);
    }
}

#[test]
fn zero_css_rn_compat_defaults_draw_solid_black_border_and_reserve_space() {
    unsafe {
        let mut doc = make_doc(None);
        let root = doc.root;

        // Simulates RN_VIEW_COMPAT_DEFAULTS ({ borderWidth: 0, borderStyle: 'solid', borderColor: '#000000' })
        // overridden by author { borderWidth: 4 } (without borderStyle or borderColor).
        let compat_box = doc.create_node(Tag::View);
        doc.set_style(compat_box, StyleKey::Width, 100.0, 0);
        doc.set_style(compat_box, StyleKey::Height, 40.0, 0);
        doc.set_style(compat_box, StyleKey::BorderStyle, BORDER_STYLE_SOLID as f64, 0);
        doc.set_style(compat_box, StyleKey::BorderColor, 0xFF00_0000u32 as f64, 0);
        doc.set_style(compat_box, StyleKey::BorderWidth, 4.0, 0);
        let child = doc.create_node(Tag::View);
        doc.set_style(child, StyleKey::Height, 20.0, 0);
        doc.insert_node(compat_box, child, std::ptr::null_mut());
        doc.insert_node(root, compat_box, std::ptr::null_mut());

        // Simulates RN_VIEW_COMPAT_DEFAULTS + { borderBottomWidth: 2, borderBottomColor: '#cbd5e1' }.
        let divider = doc.create_node(Tag::View);
        doc.set_style(divider, StyleKey::BorderWidth, 0.0, 0);
        doc.set_style(divider, StyleKey::BorderStyle, BORDER_STYLE_SOLID as f64, 0);
        doc.set_style(divider, StyleKey::BorderColor, 0xFF00_0000u32 as f64, 0);
        doc.set_style(divider, StyleKey::BorderBottomWidth, 2.0, 0);
        doc.set_style(divider, StyleKey::BorderBottomColor, 0xFFCB_D5E1u32 as f64, 0);
        doc.insert_node(root, divider, std::ptr::null_mut());

        // Plain W3C View with borderStyle: solid, borderWidth: 2, NO borderColor inherits color (currentColor).
        let current_color_box = doc.create_node(Tag::View);
        doc.set_style(current_color_box, StyleKey::Color, 0xFF25_63EBu32 as f64, 0);
        doc.set_style(current_color_box, StyleKey::BorderStyle, BORDER_STYLE_SOLID as f64, 0);
        doc.set_style(current_color_box, StyleKey::BorderWidth, 2.0, 0);
        doc.insert_node(root, current_color_box, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        // Compat box reserves 4px border on all sides: child starts at (4, 4) with width 92.
        let child_frame = (*child).applied.frame.expect("child frame");
        assert_eq!(child_frame.x, 4.0);
        assert_eq!(child_frame.y, 4.0);
        assert_eq!(child_frame.w, 92.0);
        assert_eq!((*compat_box).computed.border_style, BORDER_STYLE_SOLID);
        assert_eq!((*compat_box).computed.border_color_top, 0xFF00_0000);
        let vis = (*compat_box).applied.visual.expect("visual");
        assert_eq!(vis.border_width, 4.0);
        assert_eq!(vis.border_widths, [4.0; 4]);
        assert_eq!(vis.border_argb, 0xFF00_0000);

        // Divider reserves 2px on bottom only.
        let div_frame = (*divider).applied.frame.expect("divider frame");
        assert_eq!(div_frame.h, 2.0);
        let div_vis = (*divider).applied.visual.expect("divider visual");
        assert_eq!(div_vis.border_widths, [0.0, 0.0, 2.0, 0.0]);
        assert_eq!(div_vis.border_argb, 0xFFCB_D5E1);

        // Explicit borderStyle: solid without borderColor uses currentColor.
        assert_eq!((*current_color_box).computed.border_width_top, 2.0);
        assert_eq!((*current_color_box).computed.border_color_top, 0xFF25_63EB);
    }
}

#[test]
fn css_stylesheet_merge_enforces_w3c_border_style_none_and_preflight_solid() {
    let css = r#"
        .no-style { width: 100px; border-width: 4px; border-color: #ef4444; }
        .per-side-none { width: 100px; border-top-width: 5px; border-bottom: 3px dashed #2563eb; }
        .shorthand { width: 100px; border: 2px solid #16a34a; }
        .preflight-solid { border-style: solid; border-width: 0; }
        .plain-color { color: #0f172a; }
    "#;
    unsafe {
        let mut doc = make_doc(Some(css));
        let root = doc.root;

        // 1. CSS border-width without border-style -> 0 used width, 0 space.
        let n1 = doc.create_node(Tag::View);
        doc.set_class_list(n1, "no-style");
        doc.insert_node(root, n1, std::ptr::null_mut());

        // 2. Per-side: top has width without style (-> 0), bottom has dashed shorthand (-> 3).
        let n2 = doc.create_node(Tag::View);
        doc.set_class_list(n2, "per-side-none");
        doc.insert_node(root, n2, std::ptr::null_mut());

        // 3. CSS shorthand border: 2px solid #16a34a -> 2px all around.
        let n3 = doc.create_node(Tag::View);
        doc.set_class_list(n3, "shorthand");
        doc.insert_node(root, n3, std::ptr::null_mut());

        // 4. CSS Preflight border-style: solid + inline borderWidth: 4 (no inline borderStyle) -> 4px solid.
        let n4 = doc.create_node(Tag::View);
        doc.set_class_list(n4, "preflight-solid");
        doc.set_style(n4, StyleKey::BorderWidth, 4.0, 0);
        doc.set_style(n4, StyleKey::BorderColor, 0xFF00_0000u32 as f64, 0);
        doc.insert_node(root, n4, std::ptr::null_mut());

        // 5. CSS without border-style + inline borderWidth: 4 (no inline borderStyle) -> 0px, none.
        let n5 = doc.create_node(Tag::View);
        doc.set_class_list(n5, "plain-color");
        doc.set_style(n5, StyleKey::BorderWidth, 4.0, 0);
        doc.set_style(n5, StyleKey::BorderColor, 0xFFFF_0000u32 as f64, 0);
        doc.insert_node(root, n5, std::ptr::null_mut());

        // 6. CSS border: 2px solid overridden by inline borderStyle: none -> 0px, zero space.
        let n6 = doc.create_node(Tag::View);
        doc.set_class_list(n6, "shorthand");
        doc.set_style(n6, StyleKey::BorderStyle, BORDER_STYLE_NONE as f64, 0);
        doc.insert_node(root, n6, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        assert_eq!((*n1).computed.border_style, BORDER_STYLE_NONE);
        assert_eq!((*n1).applied.frame.unwrap().h, 0.0);
        assert_eq!((*n1).applied.visual.unwrap().border_widths, [0.0; 4]);

        assert_eq!((*n2).computed.border_style, BORDER_STYLE_DASHED);
        assert_eq!((*n2).applied.frame.unwrap().h, 3.0);
        assert_eq!((*n2).applied.visual.unwrap().border_widths, [0.0, 0.0, 3.0, 0.0]);

        assert_eq!((*n3).computed.border_style, BORDER_STYLE_SOLID);
        assert_eq!((*n3).applied.frame.unwrap().h, 4.0);
        assert_eq!((*n3).applied.visual.unwrap().border_widths, [2.0; 4]);

        assert_eq!((*n4).computed.border_style, BORDER_STYLE_SOLID);
        assert_eq!((*n4).applied.frame.unwrap().h, 8.0);
        assert_eq!((*n4).applied.visual.unwrap().border_widths, [4.0; 4]);

        assert_eq!((*n5).computed.border_style, BORDER_STYLE_NONE);
        assert_eq!((*n5).applied.frame.unwrap().h, 0.0);
        assert_eq!((*n5).applied.visual.unwrap().border_widths, [0.0; 4]);

        assert_eq!((*n6).computed.border_style, BORDER_STYLE_NONE);
        assert_eq!((*n6).applied.frame.unwrap().h, 0.0);
        assert_eq!((*n6).applied.visual.unwrap().border_widths, [0.0; 4]);
    }
}
