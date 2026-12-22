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
        let svg_ref = &*svg;
        assert_eq!(svg_ref.computed.transform.ty, 2.0, "[&>[viewBox]]:translate-y-0.5 must apply +2px");
        assert_eq!(svg_ref.computed.opacity, 1.0, "[viewbox] and [DATA-FOO] must not match <svg>");
        assert_eq!(svg_ref.applied.frame.expect("svg frame").w, 16.0);
        assert_eq!(svg_ref.computed.z_index, 3);
        assert_eq!(svg_ref.computed.padding_left, Dim::Point(4.0));
        assert_eq!(svg_ref.computed.padding_right, Dim::Point(6.0));
        assert_eq!(svg_ref.computed.margin_top, Dim::Point(2.0));
        assert_eq!(svg_ref.computed.margin_bottom, Dim::Point(5.0));

        // View and Text match [data-foo], [data-foo="bar"], [DATA-FOO="bar"] (HTML case-insensitive), and [aria-label="Close"].
        for node in [view, text] {
            let n = &*node;
            assert_eq!(n.computed.padding_left, Dim::Point(4.0));
            assert_eq!(n.computed.padding_right, Dim::Point(6.0));
            assert_eq!(n.computed.opacity, 0.75);
            assert_eq!(n.computed.margin_top, Dim::Point(2.0));
            assert_eq!(n.computed.margin_bottom, Dim::Point(5.0));
        }

        // Round-trip through binary `.baked` preserves exact-case `viewBox` on `<svg>` and `data-foo` on all nodes.
        let bytes = encode_baked_from_doc(&doc, css, 0, 0, 390.0, 844.0);
        let mut baked_doc = make_doc();
        load_baked(&mut baked_doc, &bytes, None).expect("load_baked");
        baked_doc.commit(390.0, 844.0);

        let baked_alert = (&*baked_doc.root).children[0];
        let baked_svg = (&*baked_alert).children[0];
        let baked_view = (&*baked_alert).children[1];
        assert_eq!((&*baked_svg).computed.transform.ty, 2.0, "baked <svg> must preserve exact viewBox case");
        assert_eq!((&*baked_svg).computed.opacity, 1.0, "baked <svg> must not match [viewbox]");
        assert_eq!((&*baked_svg).applied.frame.expect("baked svg frame").w, 16.0);
        assert_eq!((&*baked_view).computed.opacity, 0.75);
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

        let baked_list = (&*baked.root).children[0];
        let baked_item1 = (&*baked_list).children[0];
        let baked_item2 = (&*baked_list).children[1];

        let before1 = (&*baked_item1)
            .children
            .iter()
            .copied()
            .find(|&c| (&*c).generated == Some(GeneratedKind::Before))
            .expect("item1 ::before");
        let before2 = (&*baked_item2)
            .children
            .iter()
            .copied()
            .find(|&c| (&*c).generated == Some(GeneratedKind::Before))
            .expect("item2 ::before");
        assert_eq!((&*before1).text.as_deref(), Some("1. "));
        assert_eq!((&*before2).text.as_deref(), Some("2. "));

        // Live hydration / dynamic update of `data-n` updates ::before text in place.
        baked.set_attr(baked_item1, "data-n", Some("42"));
        baked.commit(390.0, 844.0);
        assert_eq!((&*before1).text.as_deref(), Some("42. "));
    }
}

#[test]
fn disabled_and_checked_win_over_aria_counterparts_in_both_orders_and_updates() {
    unsafe {
        let mut doc = make_doc();

        // 1. `disabled` wins over `aria-disabled="false"` in BOTH orders (Switch control + View a11y).
        for tag in [Tag::Switch, Tag::View] {
            // Order A: `disabled` first, then `aria-disabled="false"`.
            let a = doc.create_node(tag);
            doc.set_attr(a, "disabled", Some("true"));
            doc.set_attr(a, "aria-disabled", Some("false"));
            assert_eq!((&*a).a11y.disabled, true, "{tag:?} order A: disabled must win over aria-disabled=false");
            if let Some(ctrl) = (&*a).control.as_ref() {
                assert_eq!(ctrl.disabled, true, "{tag:?} order A: ctrl.disabled must stay true");
            }

            // Update: removing `disabled` lets `aria-disabled="false"` take over cleanly.
            doc.set_attr(a, "disabled", None);
            assert_eq!((&*a).a11y.disabled, false, "{tag:?} removing disabled with aria-disabled=false");
            if let Some(ctrl) = (&*a).control.as_ref() {
                assert_eq!(ctrl.disabled, false);
            }

            // Update: setting `aria-disabled="true"` while `disabled` is absent works.
            doc.set_attr(a, "aria-disabled", Some("true"));
            assert_eq!((&*a).a11y.disabled, true);
            if let Some(ctrl) = (&*a).control.as_ref() {
                assert_eq!(ctrl.disabled, true);
            }

            // Order B: `aria-disabled="false"` first, then `disabled`.
            let b = doc.create_node(tag);
            doc.set_attr(b, "aria-disabled", Some("false"));
            doc.set_attr(b, "disabled", Some("true"));
            assert_eq!((&*b).a11y.disabled, true, "{tag:?} order B: disabled must win over aria-disabled=false");
            if let Some(ctrl) = (&*b).control.as_ref() {
                assert_eq!(ctrl.disabled, true, "{tag:?} order B: ctrl.disabled must be true");
            }

            // Update: adding `aria-disabled="true"` then removing `disabled` falls back to `aria-disabled="true"`.
            doc.set_attr(b, "aria-disabled", Some("true"));
            doc.set_attr(b, "disabled", None);
            assert_eq!((&*b).a11y.disabled, true, "{tag:?} removing disabled falls back to aria-disabled=true");
            if let Some(ctrl) = (&*b).control.as_ref() {
                assert_eq!(ctrl.disabled, true);
            }

            // Explicit `disabled="false"` wins over `aria-disabled="true"` in both orders.
            let c = doc.create_node(tag);
            doc.set_attr(c, "disabled", Some("false"));
            doc.set_attr(c, "aria-disabled", Some("true"));
            assert_eq!((&*c).a11y.disabled, false);
            if let Some(ctrl) = (&*c).control.as_ref() {
                assert_eq!(ctrl.disabled, false);
            }
        }

        // 2. `checked` wins over `aria-checked` in BOTH orders and across updates.
        for tag in [Tag::Switch, Tag::View] {
            // Order A: `checked="true"` first, then `aria-checked="false"`.
            let a = doc.create_node(tag);
            doc.set_attr(a, "checked", Some("true"));
            doc.set_attr(a, "aria-checked", Some("false"));
            assert_eq!((&*a).a11y.checked, Some(true), "{tag:?} order A: checked=true wins over aria-checked=false");
            assert_eq!((&*a).a11y.checked_mixed, false);
            if let Some(ctrl) = (&*a).control.as_ref() {
                assert_eq!(ctrl.checked, true);
            }

            // Update: `aria-checked="mixed"` while `checked="true"` must NOT overwrite `checked` or set `mixed`.
            doc.set_attr(a, "aria-checked", Some("mixed"));
            assert_eq!((&*a).a11y.checked, Some(true));
            assert_eq!((&*a).a11y.checked_mixed, false);
            if let Some(ctrl) = (&*a).control.as_ref() {
                assert_eq!(ctrl.checked, true);
            }

            // Update: removing `checked` falls back to `aria-checked="mixed"`.
            doc.set_attr(a, "checked", None);
            assert_eq!((&*a).a11y.checked, Some(true));
            assert_eq!((&*a).a11y.checked_mixed, true);
            if let Some(ctrl) = (&*a).control.as_ref() {
                assert_eq!(ctrl.checked, true);
            }

            // Order B: `aria-checked="false"` first, then `checked="true"`.
            let b = doc.create_node(tag);
            doc.set_attr(b, "aria-checked", Some("false"));
            doc.set_attr(b, "checked", Some("true"));
            assert_eq!((&*b).a11y.checked, Some(true), "{tag:?} order B: checked=true wins over aria-checked=false");
            if let Some(ctrl) = (&*b).control.as_ref() {
                assert_eq!(ctrl.checked, true);
            }

            // Update: removing `checked` lets `aria-checked="false"` take over cleanly.
            doc.set_attr(b, "checked", None);
            assert_eq!((&*b).a11y.checked, Some(false));
            if let Some(ctrl) = (&*b).control.as_ref() {
                assert_eq!(ctrl.checked, false);
            }

            // Explicit `checked="false"` wins over `aria-checked="true"` in BOTH orders (React Switch value={false}).
            let c1 = doc.create_node(tag);
            doc.set_attr(c1, "checked", Some("false"));
            doc.set_attr(c1, "aria-checked", Some("true"));
            assert_eq!((&*c1).a11y.checked, Some(false));
            if let Some(ctrl) = (&*c1).control.as_ref() {
                assert_eq!(ctrl.checked, false);
            }

            let c2 = doc.create_node(tag);
            doc.set_attr(c2, "aria-checked", Some("true"));
            doc.set_attr(c2, "checked", Some("false"));
            assert_eq!((&*c2).a11y.checked, Some(false));
            if let Some(ctrl) = (&*c2).control.as_ref() {
                assert_eq!(ctrl.checked, false);
            }

            // Removing `checked` with no `aria-checked` preserves unchecked `Some(false)` semantics.
            let d = doc.create_node(tag);
            doc.set_attr(d, "checked", Some("true"));
            doc.set_attr(d, "checked", None);
            assert_eq!((&*d).a11y.checked, Some(false));
            if let Some(ctrl) = (&*d).control.as_ref() {
                assert_eq!(ctrl.checked, false);
            }
        }
    }
}
