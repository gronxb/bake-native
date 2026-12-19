//! Phase 1B-1 contract for Doc::commit and the two direct GPU setters.
//! For every edit history both bindings must emit the same ordered calls, view
//! states and layout counts. For every loaded .baked tree the same holds after
//! parameter substitution. The root and handler IDs must be reproducible.
//! For every direct GPU or fixed-box text update, the live view changes and
//! neither the write nor the next commit may run layout. For every repeated
//! measurement key the host is called once until its environment changes.
//! Equality alone would allow both drivers to drop a mutation. Check the
//! requested payloads and independent counts as well as the complete traces.
//! These histories exercise synchronous hosts, without a platform renderer.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::{
    baked::{encode_baked_from_doc, load_baked_with_params},
    doc::{Doc, VNextDoc},
    node::Node,
    style::Transform2D,
    style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::{HostCall, HostNodeKind, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;

unsafe fn append<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, tag: Tag) -> *mut Node {
    let n = doc.create_baked_node(tag);
    doc.insert_node(parent, n, null_mut());
    n
}

fn direct() -> Box<Doc<MockHostConfig>> {
    Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID)
}

fn compare(a: &Doc<MockHostConfig>, b: &VNextDoc, recorded: &MockHostConfig) {
    assert_eq!(a.layout_runs, b.layout_runs);
    assert_eq!(a.host.calls, recorded.calls);
    assert_eq!(a.host.views, recorded.views);
}

unsafe fn edits<H: NativeHostConfig>(doc: &mut Doc<H>, stage: usize) {
    let root = doc.root;
    if stage == 0 {
        let panel = append(doc, root, Tag::View);
        doc.set_handlers(panel, HANDLER_PRESS);
        doc.set_attr(panel, "aria-label", Some("Actions"));
        let scroll = append(doc, panel, Tag::ScrollView);
        doc.set_style(scroll, StyleKey::Height, 64., UNIT_POINT);
        let label = append(doc, scroll, Tag::Text);
        doc.set_style(label, StyleKey::Position, 3., UNIT_POINT);
        doc.set_style(label, StyleKey::Top, 2., UNIT_POINT);
        doc.set_text(label, "Header");
        let image = append(doc, scroll, Tag::Image);
        doc.set_style(image, StyleKey::Height, 256., UNIT_POINT);
        doc.set_image_source(image, "local.png");
        let list = append(doc, panel, Tag::List);
        doc.set_list_config(
            list,
            &bake_host::ListConfig {
                item_count: 100,
                item_height: 32.,
                horizontal: 0,
                flags: 1,
            },
        );
        let input = append(doc, panel, Tag::TextInput);
        doc.set_attr(input, "value", Some("Hello"));
        let toggle = append(doc, panel, Tag::Switch);
        doc.set_attr(toggle, "checked", Some("true"));
        let slider = append(doc, panel, Tag::Input);
        doc.set_attr(slider, "type", Some("range"));
        doc.set_attr(slider, "value", Some("42"));
        let custom = append(doc, panel, Tag::Custom);
        doc.set_custom_type(custom, 500);
        doc.set_custom_payload(custom, "chart");
        doc.set_custom_floats(custom, &[1., 3.]);
    } else {
        let panel = (&(*root).children)[0];
        let children = (*panel).children.clone();
        if stage == 1 {
            doc.scroll_to(children[0], 0., 20., true);
            doc.list_scroll_to(children[1], 64., false);
            doc.focus_node(children[2], true);
            doc.insert_node(panel, children[5], children[2]);
        } else {
            doc.remove_node(panel, children[2]);
            doc.set_handlers(panel, 0);
            doc.set_attr(children[5], "type", Some("checkbox"));
        }
    }
    doc.commit(360., 720.);
}

#[test]
fn identical_commits_and_tree_mutations() {
    unsafe {
        let mut a = direct();
        let mut recorded = MockHostConfig::new();
        let mut b =
            recorded.with_c_vtable(|v| VNextDoc::new_with_host(*v, MockHostConfig::ROOT_ID.0 as _));
        for stage in 0..3 {
            edits(&mut a, stage);
            recorded.with_c_vtable(|v| {
                b.host = *v;
                edits(&mut b, stage);
            });
            compare(&a, &b, &recorded);
            assert_eq!(a.host.commit_ends, stage as u32 + 1);
            assert_eq!(a.host.calls.last(), Some(&HostCall::OnCommitEnd));
            let panel = a.host.views[&MockHostConfig::ROOT_ID].children[0];
            let kinds: Vec<_> = a.host.views[&panel]
                .children
                .iter()
                .map(|id| a.host.views[id].kind)
                .collect();
            use HostNodeKind::*;
            let expected = match stage {
                0 => vec![ScrollView, List, TextInput, Switch, Slider, Custom],
                1 => vec![ScrollView, List, Custom, TextInput, Switch, Slider],
                _ => vec![ScrollView, List, TextInput, Switch, Switch],
            };
            assert_eq!(kinds, expected);
        }
        a.commit(360., 720.);
        recorded.with_c_vtable(|v| {
            b.host = *v;
            b.commit(360., 720.);
        });
        compare(&a, &b, &recorded);
        assert_eq!(a.host.commit_ends, 3);
        assert!(a.layout_runs > 0);
        use HostNodeKind::*;
        for kind in [
            View, Text, Image, ScrollView, List, TextInput, Switch, Slider, Custom,
        ] {
            assert!(a.host.views.values().any(|s| s.kind == kind), "{kind:?}");
        }
        macro_rules! saw {
            ($p:pat) => {
                assert!(
                    a.host.calls.iter().any(|call| matches!(call, $p)),
                    "{}",
                    stringify!($p)
                )
            };
        }
        saw!(HostCall::SetSticky {
            sticky: Some(_),
            ..
        });
        saw!(HostCall::SetListConfig {
            cfg: bake_host::ListConfig {
                item_count: 100,
                item_height: 32.,
                horizontal: 0,
                flags: 1
            },
            ..
        });
        saw!(HostCall::ListScrollTo { offset: 64., .. });
        saw!(HostCall::SetScrollTo { animated: true, .. });
        saw!(HostCall::SetHandlers {
            mask: HANDLER_PRESS,
            ..
        });
        saw!(HostCall::SetA11y { .. });
        saw!(HostCall::SetFocus { focused: true, .. });
        saw!(HostCall::SetImage { .. });
        saw!(HostCall::SetControl { .. });
        assert!(a.host.calls.iter().any(|call| matches!(call, HostCall::SetCustom {payload,..} if payload.custom_type_id == 500 && payload.utf8 == "chart" && payload.floats == [1.,3.])));
        saw!(HostCall::RemoveChild { .. });
        saw!(HostCall::ReleaseView { .. });
        let root = a.root;
        a.clear_children(root);
        recorded.with_c_vtable(|v| {
            b.host = *v;
            let root = b.root;
            b.clear_children(root);
        });
        compare(&a, &b, &recorded);
        assert_eq!(a.host.views_created, a.host.views_released);
    }
}

#[test]
fn direct_gpu_and_fixed_text_never_relayout() {
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        let n = append(&mut doc, root, Tag::Text);
        doc.set_style(n, StyleKey::Width, 120., UNIT_POINT);
        doc.set_style(n, StyleKey::Height, 30., UNIT_POINT);
        doc.set_text(n, "initial");
        doc.commit(320., 480.);
        let before = doc.layout_runs;
        assert!(before > 0);
        doc.host.calls.clear();
        for opacity in [0.25, 1., 0.] {
            assert!(doc.set_transform_direct(
                n,
                Transform2D {
                    tx: opacity + 1.,
                    ..Default::default()
                }
            ));
            doc.set_opacity_direct(n, opacity);
            assert!(
                matches!(&doc.host.calls[..], [HostCall::SetTransformDirect{transform,..}, HostCall::SetOpacityDirect{opacity: o,..}] if *o == opacity && transform.tx == opacity + 1.)
            );
            assert_eq!(doc.layout_runs, before);
            assert_eq!(doc.commit(320., 480.).layout_ms, 0.);
            assert_eq!(doc.layout_runs, before);
            doc.host.calls.clear();
        }
        for text in ["short", "a much longer line than this box can hold", ""] {
            doc.set_text(n, text);
            assert_eq!(doc.commit(320., 480.).layout_ms, 0.);
            assert_eq!(doc.layout_runs, before);
            assert!(
                doc.host
                    .calls
                    .iter()
                    .any(|c| matches!(c, HostCall::SetText{runs,..} if runs.runs[0].text == text))
            );
            doc.host.calls.clear();
        }
    }
}

#[test]
fn snapshot_preserves_calls_and_views() {
    unsafe {
        let mut source = direct();
        let root = source.root;
        let panel = append(&mut source, root, Tag::View);
        let title = append(&mut source, panel, Tag::Text);
        source.set_text(title, "\x1ebn:param:title\x1fdefault\x1e");
        source.set_handlers(panel, HANDLER_PRESS);
        let bytes = encode_baked_from_doc(&source, "", 0, 42, 320., 480.);
        let mut a = direct();
        let mut recorded = MockHostConfig::new();
        let mut b =
            recorded.with_c_vtable(|v| VNextDoc::new_with_host(*v, MockHostConfig::ROOT_ID.0 as _));
        let params = Some(r#"{"title":"Loaded"}"#);
        load_baked_with_params(&mut a, &bytes, Some(42), params).unwrap();
        recorded.with_c_vtable(|v| {
            b.host = *v;
            load_baked_with_params(&mut b, &bytes, Some(42), params).unwrap();
            b.commit(320., 480.);
        });
        a.commit(320., 480.);

        compare(&a, &b, &recorded);
        assert_eq!(a.host.views.len(), 3);
        assert!(
            a.host
                .calls
                .iter()
                .any(|c| matches!(c, HostCall::SetText{runs,..} if runs.runs[0].text == "Loaded"))
        );
    }
}

#[test]
fn one_measurement_per_key_and_environment() {
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        for _ in 0..3 {
            let n = append(&mut doc, root, Tag::Text);
            doc.set_style(n, StyleKey::Width, 120., UNIT_POINT);
            doc.set_text(n, "same");
        }
        let count = |d: &Doc<MockHostConfig>| {
            d.host
                .calls
                .iter()
                .filter(|c| matches!(c, HostCall::MeasureText { .. }))
                .count()
        };
        assert_eq!(doc.text_cache.stats().capacity, 2048);
        for step in 0..4 {
            match step {
                1 => doc.set_environment(false, 2., false, "en"),
                2 => doc.set_font_scale(1.5),
                3 => doc.replace_stylesheet("bake-text {font-size: 12px}"),
                _ => {}
            }
            assert!(doc.text_cache.is_empty());
            let hits = doc.text_cache.stats().hits;
            doc.commit(320., 480.);
            assert!(doc.text_cache.stats().hits > hits);
            assert_eq!(count(&doc), step + 1);
            // Explicit and Taffy measurements must share the same LRU.
            let (request, result) = doc
                .host
                .calls
                .iter()
                .rev()
                .find_map(|c| match c {
                    HostCall::MeasureText { req, result } => Some((req.clone(), *result)),
                    _ => None,
                })
                .unwrap();
            assert_eq!(request.text, "same");
            let req = bake_host::TextMeasureReq {
                text_ptr: request.text.as_ptr(),
                text_len: request.text.len(),
                font_family_ptr: request.font_family.as_ptr(),
                font_family_len: request.font_family.len(),
                font_size: request.font_size,
                weight: request.weight,
                italic: request.italic,
                max_lines: request.max_lines,
                max_width: request.max_width,
                letter_spacing: request.letter_spacing,
                line_height: request.line_height,
            };
            assert_eq!(doc.measure_text(&req), result);
            assert_eq!(count(&doc), step + 1);
            let runs = doc.layout_runs;
            doc.commit(320., 500.);
            assert!(doc.layout_runs > runs);
            assert_eq!(count(&doc), step + 1);
        }
    }
}
