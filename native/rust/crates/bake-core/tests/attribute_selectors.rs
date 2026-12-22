//! End-to-end Doc / CSS / `.baked` tests for SVG & data/aria attribute selectors (#434, #382).

use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::Doc;
use bake_core::node::GeneratedKind;
use bake_core::style::Dim;
use bake_core::tags::Tag;
use bake_host::MockHostConfig;

fn make_doc() -> Box<Doc<MockHostConfig>> {
    Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID)
}

#[test]
fn svg_viewbox_and_data_aria_attribute_selectors_follow_w3c_case_rules() {
    unsafe {
        let mut doc = make_doc();
        let css = r#"
            .alert { display: flex; flex-direction: row; width: 200px; }
            .alert > [viewBox] { transform: translateY(2px); }
            .alert > [viewbox] { opacity: 0.2; }
            [viewBox="0 0 24 24"] { width: 16px; height: 16px; }
            [viewbox="0 0 24 24"] { width: 99px; }
            [viewBox^="0 0"] { z-index: 3; }
            [data-foo] { padding-left: 4px; }
            [data-foo="bar"] { padding-right: 6px; }
            [DATA-FOO="bar"] { opacity: 0.75; }
            [aria-label] { margin-top: 2px; }
            [aria-label="Close"] { margin-bottom: 5px; }
        "#;
        doc.load_stylesheet(css);

        let alert = doc.create_node(Tag::View);
        doc.set_class_list(alert, "alert");

        let svg = doc.create_node(Tag::Svg);
        doc.set_attr(svg, "viewBox", Some("0 0 24 24"));
        doc.set_attr(svg, "data-foo", Some("bar"));
        doc.set_attr(svg, "aria-label", Some("Close"));
        doc.set_custom_payload(svg, r#"<svg viewBox="0 0 24 24"><path d="M0 0"/></svg>"#);

        let view = doc.create_node(Tag::View);
        doc.set_attr(view, "data-foo", Some("bar"));
        doc.set_attr(view, "aria-label", Some("Close"));

        let text = doc.create_node(Tag::Text);
        doc.set_attr(text, "data-foo", Some("bar"));
        doc.set_attr(text, "aria-label", Some("Close"));
        doc.set_text(text, "Notice");

        doc.insert_node(alert, svg, std::ptr::null_mut());
        doc.insert_node(alert, view, std::ptr::null_mut());
        doc.insert_node(alert, text, std::ptr::null_mut());
        let root = doc.root;
        doc.insert_node(root, alert, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // SVG matches [viewBox], [viewBox="0 0 24 24"], [viewBox^="0 0"], [data-foo], [data-foo="bar"], [aria-label="Close"],
        // and does NOT match [viewbox], [viewbox="0 0 24 24"], or [DATA-FOO="bar"].
        assert_eq!((*svg).computed.transform.ty, 2.0, "[&>[viewBox]]:translate-y-0.5 must apply +2px");
        assert_eq!((*svg).computed.opacity, 1.0, "[viewbox] and [DATA-FOO] must not match <svg>");
        assert_eq!((*svg).applied.frame.expect("svg frame").w, 16.0);
        assert_eq!((*svg).computed.z_index, 3);
        assert_eq!((*svg).computed.padding_left, Dim::Point(4.0));
        assert_eq!((*svg).computed.padding_right, Dim::Point(6.0));
        assert_eq!((*svg).computed.margin_top, Dim::Point(2.0));
        assert_eq!((*svg).computed.margin_bottom, Dim::Point(5.0));

        // View and Text match [data-foo], [data-foo="bar"], [DATA-FOO="bar"] (HTML case-insensitive), and [aria-label="Close"].
        for node in [view, text] {
            assert_eq!((*node).computed.padding_left, Dim::Point(4.0));
            assert_eq!((*node).computed.padding_right, Dim::Point(6.0));
            assert_eq!((*node).computed.opacity, 0.75);
            assert_eq!((*node).computed.margin_top, Dim::Point(2.0));
            assert_eq!((*node).computed.margin_bottom, Dim::Point(5.0));
        }

        // Round-trip through binary `.baked` preserves exact-case `viewBox` on `<svg>` and `data-foo` on all nodes.
        let bytes = encode_baked_from_doc(&doc, css, 0, 0, 390.0, 844.0);
        let mut baked_doc = make_doc();
        load_baked(&mut baked_doc, &bytes, None).expect("load_baked");
        baked_doc.commit(390.0, 844.0);

        let baked_alert = (*baked_doc.root).children[0];
        let baked_svg = (*baked_alert).children[0];
        let baked_view = (*baked_alert).children[1];
        assert_eq!((*baked_svg).computed.transform.ty, 2.0, "baked <svg> must preserve exact viewBox case");
        assert_eq!((*baked_svg).computed.opacity, 1.0, "baked <svg> must not match [viewbox]");
        assert_eq!((*baked_svg).applied.frame.expect("baked svg frame").w, 16.0);
        assert_eq!((*baked_view).computed.opacity, 0.75);
    }
}

#[test]
fn css_c1_before_attr_data_n_works_in_baked_snapshot_and_live_update() {
    unsafe {
        let css = r#"
            .c1-list { margin: 0; padding: 0; width: 240px; }
            .c1-item { display: flex; flex-direction: row; font-size: 14px; line-height: 20px; }
            .c1-item::before { content: attr(data-n) ". "; color: #6366f1; }
            .c1-item.done::after { content: " (done)"; color: #16a34a; }
        "#;

        let mut source = make_doc();
        source.load_stylesheet(css);
        let list = source.create_node(Tag::View);
        source.set_class_list(list, "c1-list");

        let item1 = source.create_node(Tag::View);
        source.set_class_list(item1, "c1-item");
        source.set_attr(item1, "data-n", Some("1"));
        let txt1 = source.create_node(Tag::Text);
        source.set_attr(txt1, "data-bake-text", Some("1"));
        source.set_text(txt1, "First");
        source.insert_node(item1, txt1, std::ptr::null_mut());

        let item2 = source.create_node(Tag::View);
        source.set_class_list(item2, "c1-item done");
        source.set_attr(item2, "data-n", Some("2"));
        let txt2 = source.create_node(Tag::Text);
        source.set_attr(txt2, "data-bake-text", Some("1"));
        source.set_text(txt2, "Second");
        source.insert_node(item2, txt2, std::ptr::null_mut());

        source.insert_node(list, item1, std::ptr::null_mut());
        source.insert_node(list, item2, std::ptr::null_mut());
        let root = source.root;
        source.insert_node(root, list, std::ptr::null_mut());

        let bytes = encode_baked_from_doc(&source, css, 0, 0, 390.0, 844.0);
        let mut baked = make_doc();
        load_baked(&mut baked, &bytes, None).expect("load_baked");
        baked.commit(390.0, 844.0);

        let baked_list = (*baked.root).children[0];
        let baked_item1 = (*baked_list).children[0];
        let baked_item2 = (*baked_list).children[1];

        let before1 = (*baked_item1)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::Before))
            .expect("item1 ::before");
        let before2 = (*baked_item2)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::Before))
            .expect("item2 ::before");
        assert_eq!((*before1).text.as_deref(), Some("1. "));
        assert_eq!((*before2).text.as_deref(), Some("2. "));

        // Live hydration / dynamic update of `data-n` updates ::before text in place.
        baked.set_attr(baked_item1, "data-n", Some("42"));
        baked.commit(390.0, 844.0);
        assert_eq!((*before1).text.as_deref(), Some("42. "));
    }
}
