//! Integration tests for CSS Inline Layout 3 inline `lineHeight` (`UNIT_FR` unitless multiplier,
//! `UNIT_AUTO` `normal`, `UNIT_POINT`/`UNIT_PERCENT`/`UNIT_EM`/`UNIT_REM` lengths) across layout
//! wrapping height, CSS + zero-CSS inheritance, dynamic updates, DPR rounding, and `.baked`.

use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style_keys::{
    StyleKey, UNIT_AUTO, UNIT_EM, UNIT_FR, UNIT_PERCENT, UNIT_POINT, UNIT_REM,
};
use bake_core::tags::Tag;

const SAMPLE_PARAGRAPH: &str =
    "Inline line height must wrap across multiple lines without overlapping text.";

#[test]
fn inline_unitless_line_height_wrapping_height_matches_css_and_px() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            "body { font-size: 15px; line-height: 20px; } \
             .narrow { width: 160px; margin: 0; } \
             .css-factor { width: 160px; margin: 0; font-size: 16px; line-height: 1.5; }",
        );

        // 1. CSS `line-height: 1.5` at 16px -> 24px per line.
        let p_css = doc.create_node(Tag::P);
        doc.set_class_list(p_css, "css-factor");
        doc.set_text(p_css, SAMPLE_PARAGRAPH);
        doc.insert_node(doc.root, p_css, std::ptr::null_mut());

        // 2. Inline unitless `lineHeight: 1.5` (`UNIT_FR`) at inline `fontSize: 16`.
        let p_inline_factor = doc.create_node(Tag::P);
        doc.set_class_list(p_inline_factor, "narrow");
        doc.set_style(p_inline_factor, StyleKey::FontSize, 16.0, UNIT_POINT);
        doc.set_style(p_inline_factor, StyleKey::LineHeight, 1.5, UNIT_FR);
        doc.set_text(p_inline_factor, SAMPLE_PARAGRAPH);
        doc.insert_node(doc.root, p_inline_factor, std::ptr::null_mut());

        // 3. Inline explicit `lineHeight: '24px'` (`UNIT_POINT`) at inline `fontSize: 16`.
        let p_inline_px = doc.create_node(Tag::P);
        doc.set_class_list(p_inline_px, "narrow");
        doc.set_style(p_inline_px, StyleKey::FontSize, 16.0, UNIT_POINT);
        doc.set_style(p_inline_px, StyleKey::LineHeight, 24.0, UNIT_POINT);
        doc.set_text(p_inline_px, SAMPLE_PARAGRAPH);
        doc.insert_node(doc.root, p_inline_px, std::ptr::null_mut());

        doc.commit(390.0, 800.0);

        assert!(((*p_css).computed.inherited.line_height - 24.0).abs() < 1e-4);
        assert!(((*p_inline_factor).computed.inherited.line_height - 24.0).abs() < 1e-4);
        assert!(((*p_inline_px).computed.inherited.line_height - 24.0).abs() < 1e-4);
        assert_eq!(doc.computed_style_prop(p_inline_factor, "line-height"), "24px");

        let h_css = (*p_css).applied.frame.expect("p_css frame").h;
        let h_factor = (*p_inline_factor).applied.frame.expect("p_inline_factor frame").h;
        let h_px = (*p_inline_px).applied.frame.expect("p_inline_px frame").h;
        assert!(
            h_factor >= 48.0,
            "multi-line wrapped <p style={{ fontSize: 16, lineHeight: 1.5 }}> must be >= 48px (never collapsed to ~3px), got {h_factor}"
        );
        assert!(
            (h_factor - h_css).abs() < 0.01,
            "inline unitless lineHeight height ({h_factor}) must match CSS line-height: 1.5 ({h_css})"
        );
        assert!(
            (h_factor - h_px).abs() < 0.01,
            "inline unitless lineHeight: 1.5 at 16px ({h_factor}) must match explicit 24px ({h_px})"
        );
    }
}

#[test]
fn inline_unitless_line_height_inherits_as_multiplier_across_css_and_zero_css() {
    // 1. CSS mode: parent sets inline `fontSize: 16, lineHeight: 1.5`, child sets `fontSize: 28`.
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            "body { font-size: 15px; line-height: 20px; } \
             .text-xl { font-size: 20px; } \
             .text-28 { font-size: 28px; }",
        );

        let parent = doc.create_node(Tag::Div);
        doc.set_style(parent, StyleKey::FontSize, 16.0, UNIT_POINT);
        doc.set_style(parent, StyleKey::LineHeight, 1.5, UNIT_FR);

        // Child with inline `fontSize: 28` -> inherits factor 1.5 -> 42px.
        let child_inline_fs = doc.create_node(Tag::P);
        doc.set_style(child_inline_fs, StyleKey::FontSize, 28.0, UNIT_POINT);
        doc.insert_node(parent, child_inline_fs, std::ptr::null_mut());

        // Child with CSS class `font-size: 28px` -> inherits factor 1.5 -> 42px.
        let child_css_fs = doc.create_node(Tag::P);
        doc.set_class_list(child_css_fs, "text-28");
        doc.insert_node(parent, child_css_fs, std::ptr::null_mut());

        // Grandchild under child_inline_fs with `fontSize: 12` -> still inherits factor 1.5 -> 18px.
        let grandchild = doc.create_node(Tag::Span);
        doc.set_style(grandchild, StyleKey::FontSize, 12.0, UNIT_POINT);
        doc.insert_node(child_inline_fs, grandchild, std::ptr::null_mut());

        // Element with CSS `font-size: 20px` + inline `lineHeight: 1.5` (no inline fontSize) -> 30px!
        let css_fs_inline_lh = doc.create_node(Tag::P);
        doc.set_class_list(css_fs_inline_lh, "text-xl");
        doc.set_style(css_fs_inline_lh, StyleKey::LineHeight, 1.5, UNIT_FR);

        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        doc.insert_node(doc.root, css_fs_inline_lh, std::ptr::null_mut());
        doc.commit(390.0, 600.0);

        assert!(((*parent).computed.inherited.line_height - 24.0).abs() < 1e-4);
        assert!(
            ((*child_inline_fs).computed.inherited.line_height - 42.0).abs() < 1e-4,
            "inline child fontSize: 28 must inherit 1.5 factor as 42px, got {}",
            (*child_inline_fs).computed.inherited.line_height
        );
        assert!(
            ((*child_css_fs).computed.inherited.line_height - 42.0).abs() < 1e-4,
            "CSS child font-size: 28px must inherit 1.5 factor as 42px, got {}",
            (*child_css_fs).computed.inherited.line_height
        );
        assert!(
            ((*grandchild).computed.inherited.line_height - 18.0).abs() < 1e-4,
            "grandchild fontSize: 12 must still inherit 1.5 factor as 18px, got {}",
            (*grandchild).computed.inherited.line_height
        );
        assert!(
            ((*css_fs_inline_lh).computed.inherited.line_height - 30.0).abs() < 1e-4,
            "CSS font-size: 20px + inline lineHeight: 1.5 must resolve to 30px, got {}",
            (*css_fs_inline_lh).computed.inherited.line_height
        );
    }

    // 2. Zero-CSS fast path (no stylesheets at all): factor inheritance must still work identically.
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let parent = doc.create_node(Tag::Div);
        doc.set_style(parent, StyleKey::FontSize, 16.0, UNIT_POINT);
        doc.set_style(parent, StyleKey::LineHeight, 1.5, UNIT_FR);

        let child = doc.create_node(Tag::P);
        doc.set_style(child, StyleKey::FontSize, 28.0, UNIT_POINT);
        doc.insert_node(parent, child, std::ptr::null_mut());
        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        doc.commit(390.0, 600.0);

        assert!(((*parent).computed.inherited.line_height - 24.0).abs() < 1e-4);
        assert!(
            ((*child).computed.inherited.line_height - 42.0).abs() < 1e-4,
            "zero-CSS child fontSize: 28 must inherit 1.5 factor as 42px, got {}",
            (*child).computed.inherited.line_height
        );
    }
}

#[test]
fn inline_length_percent_em_rem_inherit_as_computed_px_not_multiplier() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet("body { font-size: 16px; }");

        for (label, unit, val) in [
            ("24px", UNIT_POINT, 24.0),
            ("150%", UNIT_PERCENT, 150.0),
            ("1.5em", UNIT_EM, 1.5),
            ("1.5rem", UNIT_REM, 1.5),
        ] {
            let parent = doc.create_node(Tag::Div);
            doc.set_style(parent, StyleKey::FontSize, 16.0, UNIT_POINT);
            doc.set_style(parent, StyleKey::LineHeight, val, unit);

            let child = doc.create_node(Tag::P);
            doc.set_style(child, StyleKey::FontSize, 28.0, UNIT_POINT);
            doc.insert_node(parent, child, std::ptr::null_mut());
            doc.insert_node(doc.root, parent, std::ptr::null_mut());
            doc.commit(390.0, 600.0);

            assert!(
                ((*parent).computed.inherited.line_height - 24.0).abs() < 1e-4,
                "{label} on 16px parent must resolve to 24px, got {}",
                (*parent).computed.inherited.line_height
            );
            assert!(
                ((*child).computed.inherited.line_height - 24.0).abs() < 1e-4,
                "{label} must inherit as fixed 24px (not 42px) to 28px child, got {}",
                (*child).computed.inherited.line_height
            );
        }
    }
}

#[test]
fn inline_normal_resets_inherited_line_height_and_dynamic_px_to_factor_updates_child() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet("body { font-size: 16px; line-height: 48px; }");

        // Parent starts with fixed inline `24px`, child has `fontSize: 28`.
        let parent = doc.create_node(Tag::Div);
        doc.set_style(parent, StyleKey::FontSize, 16.0, UNIT_POINT);
        doc.set_style(parent, StyleKey::LineHeight, 24.0, UNIT_POINT);

        let child = doc.create_node(Tag::P);
        doc.set_style(child, StyleKey::FontSize, 28.0, UNIT_POINT);
        doc.insert_node(parent, child, std::ptr::null_mut());

        // Reset node sets `lineHeight: 'normal'` (`UNIT_AUTO`) under inherited `48px` body.
        let reset = doc.create_node(Tag::Div);
        doc.set_style(reset, StyleKey::LineHeight, 0.0, UNIT_AUTO);
        let reset_child = doc.create_node(Tag::Span);
        doc.insert_node(reset, reset_child, std::ptr::null_mut());

        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        doc.insert_node(doc.root, reset, std::ptr::null_mut());
        doc.commit(390.0, 600.0);

        assert!(((*parent).computed.inherited.line_height - 24.0).abs() < 1e-4);
        assert!(((*child).computed.inherited.line_height - 24.0).abs() < 1e-4);
        assert_eq!((*reset).computed.inherited.line_height, 0.0);
        assert_eq!((*reset_child).computed.inherited.line_height, 0.0);
        assert_eq!(doc.computed_style_prop(reset, "line-height"), "normal");

        // Dynamically switch parent from `'24px'` to unitless `1.5`: parent stays 24px, but
        // `line_height_factor_bits` changes so child MUST recompute from 24px to 42px!
        doc.set_style(parent, StyleKey::LineHeight, 1.5, UNIT_FR);
        doc.commit(390.0, 600.0);
        assert!(((*parent).computed.inherited.line_height - 24.0).abs() < 1e-4);
        assert!(
            ((*child).computed.inherited.line_height - 42.0).abs() < 1e-4,
            "switching parent from 24px to 1.5 factor must restyle 28px child to 42px, got {}",
            (*child).computed.inherited.line_height
        );
    }
}

#[test]
fn inline_unitless_line_height_matches_dpr_truncation_and_baked_round_trip() {
    unsafe {
        let mut src_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        src_doc.dpr = 1.0;
        src_doc.load_stylesheet("body { font-size: 16px; line-height: 20px; }");

        let parent = src_doc.create_node(Tag::Div);
        src_doc.set_style(parent, StyleKey::FontSize, 12.0, UNIT_POINT);
        src_doc.set_style(parent, StyleKey::LineHeight, 1.4, UNIT_FR);

        let child = src_doc.create_node(Tag::P);
        src_doc.set_style(child, StyleKey::FontSize, 20.0, UNIT_POINT);
        src_doc.insert_node(parent, child, std::ptr::null_mut());

        let reset = src_doc.create_node(Tag::P);
        src_doc.set_style(reset, StyleKey::LineHeight, 0.0, UNIT_AUTO);

        src_doc.insert_node(src_doc.root, parent, std::ptr::null_mut());
        src_doc.insert_node(src_doc.root, reset, std::ptr::null_mut());
        src_doc.commit(390.0, 600.0);

        let expected_12 = ((f64::from((12.0 * 1.4) as f32) * 64.0).trunc() / 64.0) as f32;
        assert!(
            ((*parent).computed.inherited.line_height - expected_12).abs() < 1e-5,
            "expected Blink 1/64 truncated {expected_12}, got {}",
            (*parent).computed.inherited.line_height
        );
        assert!(((*child).computed.inherited.line_height - 28.0).abs() < 1e-4);
        assert_eq!((*reset).computed.inherited.line_height, 0.0);

        // Round-trip through `.baked` binary format and verify identical resolution & inheritance.
        let css = "body { font-size: 16px; line-height: 20px; }";
        let bytes = encode_baked_from_doc(&src_doc, css, 0, 0, 390.0, 600.0);
        let mut dst_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        dst_doc.dpr = 1.0;
        load_baked(&mut dst_doc, &bytes, None).expect("load .baked");
        dst_doc.commit(390.0, 600.0);

        let kids = &(*dst_doc.root).children;
        assert_eq!(kids.len(), 2);
        let loaded_parent = kids[0];
        let loaded_child = (&(*loaded_parent).children)[0];
        let loaded_reset = kids[1];

        assert!(((*loaded_parent).computed.inherited.line_height - expected_12).abs() < 1e-5);
        assert!(((*loaded_child).computed.inherited.line_height - 28.0).abs() < 1e-4);
        assert_eq!((*loaded_reset).computed.inherited.line_height, 0.0);
    }
}

#[test]
fn invalid_inline_line_height_falls_back_to_inherited_css_factor_with_inline_font_size() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet("body { font-size: 16px; line-height: 1.5; }");

        let p = doc.create_node(Tag::P);
        doc.set_style(p, StyleKey::FontSize, 28.0, UNIT_POINT);
        doc.set_style(p, StyleKey::LineHeight, -1.0, UNIT_FR);
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        doc.commit(390.0, 600.0);

        assert!(
            ((*p).computed.inherited.line_height - 42.0).abs() < 1e-4,
            "invalid negative inline lineHeight must not block re-evaluating inherited CSS 1.5 factor at inline 28px fontSize, got {}",
            (*p).computed.inherited.line_height
        );
    }
}
