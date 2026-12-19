//! Integration tests for inline CSS Logical Properties across LTR/RTL (`dir="rtl"`,
//! CSS `direction: rtl`, inline `StyleKey::Direction`, `doc.rtl`), 2-value shorthands,
//! logical-vs-physical cascade order, stylesheet overrides, dynamic updates/removal,
//! zero-stylesheet documents, and `.baked` round-trip.

use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style::Dim;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;

fn assert_approx(actual: f32, expected: f32, msg: &str) {
    assert!(
        (actual - expected).abs() <= 0.5,
        "{msg}: expected {expected}, got {actual}"
    );
}

#[test]
fn inline_padding_and_margin_logical_props_in_ltr_and_rtl() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            ".box { box-sizing: border-box; width: 200px; } .inner { width: 40px; height: 20px; }",
        );

        // LTR container with padding-inline: 8px 24px and margin-block: 6px 14px
        let ltr_wrap = doc.create_node(Tag::Div);
        doc.set_attr(ltr_wrap, "dir", Some("ltr"));
        let ltr_box = doc.create_node(Tag::Div);
        doc.set_class_list(ltr_box, "box");
        doc.set_attr(
            ltr_box,
            "style",
            Some("padding-inline:8px 24px;padding-block:4px 12px;margin-block:6px 14px;"),
        );
        let ltr_inner = doc.create_node(Tag::Div);
        doc.set_class_list(ltr_inner, "inner");
        doc.insert_node(ltr_box, ltr_inner, std::ptr::null_mut());
        doc.insert_node(ltr_wrap, ltr_box, std::ptr::null_mut());
        doc.insert_node(doc.root, ltr_wrap, std::ptr::null_mut());

        // RTL container with the exact same inline logical declarations
        let rtl_wrap = doc.create_node(Tag::Div);
        doc.set_attr(rtl_wrap, "dir", Some("rtl"));
        let rtl_box = doc.create_node(Tag::Div);
        doc.set_class_list(rtl_box, "box");
        doc.set_attr(
            rtl_box,
            "style",
            Some("padding-inline:8px 24px;padding-block:4px 12px;margin-block:6px 14px;"),
        );
        let rtl_inner = doc.create_node(Tag::Div);
        doc.set_class_list(rtl_inner, "inner");
        doc.insert_node(rtl_box, rtl_inner, std::ptr::null_mut());
        doc.insert_node(rtl_wrap, rtl_box, std::ptr::null_mut());
        doc.insert_node(doc.root, rtl_wrap, std::ptr::null_mut());

        doc.commit(360.0, 400.0);

        // LTR: inline-start = left (8), inline-end = right (24), block-start = top (4), block-end = bottom (12)
        assert_eq!((*ltr_box).computed.padding_left, Dim::Point(8.0));
        assert_eq!((*ltr_box).computed.padding_right, Dim::Point(24.0));
        assert_eq!((*ltr_box).computed.padding_top, Dim::Point(4.0));
        assert_eq!((*ltr_box).computed.padding_bottom, Dim::Point(12.0));
        assert_eq!((*ltr_box).computed.margin_top, Dim::Point(6.0));
        assert_eq!((*ltr_box).computed.margin_bottom, Dim::Point(14.0));

        // RTL: inline-start = right (8), inline-end = left (24)
        assert_eq!((*rtl_box).computed.padding_right, Dim::Point(8.0));
        assert_eq!((*rtl_box).computed.padding_left, Dim::Point(24.0));
        assert_eq!((*rtl_box).computed.padding_top, Dim::Point(4.0));
        assert_eq!((*rtl_box).computed.padding_bottom, Dim::Point(12.0));
        assert_eq!((*rtl_box).computed.margin_top, Dim::Point(6.0));
        assert_eq!((*rtl_box).computed.margin_bottom, Dim::Point(14.0));

        // Layout frames confirm visual positions flip in RTL:
        // In LTR, inner starts at x = 8 inside ltr_box.
        // In RTL, inner aligns to inline-start (right edge minus 8px padding minus 40px width = 152).
        let ltr_inner_f = (*ltr_inner).applied.frame.unwrap();
        let rtl_inner_f = (*rtl_inner).applied.frame.unwrap();
        assert_approx(ltr_inner_f.x, 8.0, "LTR inner x");
        assert_approx(ltr_inner_f.y, 4.0, "LTR inner y");
        assert_approx(rtl_inner_f.x, 200.0 - 8.0 - 40.0, "RTL inner x");
        assert_approx(rtl_inner_f.y, 4.0, "RTL inner y");
    }
}

#[test]
fn inline_inset_border_radius_and_sizing_logical_props_in_ltr_and_rtl() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(".stage { position: relative; width: 200px; height: 100px; }");

        let build_case = |doc: &mut Doc, dir: &str| {
            let stage = doc.create_node(Tag::Div);
            doc.set_class_list(stage, "stage");
            doc.set_attr(stage, "dir", Some(dir));
            let pin = doc.create_node(Tag::Div);
            doc.set_style(pin, StyleKey::Position, 1.0, UNIT_POINT); // absolute
            doc.set_attr(
                pin,
                "style",
                Some(
                    "inset-inline-start:12px;inset-block-start:10px;\
                     inline-size:40px;block-size:24px;\
                     border-inline-start:4px solid #2563eb;\
                     border-start-start-radius:10px;border-end-end-radius:4px;",
                ),
            );
            doc.insert_node(stage, pin, std::ptr::null_mut());
            doc.insert_node(doc.root, stage, std::ptr::null_mut());
            pin
        };

        let ltr_pin = build_case(&mut doc, "ltr");
        let rtl_pin = build_case(&mut doc, "rtl");
        doc.commit(360.0, 400.0);

        // LTR assertions
        assert_eq!((*ltr_pin).computed.left, Dim::Point(12.0));
        assert_eq!((*ltr_pin).computed.right, Dim::Auto);
        assert_eq!((*ltr_pin).computed.top, Dim::Point(10.0));
        assert_eq!((*ltr_pin).computed.width, Dim::Point(40.0));
        assert_eq!((*ltr_pin).computed.height, Dim::Point(24.0));
        assert_eq!((*ltr_pin).computed.border_width_left, 4.0);
        assert_eq!((*ltr_pin).computed.border_width_right, 0.0);
        assert_eq!((*ltr_pin).computed.border_radius_tl, 10.0);
        assert_eq!((*ltr_pin).computed.border_radius_tr, 0.0);
        assert_eq!((*ltr_pin).computed.border_radius_br, 4.0);
        assert_eq!((*ltr_pin).computed.border_radius_bl, 0.0);
        // Default `box-sizing: content-box`: inline-size 40px + 4px border-inline-start = 44px border-box.
        assert_approx((*ltr_pin).applied.frame.unwrap().w, 44.0, "LTR pin border-box w");
        assert_approx((*ltr_pin).applied.frame.unwrap().x, 12.0, "LTR pin x");
        assert_approx((*ltr_pin).applied.frame.unwrap().y, 10.0, "LTR pin y");

        // RTL assertions
        assert_eq!((*rtl_pin).computed.right, Dim::Point(12.0));
        assert_eq!((*rtl_pin).computed.left, Dim::Auto);
        assert_eq!((*rtl_pin).computed.top, Dim::Point(10.0));
        assert_eq!((*rtl_pin).computed.border_width_right, 4.0);
        assert_eq!((*rtl_pin).computed.border_width_left, 0.0);
        assert_eq!((*rtl_pin).computed.border_radius_tr, 10.0);
        assert_eq!((*rtl_pin).computed.border_radius_tl, 0.0);
        assert_eq!((*rtl_pin).computed.border_radius_bl, 4.0);
        assert_eq!((*rtl_pin).computed.border_radius_br, 0.0);
        assert_approx((*rtl_pin).applied.frame.unwrap().w, 44.0, "RTL pin border-box w");
        assert_approx((*rtl_pin).applied.frame.unwrap().x, 200.0 - 12.0 - 44.0, "RTL pin x");
        assert_approx((*rtl_pin).applied.frame.unwrap().y, 10.0, "RTL pin y");
    }
}

#[test]
fn inline_logical_vs_physical_declaration_order_and_stylesheet_override() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(".box { padding-left: 4px; }");

        // 1. Logical before physical -> physical wins on shared edge (LTR: left=4, right=16)
        let a = doc.create_node(Tag::Div);
        doc.set_attr(a, "style", Some("padding-inline:16px;padding-left:4px;"));
        doc.insert_node(doc.root, a, std::ptr::null_mut());

        // 2. Physical before logical -> logical wins on shared edge (LTR: left=16, right=16)
        let b = doc.create_node(Tag::Div);
        doc.set_attr(b, "style", Some("padding-left:4px;padding-inline:16px;"));
        doc.insert_node(doc.root, b, std::ptr::null_mut());

        // 3. Inline logical overrides stylesheet physical `.box { padding-left: 4px }` in LTR
        let c = doc.create_node(Tag::Div);
        doc.set_class_list(c, "box");
        doc.set_attr(c, "style", Some("padding-inline-start:24px;"));
        doc.insert_node(doc.root, c, std::ptr::null_mut());

        // 4. In RTL, inline `padding-inline-start: 24px` sets right=24 while keeping `.box` left=4
        let rtl_host = doc.create_node(Tag::Div);
        doc.set_attr(rtl_host, "dir", Some("rtl"));
        let d = doc.create_node(Tag::Div);
        doc.set_class_list(d, "box");
        doc.set_attr(d, "style", Some("padding-inline-start:24px;"));
        doc.insert_node(rtl_host, d, std::ptr::null_mut());
        doc.insert_node(doc.root, rtl_host, std::ptr::null_mut());

        doc.commit(360.0, 400.0);

        assert_eq!((*a).computed.padding_left, Dim::Point(4.0));
        assert_eq!((*a).computed.padding_right, Dim::Point(16.0));

        assert_eq!((*b).computed.padding_left, Dim::Point(16.0));
        assert_eq!((*b).computed.padding_right, Dim::Point(16.0));

        assert_eq!((*c).computed.padding_left, Dim::Point(24.0));
        assert_eq!((*c).computed.padding_right, Dim::Point(0.0));

        assert_eq!((*d).computed.padding_left, Dim::Point(4.0));
        assert_eq!((*d).computed.padding_right, Dim::Point(24.0));
    }
}

#[test]
fn inline_logical_props_respect_inline_direction_on_parent_and_self_and_dynamic_updates() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(".card { box-sizing: border-box; width: 180px; }");

        // Ancestor sets inline `StyleKey::Direction = rtl` -> child inherits RTL for logical padding
        let parent = doc.create_node(Tag::Div);
        doc.set_style(parent, StyleKey::Direction, 1.0, UNIT_POINT);
        let child = doc.create_node(Tag::Div);
        doc.set_class_list(child, "card");
        doc.set_attr(child, "style", Some("padding-inline-start:24px;"));
        doc.insert_node(parent, child, std::ptr::null_mut());
        doc.insert_node(doc.root, parent, std::ptr::null_mut());

        // Same element sets `StyleKey::Direction = rtl` AND `style="padding-inline-start:20px;"`
        let self_rtl = doc.create_node(Tag::Div);
        doc.set_style(self_rtl, StyleKey::Direction, 1.0, UNIT_POINT);
        doc.set_attr(self_rtl, "style", Some("padding-inline-start:20px;"));
        doc.insert_node(doc.root, self_rtl, std::ptr::null_mut());

        doc.commit(360.0, 400.0);

        assert_eq!((*child).computed.padding_right, Dim::Point(24.0));
        assert_eq!((*child).computed.padding_left, Dim::Point(0.0));
        assert_eq!((*self_rtl).computed.padding_right, Dim::Point(20.0));
        assert_eq!((*self_rtl).computed.padding_left, Dim::Point(0.0));

        // Dynamic update: change value from 24px to 8px
        doc.set_attr(child, "style", Some("padding-inline-start:8px;"));
        doc.commit(360.0, 400.0);
        assert_eq!((*child).computed.padding_right, Dim::Point(8.0));
        assert_eq!((*child).computed.padding_left, Dim::Point(0.0));

        // Dynamic direction toggle on parent: RTL -> LTR flips child padding to left
        doc.set_style(parent, StyleKey::Direction, 0.0, UNIT_POINT);
        doc.commit(360.0, 400.0);
        assert_eq!((*child).computed.padding_left, Dim::Point(8.0));
        assert_eq!((*child).computed.padding_right, Dim::Point(0.0));

        // Dynamic removal: clearing inline style removes padding cleanly
        doc.set_attr(child, "style", None);
        doc.commit(360.0, 400.0);
        assert_eq!((*child).computed.padding_left, Dim::Point(0.0));
        assert_eq!((*child).computed.padding_right, Dim::Point(0.0));
    }
}

#[test]
fn stylesheet_logical_prop_respects_inline_direction_on_same_element_without_style_attr() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(".ps-6 { padding-inline-start: 24px; }");

        let node = doc.create_node(Tag::Div);
        doc.set_class_list(node, "ps-6");
        doc.set_style(node, StyleKey::Direction, 1.0, UNIT_POINT); // inline direction: rtl (no style attr)
        doc.insert_node(doc.root, node, std::ptr::null_mut());

        doc.commit(360.0, 400.0);
        assert_eq!((*node).computed.padding_right, Dim::Point(24.0));
        assert_eq!((*node).computed.padding_left, Dim::Point(0.0));

        // Toggling inline direction back to LTR flips `.ps-6` to padding-left
        doc.set_style(node, StyleKey::Direction, 0.0, UNIT_POINT);
        doc.commit(360.0, 400.0);
        assert_eq!((*node).computed.padding_left, Dim::Point(24.0));
        assert_eq!((*node).computed.padding_right, Dim::Point(0.0));
    }
}

#[test]
fn inline_logical_props_work_in_zero_stylesheet_doc_and_baked_roundtrip() {
    unsafe {
        // Zero-stylesheet document!
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());

        let ltr_node = doc.create_node(Tag::Div);
        doc.set_attr(
            ltr_node,
            "style",
            Some("padding-inline:10px 26px;margin-block:8px;margin-inline:auto;inline-size:120px;"),
        );
        doc.insert_node(doc.root, ltr_node, std::ptr::null_mut());

        // `dir="rtl"` container in a zero-stylesheet doc
        let rtl_wrap = doc.create_node(Tag::Div);
        doc.set_attr(rtl_wrap, "dir", Some("rtl"));
        let rtl_node = doc.create_node(Tag::Div);
        doc.set_attr(rtl_node, "style", Some("padding-inline-start:22px;"));
        doc.insert_node(rtl_wrap, rtl_node, std::ptr::null_mut());
        doc.insert_node(doc.root, rtl_wrap, std::ptr::null_mut());

        // Inline `StyleKey::Direction = rtl` parent in a zero-stylesheet doc
        let inline_rtl_wrap = doc.create_node(Tag::Div);
        doc.set_style(inline_rtl_wrap, StyleKey::Direction, 1.0, UNIT_POINT);
        let inline_rtl_child = doc.create_node(Tag::Div);
        doc.set_attr(inline_rtl_child, "style", Some("inset-inline-start:14px;"));
        doc.insert_node(inline_rtl_wrap, inline_rtl_child, std::ptr::null_mut());
        doc.insert_node(doc.root, inline_rtl_wrap, std::ptr::null_mut());

        doc.commit(360.0, 400.0);

        assert_eq!((*ltr_node).computed.padding_left, Dim::Point(10.0));
        assert_eq!((*ltr_node).computed.padding_right, Dim::Point(26.0));
        assert_eq!((*ltr_node).computed.margin_top, Dim::Point(8.0));
        assert_eq!((*ltr_node).computed.margin_bottom, Dim::Point(8.0));
        assert_eq!((*ltr_node).computed.margin_left, Dim::Auto);
        assert_eq!((*ltr_node).computed.margin_right, Dim::Auto);
        assert_eq!((*ltr_node).computed.width, Dim::Point(120.0));

        assert_eq!((*rtl_node).computed.padding_right, Dim::Point(22.0));
        assert_eq!((*rtl_node).computed.padding_left, Dim::Point(0.0));

        assert_eq!((*inline_rtl_child).computed.right, Dim::Point(14.0));
        assert_eq!((*inline_rtl_child).computed.left, Dim::Auto);

        // Round-trip through binary `.baked` snapshot and verify exact preservation!
        let baked_bytes = encode_baked_from_doc(&doc, "", 0, 0, 360.0, 400.0);
        let mut reloaded = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        load_baked(&mut reloaded, &baked_bytes, None).expect("load_baked should succeed");
        reloaded.commit(360.0, 400.0);

        let r_children = &(*reloaded.root).children;
        assert_eq!(r_children.len(), 3);
        let r_ltr = r_children[0];
        let r_rtl_child = (&(*r_children[1]).children)[0];
        let r_inline_rtl_child = (&(*r_children[2]).children)[0];

        assert_eq!((*r_ltr).computed.padding_left, Dim::Point(10.0));
        assert_eq!((*r_ltr).computed.padding_right, Dim::Point(26.0));
        assert_eq!((*r_ltr).computed.margin_top, Dim::Point(8.0));
        assert_eq!((*r_ltr).computed.margin_left, Dim::Auto);
        assert_eq!((*r_ltr).computed.width, Dim::Point(120.0));

        assert_eq!((*r_rtl_child).computed.padding_right, Dim::Point(22.0));
        assert_eq!((*r_rtl_child).computed.padding_left, Dim::Point(0.0));

        assert_eq!((*r_inline_rtl_child).computed.right, Dim::Point(14.0));
        assert_eq!((*r_inline_rtl_child).computed.left, Dim::Auto);

        // Dynamic `dir` toggle in zero-stylesheet doc: rtl -> ltr flips padding cleanly
        reloaded.set_attr(r_children[1], "dir", Some("ltr"));
        reloaded.commit(360.0, 400.0);
        assert_eq!((*r_rtl_child).computed.padding_left, Dim::Point(22.0));
        assert_eq!((*r_rtl_child).computed.padding_right, Dim::Point(0.0));

        // Document-level `doc.rtl = true` flips top-level inline logical props even without stylesheets
        let mut rtl_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        rtl_doc.rtl = true;
        let top_node = rtl_doc.create_node(Tag::Div);
        rtl_doc.set_attr(top_node, "style", Some("padding-inline:6px 18px;"));
        rtl_doc.insert_node(rtl_doc.root, top_node, std::ptr::null_mut());
        rtl_doc.commit(360.0, 400.0);
        assert_eq!((*top_node).computed.padding_right, Dim::Point(6.0));
        assert_eq!((*top_node).computed.padding_left, Dim::Point(18.0));
    }
}
