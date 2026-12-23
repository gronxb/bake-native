use super::*;
use crate::doc::Doc;
use bake_host::MockHostConfig;

#[test]
fn substitute_baked_params_replaces_tokens_and_falls_back_cleanly() {
    let params = vec![
        ("title".to_string(), "Kyoto Sunset".to_string()),
        (
            "imageUrl".to_string(),
            "https://cdn.bakenative.dev/kyoto.jpg".to_string(),
        ),
    ];
    // Fast path: unchanged string borrows directly
    let plain = substitute_baked_params("plain text", &params);
    assert!(matches!(plain, Cow::Borrowed("plain text")));

    // Full token substitution (e.g. Image src)
    let img = substitute_baked_params(
        "\u{001E}bn:param:imageUrl\u{001F}https://default.test/a.jpg\u{001E}",
        &params,
    );
    assert_eq!(img, "https://cdn.bakenative.dev/kyoto.jpg");

    // Embedded token inside text template
    let txt = substitute_baked_params(
        "Photo: \u{001E}bn:param:title\u{001F}Untitled\u{001E} (\u{001E}bn:param:missing\u{001F}Default\u{001E})",
        &params,
    );
    assert_eq!(txt, "Photo: Kyoto Sunset (Default)");

    // No runtime params still strips sentinels to fallback
    let fb = substitute_baked_params(
        "\u{001E}bn:param:imageUrl\u{001F}https://default.test/a.jpg\u{001E}",
        &[],
    );
    assert_eq!(fb, "https://default.test/a.jpg");
}

#[test]
fn load_baked_with_params_substitutes_image_and_text_before_hermes() {
    let mut src_doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        let root = src_doc.root;
        let img = src_doc.create_baked_node(Tag::Image);
        src_doc.set_image_source(
            img,
            "\u{001E}bn:param:imageUrl\u{001F}https://fallback.test/default.png\u{001E}",
        );
        src_doc.insert_node(root, img, std::ptr::null_mut());

        let txt = src_doc.create_baked_node(Tag::Text);
        src_doc.set_text(
            txt,
            "\u{001E}bn:param:title\u{001F}Default Title\u{001E}",
        );
        src_doc.insert_node(root, txt, std::ptr::null_mut());
    }
    let baked = encode_baked_from_doc(&src_doc, "", 0, 0x1234, 390.0, 844.0);

    let mut dst_doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    load_baked_with_params(
        &mut dst_doc,
        &baked,
        Some(0x1234),
        Some(r#"{"imageUrl":"https://live.test/photo.jpg","title":"Live Title"}"#),
    )
    .expect("load_baked_with_params succeeds");

    unsafe {
        let root_ref = &*dst_doc.root;
        assert_eq!(root_ref.children.len(), 2);
        let first = &*root_ref.children[0];
        assert_eq!(first.image_src.as_deref(), Some("https://live.test/photo.jpg"));
        let second = &*root_ref.children[1];
        assert_eq!(second.text.as_deref(), Some("Live Title"));
    }
}

#[test]
fn baked_frame_preserves_node_attributes_including_text_runs_and_data_slots() {
    let mut src_doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let css = "[role=button] { font-size: 13px; } bake-text { font-size: 14px; } [data-slot=\"card\"] { padding-top: 20px; } #hero { margin-left: 12px; }";
    unsafe {
        src_doc.load_stylesheet(css);
        let root = src_doc.root;

        let card = src_doc.create_baked_node(Tag::View);
        src_doc.set_attr(card, "id", Some("hero"));
        src_doc.set_attr(card, "data-slot", Some("card"));
        src_doc.set_attr(card, "data-label", Some("\u{001E}bn:param:lbl\u{001F}Fallback\u{001E}"));
        src_doc.insert_node(root, card, std::ptr::null_mut());

        let btn = src_doc.create_baked_node(Tag::View);
        src_doc.set_attr(btn, "role", Some("button"));
        src_doc.insert_node(card, btn, std::ptr::null_mut());

        let run = src_doc.create_baked_node(Tag::Text);
        src_doc.set_attr(run, "data-bake-text", Some("1"));
        src_doc.set_text(run, "Click");
        src_doc.insert_node(btn, run, std::ptr::null_mut());
    }
    let baked = encode_baked_from_doc(&src_doc, css, 0, 0x5678, 390.0, 844.0);

    let mut dst_doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    load_baked_with_params(
        &mut dst_doc,
        &baked,
        Some(0x5678),
        Some(r#"{"lbl":"Live"}"#),
    )
    .expect("baked with attrs loads");
    unsafe {
        dst_doc.commit(390.0, 844.0);
        let root_ref = &*dst_doc.root;
        let card = &*root_ref.children[0];
        assert_eq!(card.id.as_deref(), Some("hero"));
        assert_eq!(card.get_attr("data-slot"), Some("card"));
        assert_eq!(card.get_attr("data-label"), Some("Live"));
        // CSS attribute & id selectors must match on frame 0
        assert_eq!(card.computed.padding_top, crate::style::Dim::Point(20.0));
        assert_eq!(card.computed.margin_left, crate::style::Dim::Point(12.0));

        let btn = &*card.children[0];
        let run = &*btn.children[0];
        assert_eq!(run.get_attr("data-bake-text"), Some("1"));
        // DOM text run (#text) inherits button's 13px instead of matching bake-text (14px)
        assert_eq!(run.computed.inherited.font_size, 13.0);
    }

    // Round-trip byte-identity
    let baked2 = encode_baked_from_doc(&dst_doc, css, 0, 0x5678, 390.0, 844.0);
    assert_eq!(
        baked2,
        encode_baked_from_doc(&dst_doc, css, 0, 0x5678, 390.0, 844.0)
    );
}

#[test]
fn baked_frame_respects_font_scale_before_commit_and_on_live_updates() {
    use crate::style::Dim;
    use crate::style_keys::{UNIT_POINT, UNIT_REM};

    // Bake at default fontScale = 1.0 with RN rem text, CSS rem box, default text, and fixed px.
    let css = ".rem-copy { font-size: 1.25rem; line-height: 1.5rem; width: 10rem; } .px-copy { font-size: 16px; width: 100px; }";
    let mut src_doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        src_doc.load_stylesheet(css);
        let root = src_doc.root;

        // RN <Text style={{ fontSize: 18, lineHeight: 24 }}> -> encoded as 1.125rem / 1.5rem
        let rn_txt = src_doc.create_baked_node(Tag::Text);
        src_doc.set_style(rn_txt, StyleKey::FontSize, 1.125, UNIT_REM);
        src_doc.set_style(rn_txt, StyleKey::LineHeight, 1.5, UNIT_REM);
        src_doc.set_text(rn_txt, "RN rem");
        src_doc.insert_node(root, rn_txt, std::ptr::null_mut());

        // CSS rem node
        let css_rem = src_doc.create_baked_node(Tag::View);
        src_doc.set_class_list(css_rem, "rem-copy");
        src_doc.set_text(css_rem, "CSS rem");
        src_doc.insert_node(root, css_rem, std::ptr::null_mut());

        // Fixed px node (must not scale)
        let css_px = src_doc.create_baked_node(Tag::View);
        src_doc.set_class_list(css_px, "px-copy");
        src_doc.set_text(css_px, "Fixed px");
        src_doc.insert_node(root, css_px, std::ptr::null_mut());

        // Unstyled text inheriting root font size
        let plain = src_doc.create_baked_node(Tag::Text);
        src_doc.set_text(plain, "Plain");
        src_doc.insert_node(root, plain, std::ptr::null_mut());

        // Explicit inline px fontSize (must not scale)
        let inline_px = src_doc.create_baked_node(Tag::Text);
        src_doc.set_style(inline_px, StyleKey::FontSize, 14.0, UNIT_POINT);
        src_doc.set_text(inline_px, "Inline px");
        src_doc.insert_node(root, inline_px, std::ptr::null_mut());
    }
    let baked = encode_baked_from_doc(&src_doc, css, 0, 0x9999, 390.0, 844.0);

    // Load the same .baked snapshot on a device with system font_scale = 1.5
    let mut dst_doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        dst_doc.set_font_scale(1.5);
    }
    load_baked(&mut dst_doc, &baked, Some(0x9999)).expect("baked loads at 1.5x");
    unsafe {
        dst_doc.commit(390.0, 844.0);
        let kids = &(*dst_doc.root).children;
        assert!(((*kids[0]).computed.inherited.font_size - 27.0).abs() < 1e-3); // 1.125 * 24
        assert!(((*kids[0]).computed.inherited.line_height - 36.0).abs() < 1e-3); // 1.5 * 24
        assert!(((*kids[1]).computed.inherited.font_size - 30.0).abs() < 1e-3); // 1.25 * 24
        assert_eq!((*kids[1]).computed.width, Dim::Point(240.0)); // 10 * 24
        assert!(((*kids[2]).computed.inherited.font_size - 16.0).abs() < 1e-3);
        assert_eq!((*kids[2]).computed.width, Dim::Point(100.0));
        assert!(((*kids[3]).computed.inherited.font_size - 24.0).abs() < 1e-3); // 16 * 1.5
        assert!(((*kids[4]).computed.inherited.font_size - 14.0).abs() < 1e-3);

        // Live change to 2.0x re-cascades and updates layout
        dst_doc.set_font_scale(2.0);
        dst_doc.commit(390.0, 844.0);
        assert!(((*kids[0]).computed.inherited.font_size - 36.0).abs() < 1e-3);
        assert!(((*kids[1]).computed.inherited.font_size - 40.0).abs() < 1e-3);
        assert_eq!((*kids[1]).computed.width, Dim::Point(320.0));
        assert!(((*kids[2]).computed.inherited.font_size - 16.0).abs() < 1e-3);
        assert!(((*kids[3]).computed.inherited.font_size - 32.0).abs() < 1e-3);

        // Clamping bounds: non-positive -> 1.0, > 4.0 -> 4.0, < 0.5 -> 0.5
        dst_doc.set_font_scale(0.0);
        assert_eq!(dst_doc.font_scale, 1.0);
        dst_doc.set_font_scale(9.0);
        assert_eq!(dst_doc.font_scale, 4.0);
        dst_doc.set_font_scale(0.1);
        assert_eq!(dst_doc.font_scale, 0.5);
    }
}

#[test]
fn font_scale_isolates_style_scopes_and_scales_zero_css_defaults() {
    use crate::style::Dim;
    use crate::style_keys::UNIT_REM;

    // 1) App sets `html { font-size: 20px }`, while an isolated style scope must use 16 * font_scale.
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        doc.set_font_scale(1.5);
        doc.load_stylesheet("html { font-size: 20px; } body { font-size: 22px; }");
        // Even before commit(), effective_root_font_size() reflects `html { font-size: 20px }`.
        assert!((doc.effective_root_font_size() - 20.0).abs() < 1e-3);

        doc.set_stylesheet("overlay", ".ov { color: #ffffff; }");
        doc.css.style_scope("overlay");

        let root = doc.root;
        let app_rem = doc.create_baked_node(Tag::View);
        doc.set_style(app_rem, StyleKey::Width, 2.0, UNIT_REM);
        doc.insert_node(root, app_rem, std::ptr::null_mut());

        let scoped = doc.create_baked_node(Tag::View);
        doc.set_attr(scoped, "data-bake-style-scope", Some("overlay"));
        doc.set_style(scoped, StyleKey::Width, 2.0, UNIT_REM);
        doc.insert_node(root, scoped, std::ptr::null_mut());

        let run = doc.create_baked_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.set_text(run, "Direct root text");
        doc.insert_node(root, run, std::ptr::null_mut());

        doc.commit(400.0, 600.0);
        // App rem uses html 20px -> 40px; isolated scope uses 16 * 1.5 = 24px -> 48px.
        assert_eq!((*app_rem).computed.width, Dim::Point(40.0));
        assert_eq!((*scoped).computed.width, Dim::Point(48.0));
        // Direct anonymous text under root inherits body's 22px font size.
        assert!(((*run).computed.inherited.font_size - 22.0).abs() < 1e-3);
    }

    // 2) Zero-CSS path: h1 margins scale with root_font_size, <small> scales relative to parent.
    let mut plain = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        plain.set_font_scale(2.0);
        let root = plain.root;
        let h1 = plain.create_baked_node(Tag::Text);
        use crate::style_keys::{UNIT_REM, UNIT_EM};
        plain.set_style(h1, StyleKey::FontSize, 2.0, UNIT_REM);
        plain.set_style(h1, StyleKey::MarginTop, 21.44 / 16.0, UNIT_REM);
        plain.insert_node(root, h1, std::ptr::null_mut());
        let small = plain.create_baked_node(Tag::Text);
        plain.set_style(small, StyleKey::FontSize, 13.333 / 16.0, UNIT_EM);
        plain.insert_node(h1, small, std::ptr::null_mut());

        plain.commit(400.0, 600.0);
        assert!(((*h1).computed.inherited.font_size - 64.0).abs() < 1e-3);
        assert_eq!((*h1).computed.margin_top, Dim::Point(21.44 * 2.0));
        // <small> inside 64px <h1> scales from 64px, not from 32px root.
        assert!(((*small).computed.inherited.font_size - 64.0 * (13.333 / 16.0)).abs() < 1e-2);
    }
}

#[test]
fn custom_subtypes_survive_snapshot_payloads_and_host_creation() {
    use crate::custom_view::*;
    use bake_host::{HostNodeKind, MockViewId};
    let ids = [
        CUSTOM_TYPE_HEADER, CUSTOM_TYPE_TABBAR, CUSTOM_TYPE_CHART, CUSTOM_TYPE_VIDEO,
        CUSTOM_TYPE_CANVAS, CUSTOM_TYPE_SWIFTUI, CUSTOM_TYPE_FIRST_USER, 60_999,
    ];
    let mut source = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        for id in ids {
            let node = source.create_custom_node(id);
            source.set_custom_payload(node, "{}");
            source.insert_node(source.root, node, std::ptr::null_mut());
        }
        let web = source.create_node(Tag::WebView);
        source.set_custom_payload(web, "https://example.com");
        source.insert_node(source.root, web, std::ptr::null_mut());
        let bytes = encode_baked_from_doc(&source, "", 0, 0, 390., 844.);
        load_baked(&mut doc, &bytes, None).unwrap();
        doc.commit(390., 844.);
        let children = &(*doc.root).children;
        assert_eq!(children.len(), ids.len() + 1);
        for (&ptr, id) in children.iter().zip(ids) {
            let node = &*ptr;
            assert_eq!(node.kind, Tag::Custom);
            assert_eq!(node.custom_type_id(), id);
            assert_eq!(node.custom.as_ref().unwrap().payload.as_deref(), Some("{}"));
            let host = &doc.host.views[&MockViewId(node.view as usize)];
            assert_eq!((host.kind, host.custom_type), (HostNodeKind::Custom, id));
        }
        let web = &*children[ids.len()];
        assert_eq!(doc.host.views[&MockViewId(web.view as usize)].kind, HostNodeKind::WebView);
        assert_eq!(web.custom_type_id(), 0);
    }
}

fn encode_custom_type(id: u32) -> Vec<u8> {
    let mut source = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        let node = source.create_custom_node(id);
        source.insert_node(source.root, node, std::ptr::null_mut());
    }
    encode_baked_from_doc(&source, "", 0, 0, 390., 844.)
}

#[test]
fn the_largest_custom_type_fits_its_row() {
    let bytes = encode_custom_type(65_535);
    assert_eq!(read_u16(&bytes, HEADER_SIZE + 14), 65_535);
}

#[test]
#[should_panic(expected = "baked custom type 65536 does not fit in 16 bits")]
fn a_custom_type_above_16_bits_is_refused_not_cut() {
    encode_custom_type(65_536);
}
