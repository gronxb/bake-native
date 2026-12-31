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
    doc::{Doc, NativeDoc},
    node::Node,
    style::Transform2D,
    style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::{FocusChange, HostCall, HostNodeKind, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;

macro_rules! saw {
    ($host:expr, $p:pat $(if $guard:expr)?) => {
        assert!($host.calls.iter().any(|call| matches!(call, $p $(if $guard)?)), "{}", stringify!($p))
    };
}

unsafe fn append<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, tag: Tag) -> *mut Node {
    let n = doc.create_baked_node(tag);
    doc.insert_node(parent, n, null_mut());
    n
}

fn direct() -> Box<Doc<MockHostConfig>> {
    Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID)
}

fn compare(a: &Doc<MockHostConfig>, b: &NativeDoc, recorded: &MockHostConfig) {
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
        // Keep real overflow so an animated 20px scroll cannot clamp to zero.
        doc.set_style(image, StyleKey::FlexShrink, 0., UNIT_POINT);
        doc.set_style(image, StyleKey::Width, 120., UNIT_POINT);
        doc.set_image_source(image, "local.png");
        let list = append(doc, panel, Tag::List);
        doc.set_list_config(list, &bake_host::ListConfig {
            item_count: 100, item_height: 32., horizontal: 0, flags: 1, column_gap: 0., row_gap: 0.,
        });
        let input = append(doc, panel, Tag::TextInput);
        doc.set_attr(input, "value", Some("Hello"));
        let toggle = append(doc, panel, Tag::Switch);
        doc.set_attr(toggle, "checked", Some("true"));
        let slider = append(doc, panel, Tag::Slider);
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
            doc.remove_node(panel, children[5]);
            let choice = append(doc, panel, Tag::Switch);
            doc.set_attr(choice, "checked", Some("true"));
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
            recorded.with_c_vtable(|v| NativeDoc::new_with_host(*v, MockHostConfig::ROOT_ID.0 as _));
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
        saw!(a.host, HostCall::SetSticky { sticky: Some(_), .. });
        saw!(a.host, HostCall::SetListConfig {
            cfg: bake_host::ListConfig { item_count: 100, item_height: 32., horizontal: 0, flags: 1, column_gap: 0., row_gap: 0. }, ..
        });
        saw!(a.host, HostCall::ListScrollTo { offset: 64., .. });
        saw!(a.host, HostCall::SetScrollTo { x: 0., y: 20., animated: true, .. });
        saw!(a.host, HostCall::SetHandlers { mask: HANDLER_PRESS, .. });
        saw!(a.host, HostCall::SetA11y { a11y, .. } if a11y.label == "Actions");
        saw!(a.host, HostCall::SetFocus { focused: FocusChange::Focus, .. });
        saw!(a.host, HostCall::SetImage { image, .. } if image.src == "local.png");
        saw!(a.host, HostCall::SetControl { patch, .. } if patch.value == "Hello");
        saw!(a.host, HostCall::SetControl { patch, .. } if patch.checked == 1);
        saw!(a.host, HostCall::SetControl { patch, .. } if patch.numeric_value == 42.);
        saw!(a.host, HostCall::SetCustom { payload,.. } if payload.custom_type_id == 500 && payload.utf8 == "chart" && payload.floats == [1.,3.]);
        saw!(a.host, HostCall::RemoveChild { .. });
        saw!(a.host, HostCall::ReleaseView { .. });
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
        // Static leaves can cross full opacity without reordering descendants.
        doc.set_style(n, StyleKey::Position, 4., UNIT_POINT);
        doc.set_text(n, "initial");
        // The window holds each of the texts below, also with one letter in a line, so the page keeps its end.
        doc.commit(320., 1200.);
        let before = doc.layout_runs;
        let paint_before = doc.paint_records;
        assert!(paint_before > 0);
        assert!(before > 0);
        doc.host.calls.clear();
        for opacity in [0.25, 1., 0.] {
            let t = Transform2D { tx: opacity + 1., ..Default::default() };
            assert!(doc.set_transform_direct(n, t));
            doc.set_opacity_direct(n, opacity);
            assert!(
                matches!(&doc.host.calls[..], [HostCall::SetTransformDirect{transform,..}, HostCall::SetOpacityDirect{opacity: o,..}] if *o == opacity && transform.tx == opacity + 1.)
            );
            assert_eq!(doc.layout_runs, before);
            assert_eq!(doc.commit(320., 1200.).layout_ms, 0.);
            assert_eq!(doc.layout_runs, before);
            doc.commit(320., 1200.);
            assert_eq!(doc.paint_records, paint_before);
            assert_eq!(doc.layout_runs, before);
            assert_eq!(doc.host.calls.len(), 2, "commit overwrote a direct write");
            let view = doc.host.views[&MockHostConfig::ROOT_ID].children[0];
            let state = &doc.host.views[&view];
            assert_eq!(state.opacity_direct, Some(opacity));
            assert_eq!(state.transform.unwrap().0.tx, opacity + 1.);
            doc.host.calls.clear();
        }
        for text in ["short", "a much longer line than this box can hold", ""] {
            doc.set_text(n, text);
            assert_eq!(doc.commit(320., 1200.).layout_ms, 0.);
            assert_eq!(doc.layout_runs, before);
            saw!(doc.host, HostCall::SetText { runs, .. } if runs.runs[0].text == text);
            doc.host.calls.clear();
        }
    }
}

#[test]
fn pivot_only_style_changes_reach_the_host() {
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        let n = append(&mut doc, root, Tag::View);
        doc.set_style(n, StyleKey::TranslateX, 17., UNIT_POINT);
        doc.commit(320., 480.);
        let view = doc.host.views[&MockHostConfig::ROOT_ID].children[0];
        for x in [0., 25., 100., -10.] {
            doc.set_style(n, StyleKey::TransformOriginX, x, UNIT_POINT);
            doc.commit(320., 480.);
            let (t, ox, oy) = doc.host.views[&view].transform.unwrap();
            assert_eq!((t.tx, ox, oy), (17., x as f32, 50.));
        }
    }
}

#[test]
fn direct_origin_survives_deferral_and_restyle_until_the_style_reclaims_it() {
    unsafe {
        for (x, y) in [(0., 100.), (35., 70.), (-20., 125.)] {
            let mut doc = direct();
            let root = doc.root;
            let n = append(&mut doc, root, Tag::View);
            doc.set_style(n, StyleKey::TranslateX, 17., UNIT_POINT);
            doc.set_style(n, StyleKey::TransformOriginY, 15., UNIT_POINT);
            let t = Transform2D {
                tx: 17.,
                ..Transform2D::IDENTITY
            };
            assert!(!doc.set_transform_direct_with_origin(n, t, x, y));
            doc.commit(320., 480.);
            let view = doc.host.views[&MockHostConfig::ROOT_ID].children[0];
            let expected = |ox, oy| Some((t.into(), ox, oy));
            assert_eq!(doc.host.views[&view].transform, expected(x, y));
            let runs = doc.layout_runs;
            for (pivot, opacity) in [((x + 5., y), 0.5), ((x + 5., y - 5.), 0.75)] {
                let (ox, oy) = pivot;
                let before = doc.host.direct_gpu_calls;
                for _ in 0..2 {
                    assert!(doc.set_transform_direct_with_origin(n, t, ox, oy));
                }
                assert_eq!(doc.host.direct_gpu_calls, before + 1);
                assert_eq!(doc.host.views[&view].transform, expected(ox, oy));
                doc.set_style(n, StyleKey::Opacity, opacity, UNIT_POINT);
                doc.commit(320., 480.);
                assert_eq!((*n).computed.transform_origin_pct(320., 480.), pivot);
                assert_eq!(doc.host.views[&view].transform, expected(ox, oy));
            }
            assert_eq!(doc.layout_runs, runs);
            // The declared translation is unchanged. Only the pivot needs restoring.
            doc.set_style(n, StyleKey::TranslateX, 17., UNIT_POINT);
            doc.commit(320., 480.);
            assert_eq!(doc.host.views[&view].transform, expected(50., 15.));
            assert!((*n).direct_transform_origin.is_none());
            assert!(doc.set_transform_direct_with_origin(n, t, x, y));
            doc.set_style(n, StyleKey::TranslateX, 23., UNIT_POINT);
            doc.commit(320., 480.);
            let (matrix, ox, oy) = doc.host.views[&view].transform.unwrap();
            assert_eq!((matrix.tx, ox, oy), (23., 50., 15.));
            assert!((*n).direct_transform_origin.is_none());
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
            recorded.with_c_vtable(|v| NativeDoc::new_with_host(*v, MockHostConfig::ROOT_ID.0 as _));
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
        let loaded = (&(*a.root).children)[0];
        let panel_view = a.host.views[&MockHostConfig::ROOT_ID].children[0];
        let expected_id = bake_core::layout::host_node_id((*loaded).layout_id);
        assert_eq!(a.host.views[&panel_view].handlers, Some((expected_id, HANDLER_PRESS)));
        let handlers = a.host.calls.iter().filter_map(|c| match c {
            HostCall::SetHandlers { view, node_id, mask } => Some((*view, *node_id, *mask)),
            _ => None,
        });
        assert!(handlers.eq([(panel_view, expected_id, HANDLER_PRESS)]));
        saw!(a.host, HostCall::SetText { runs, .. } if runs.runs[0].text == "Loaded");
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
        // The keys: the text of all three nodes, and the height of one line of their font.
        let counts = |d: &Doc<MockHostConfig>| {
            ["same", "W"].map(|text| {
                d.host.calls.iter().filter(|c| matches!(c, HostCall::MeasureText { req, .. } if req.text == text)).count()
            })
        };
        let total = |d: &Doc<MockHostConfig>| {
            d.host.calls.iter().filter(|c| matches!(c, HostCall::MeasureText { .. })).count()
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
            assert_eq!((counts(&doc), total(&doc)), ([step + 1; 2], 2 * (step + 1)));
            // Explicit and Taffy measurements must share the same LRU.
            let (request, result) = doc.host.calls.iter().rev().find_map(|c| match c {
                HostCall::MeasureText { req, result } if req.text == "same" => Some((req.clone(), *result)),
                _ => None,
            }).unwrap();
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
            assert_eq!((counts(&doc), total(&doc)), ([step + 1; 2], 2 * (step + 1)));
            let runs = doc.layout_runs;
            doc.commit(320., 500.);
            assert!(doc.layout_runs > runs);
            assert_eq!((counts(&doc), total(&doc)), ([step + 1; 2], 2 * (step + 1)));
        }
    }
}

#[test]
fn a_second_text_in_the_same_font_measures_only_itself() {
    unsafe {
        let measured = |d: &Doc<MockHostConfig>| {
            let mut texts: Vec<String> = d.host.calls.iter().filter_map(|c| match c {
                HostCall::MeasureText { req, .. } => Some(req.text.to_string()),
                _ => None,
            }).collect();
            texts.sort();
            texts
        };
        // Both texts in one commit, and the second one in a later commit.
        for commit_between in [false, true] {
            let mut doc = direct();
            let root = doc.root;
            for text in ["same", "other"] {
                let n = append(&mut doc, root, Tag::Text);
                doc.set_style(n, StyleKey::Width, 120., UNIT_POINT);
                doc.set_text(n, text);
                if commit_between {
                    doc.commit(320., 480.);
                }
                if commit_between && text == "same" {
                    assert_eq!(measured(&doc), ["W", "same"]);
                }
            }
            doc.commit(320., 480.);
            assert_eq!(measured(&doc), ["W", "other", "same"], "commit between: {commit_between}");
            // Another width measures the text again, and its font not.
            let first = (&(*root).children)[0];
            doc.set_style(first, StyleKey::Width, 100., UNIT_POINT);
            doc.commit(320., 480.);
            assert_eq!(measured(&doc), ["W", "other", "same", "same"], "commit between: {commit_between}");
        }
    }
}

#[test]
fn partial_table_uses_normal_writes_and_uncached_estimates() {
    unsafe {
        let mut recorded = MockHostConfig::new();
        recorded.with_c_vtable(|v| {
            v.set_transform_direct = None;
            v.set_opacity_direct = None;
            v.measure_text = None;
            let mut doc = NativeDoc::new_with_host(*v, MockHostConfig::ROOT_ID.0 as _);
            let root = doc.root;
            let n = append(&mut doc, root, Tag::Text);
            doc.set_style(n, StyleKey::Position, 4., UNIT_POINT);
            doc.set_text(n, "test");
            doc.commit(320., 480.);
            let before = doc.layout_runs;
            assert_eq!(doc.measure_text_raw("test", 10., 400, 1, 100.), (24., 13.));
            assert!(doc.text_cache.is_empty());
            assert!((*n).applied.frame.unwrap().h > 0.);
            let translation = |tx| Transform2D { tx, ..Transform2D::IDENTITY };
            assert!(doc.set_transform_direct(n, translation(17.)));
            assert_eq!((*n).applied.transform.unwrap().tx, 17.);
            doc.set_opacity_direct(n, 0.45);
            assert_eq!(doc.commit(320., 480.).layout_ms, 0.);
            assert_eq!(doc.layout_runs, before);
            assert_eq!((*n).applied.transform.unwrap().tx, 17.);
            assert_eq!((*n).applied.visual.unwrap().opacity, 0.45);

            // A host observing hierarchy alone cannot acknowledge a new transform.
            doc.host.set_transform = None;
            assert!(!doc.set_transform_direct(n, translation(19.)));
            doc.commit(320., 480.);
            assert_eq!((*n).applied.transform.unwrap().tx, 17.);
        });
        assert_eq!(recorded.direct_gpu_calls, 0);
        saw!(recorded, HostCall::SetTransform { transform, .. } if transform.tx == 17.);
        saw!(recorded, HostCall::SetVisual { visual, .. } if visual.opacity == 0.45);
        assert!(!recorded.calls.iter().any(|c| matches!(c, HostCall::MeasureText { .. })));
    }
}

#[test]
fn opacity_reconciles_hidden_svg_and_stacking_views_without_layout() {
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        let hidden = append(&mut doc, root, Tag::Image);
        doc.set_attr(hidden, "style", Some("visibility: hidden"));
        let clipped = append(&mut doc, root, Tag::View);
        doc.set_attr(clipped, "style", Some("clip-path: inset(50%)"));
        let svg = append(&mut doc, root, Tag::Svg);
        doc.set_custom_payload(
            svg,
            r#"<svg opacity="0.2"><rect width="10" height="10"/></svg>"#,
        );
        let wrapper = append(&mut doc, root, Tag::View);
        let positioned = append(&mut doc, wrapper, Tag::View);
        doc.set_style(positioned, StyleKey::Position, 1., UNIT_POINT);
        let absent = append(&mut doc, root, Tag::View);
        doc.commit(320., 480.);
        doc.set_attr(absent, "style", Some("display: none"));
        doc.commit(320., 480.);
        assert!(!(*absent).view.is_null() && !(*absent).view_attached);
        assert_eq!((*hidden).computed.inherited.visibility, 1);
        assert!((*clipped).computed.clip_path_empty);
        let before = doc.layout_runs;
        for opacity in [0.5, 1.] {
            doc.host.calls.clear();
            for n in [hidden, clipped, absent, svg, wrapper, positioned] {
                doc.set_opacity_direct(n, opacity);
                assert_ne!((*n).dirty & bake_core::node::DIRTY_VISUAL, 0);
            }
            assert!(doc.host.calls.is_empty());
            assert_eq!(doc.commit(320., 480.).layout_ms, 0.);
            assert_eq!(doc.layout_runs, before);
            for n in [hidden, clipped, svg, wrapper, positioned] {
                let view = MockHostConfig::view_from_raw((*n).view);
                let expected = if n == hidden || n == clipped {
                    0.
                } else {
                    opacity
                };
                let state = &doc.host.views[&view];
                assert_eq!(state.visual.unwrap().opacity, expected);
                assert_eq!(state.opacity_direct, None);
                if n == svg {
                    assert!(!state.custom.as_ref().unwrap().utf8.contains("opacity"));
                }
            }
        }
    }
}

#[test]
fn retained_nodes_cannot_call_a_destroyed_document() {
    unsafe {
        let mut doc = direct();
        let parent = doc.create_baked_node(Tag::View);
        doc.insert_node(doc.root, parent, null_mut());
        let child = doc.create_node(Tag::View);
        doc.insert_node(parent, child, null_mut());
        let detached = doc.create_node(Tag::View);
        doc.insert_node(parent, detached, null_mut());
        doc.remove_node(parent, detached);
        let unattached = doc.create_node(Tag::View);
        let unmounted_child = doc.create_node(Tag::Text);
        doc.insert_node(unattached, unmounted_child, null_mut());
        let finalized = doc.create_node(Tag::View);
        let orphan = doc.create_node(Tag::Text);
        doc.insert_node(finalized, orphan, null_mut());
        Doc::release_node_async(finalized);
        assert_eq!(doc.drain_release_queue(), 1);
        assert!((*orphan).parent.is_null());
        let root = doc.root;
        Doc::retain_node(root);
        drop(doc);
        for node in [child, detached, unattached, unmounted_child, orphan, root] {
            assert!((*node).doc.is_null());
            assert!((*node).parent.is_null());
            assert!((*node).children.is_empty());
            bake_core::ffi::bake_node_set_opacity_direct(node, 0.25);
            assert_eq!((*node).direct_opacity, None);
            Doc::release_node_async(node);
        }
    }
}

#[test]
fn font_invalidation_remeasures_warm_text_without_a_viewport_change() {
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        for _ in 0..2 {
            let label = append(&mut doc, root, Tag::Text);
            doc.set_style(label, StyleKey::Width, 120., UNIT_POINT);
            doc.set_text(label, "font probe");
        }
        doc.commit(320., 480.);
        assert!(doc.text_cache.stats().hits > 0);
        let runs = doc.layout_runs;
        doc.host.calls.clear();
        doc.invalidate_font_metrics();
        assert!(doc.layout_dirty());
        assert!(doc.text_cache.is_empty());
        doc.commit(320., 480.);
        assert!(doc.layout_runs > runs);
        let calls = doc.host.calls.iter();
        let measures = calls.clone().filter(|c| matches!(c, HostCall::MeasureText { req, .. } if req.text == "font probe"));
        assert_eq!(measures.count(), 1);
        assert_eq!(calls.filter(|c| matches!(c, HostCall::SetText { .. })).count(), 2);
    }
}

// Count allocations on this test thread only, excluding setup and cold misses.
struct CountAllocations;
thread_local! {
    static ALLOCATIONS: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
}
#[global_allocator]
static ALLOCATOR: CountAllocations = CountAllocations;

// SAFETY: both operations forward the original pointer and layout to System.
unsafe impl std::alloc::GlobalAlloc for CountAllocations {
    unsafe fn alloc(&self, layout: std::alloc::Layout) -> *mut u8 {
        ALLOCATIONS.with(|count| {
            if let Some(n) = count.get() {
                count.set(Some(n + 1));
            }
        });
        std::alloc::System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: std::alloc::Layout) {
        std::alloc::System.dealloc(ptr, layout);
    }
}

#[test]
fn warm_measurements_allocate_nothing() {
    unsafe {
        let mut doc = direct();
        let req = bake_host::TextMeasureReq {
            text_ptr: b"hello".as_ptr(),
            text_len: 5,
            font_family_ptr: b"Inter".as_ptr(),
            font_family_len: 5,
            font_size: 10.,
            weight: 400,
            max_width: 100.,
            ..Default::default()
        };
        doc.measure_text(&req);
        ALLOCATIONS.set(Some(0));
        let measured = doc.measure_text(&req);
        assert_eq!(ALLOCATIONS.replace(None), Some(0));
        assert_eq!(measured, bake_host::Size::new(30., 12.));
        assert_eq!(doc.text_cache.stats().hits, 1);
    }
}

#[test]
fn a_box_without_rounded_corners_resolves_its_border_without_an_allocation() {
    use bake_core::paint_effects::border_sides::BorderSides;
    let allocations = |radius: f32| {
        ALLOCATIONS.set(Some(0));
        let sides = BorderSides::resolve(180., 120., [2., 4., 2., 0.], [0, 0, 0, 3], [[radius; 2]; 4]);
        let parts = sides.as_ref().map(|sides| sides.part(0, 1.).len());
        (ALLOCATIONS.replace(None), parts)
    };
    assert_eq!(allocations(0.), (Some(0), None));
    // Calibration: the counter sees the outline of a rounded one.
    assert!(matches!(allocations(12.), (Some(1..), Some(1..))), "setup failed: nothing was counted");
}

/// A scrolled box that is `overflow: hidden` now keeps its scroll view and a mark for the host. To know that costs no
/// allocation, and a commit of it allocates no more than one of the same box while it scrolls.
#[test]
fn a_commit_of_a_held_box_allocates_no_more_than_one_of_a_scroller() {
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        let (scroll, content) = (doc.create_node(Tag::View), doc.create_node(Tag::View));
        doc.insert_node(root, scroll, std::ptr::null_mut());
        doc.insert_node(scroll, content, std::ptr::null_mut());
        doc.set_attr(content, "style", Some("width:200px;height:400px;flex-shrink:0"));
        let mut commits = |overflow: &str| {
            let mut counted = None;
            for round in 0..6 {
                let opacity = if round % 2 == 0 { 0.5 } else { 0.75 };
                let style = format!("width:200px;height:100px;flex-shrink:0;opacity:{opacity};overflow:{overflow}");
                doc.set_attr(scroll, "style", Some(&style));
                doc.host.calls.clear();
                ALLOCATIONS.set(Some(0));
                doc.commit(390., 844.);
                counted = ALLOCATIONS.replace(None);
                assert!(!doc.host.calls.is_empty(), "SETUP: the commit visits the box");
                doc.set_scroll_offset(scroll, 0., 150.);
            }
            ALLOCATIONS.set(Some(0));
            let held = (*scroll).holds_scroll();
            assert_eq!((held, ALLOCATIONS.replace(None)), (overflow == "hidden", Some(0)), "{overflow}");
            counted.unwrap()
        };
        let scrolls = commits("auto");
        let held = commits("hidden");
        assert!(held <= scrolls, "held {held}, scrolls {scrolls}");
    }
}

#[test]
fn layout_resize_preserves_absolute_pivot_in_pixels() {
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        let parent = append(&mut doc, root, Tag::View);
        let child = append(&mut doc, parent, Tag::View);
        doc.set_attr(
            child,
            "style",
            Some("height: 40px; transform: scale(2); transform-origin: 10px 0"),
        );
        for width in [100., 200., 80., 100.] {
            doc.set_style(parent, StyleKey::Width, width, UNIT_POINT);
            doc.commit(320., 480.);
            let view = MockHostConfig::view_from_raw((*child).view);
            let (matrix, ox, oy) = doc.host.views[&view].transform.unwrap();
            assert_eq!(matrix.a, 2.);
            assert_eq!((*child).applied.frame.unwrap().w, width as f32);
            assert_eq!((ox * width as f32 / 100., oy), (10., 0.));
        }
    }
}

#[test]
fn c_vtable_uses_document_hooks_for_metrics_paint_and_motion() {
    use bake_core::{doc::DocHooks, style::AppliedBgImageSpec};
    use std::ffi::c_void;

    #[derive(Default)]
    struct Trace {
        measured: usize,
        fonts: usize,
        images: Vec<Vec<u8>>,
        ended: Vec<Vec<u8>>,
    }
    unsafe extern "C" fn metrics(
        ctx: *mut c_void, _: f32, _: u16, a: *mut f32, d: *mut f32, h: *mut f32,
    ) -> u8 {
        (*ctx.cast::<Trace>()).fonts += 1;
        (*a, *d, *h) = (12., 4., 18.);
        1
    }
    unsafe extern "C" fn measure(
        ctx: *mut c_void, _: *const u8, _: usize, _: f32, _: u16, _: u8, _: f32,
        w: *mut f32, h: *mut f32,
    ) {
        (*ctx.cast::<Trace>()).measured += 1;
        (*w, *h) = (71., 18.);
    }
    unsafe extern "C" fn image(
        ctx: *mut c_void, _: *mut c_void, url: *const u8, len: usize, _: *const AppliedBgImageSpec,
    ) {
        (*ctx.cast::<Trace>())
            .images
            .push(std::slice::from_raw_parts(url, len).to_vec());
    }
    unsafe extern "C" fn end(
        ctx: *mut c_void, _: *mut Node, _: u8, name: *const u8, len: usize, _: f64,
    ) {
        (*ctx.cast::<Trace>())
            .ended
            .push(std::slice::from_raw_parts(name, len).to_vec());
    }

    unsafe {
        let mut trace = Trace::default();
        let mut recorded = MockHostConfig::new();
        recorded.with_c_vtable(|table| {
            let mut doc = NativeDoc::new_with_host(*table, MockHostConfig::ROOT_ID.0 as _);
            doc.set_hooks(DocHooks {
                ctx: std::ptr::from_mut(&mut trace).cast(),
                font_metrics: Some(metrics),
                measure_text: Some(measure),
                set_background_image: Some(image),
                on_motion_end: Some(end),
            });
            assert_eq!(doc.font_metrics(16., 400).unwrap().ascent, 12.);
            assert_eq!(trace.fonts, 1);
            for _ in 0..2 {
                assert_eq!(doc.measure_text_raw("probe", 16., 400, 1, 120.), (71., 18.));
            }
            assert_eq!(trace.measured, 1);
            assert_eq!(doc.measure_font_text("", false, "probe", 16., 400), 71.);
            doc.hooks_mut().measure_text = None;
            assert_eq!(doc.measure_text_raw("probe", 16., 400, 1, 120.), (48., 20.));
            assert_eq!(trace.measured, 2);
            let root = doc.root;
            let n = append(&mut doc, root, Tag::View);
            doc.set_attr(
                n,
                "style",
                Some(
                    "height:40px; background-image:url(tile.png); transition: opacity 100ms linear",
                ),
            );
            doc.set_style(n, StyleKey::Opacity, 0.25, UNIT_POINT);
            doc.commit(320., 480.);
            assert_eq!(trace.images, [b"tile.png".to_vec()]);
            doc.set_style(n, StyleKey::Opacity, 0.75, UNIT_POINT);
            doc.commit(320., 480.);
            doc.tick_motion_and_flush(0.);
            doc.tick_motion_and_flush(150.);
            assert_eq!(trace.ended, [b"opacity".to_vec()]);
        });
        assert_eq!(recorded.views_created, 1);
    }
}


// E4. For every direct sequence the last property wins through commit and idle.
// host-semantics-core requires zero layout and recording even on a pending lift.
#[test]
fn e4_boundary_work() {
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        let n = append(&mut doc, root, Tag::View);
        append(&mut doc, n, Tag::View);
        doc.commit(320.,480.);
        let before = doc.layout_runs;
        let recordings = doc.paint_records;
        let accepts = |work| work == (0u64,0usize);
        assert!(!accepts((0,1)));
        assert!(!accepts((1,0)));
        for value in [0.4, 1., 0.2] {
            doc.host.calls.clear();
            doc.set_opacity_direct(n, 0.6);
            doc.set_opacity_direct(n, value);
            for _ in 0..2 {
                doc.commit(320.,480.);
                let paints = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetVisual{..})).count();
                assert!(accepts((doc.layout_runs-before,paints)), "direct opacity submitted {paints} visual(s)");
                assert_eq!(doc.paint_records, recordings);
                assert_eq!((*n).applied.visual.unwrap().opacity, value);
                let id = MockHostConfig::view_from_raw((*n).view);
                assert_eq!(doc.host.views[&id].visual.unwrap().opacity, value);
            }
        }
    }
}

#[test]
fn e2_slot_links_and_e4_retained_properties() {
    use bake_host::{*, paint::*};
    use std::ffi::c_void;
    const ROOT: usize = 1;
    // Unlike a legacy insert_child callback, this host lends final link storage.
    #[derive(Default)]
    struct Arena {
        root_links: Vec<PaintItem>,
        links: Vec<PaintItem>,
        spans: Vec<(usize, PaintSpan)>,
        next: usize,
    }
    impl NativeHostConfig for Arena {
        type View = usize;
        fn view_to_raw(v: usize) -> *mut c_void { v as _ }
        fn view_from_raw(v: *mut c_void) -> usize { v.addr() }
        fn null_view() -> usize { 0 }
        fn create_view(&mut self, _: HostNodeKind, _: u32) -> usize {
            self.next += 1;
            usize::MAX / 2 - self.next
        }
        fn link_slot(&mut self, parent: usize, _: usize, index: u32) -> Option<&mut PaintItem> {
            let links = if parent == ROOT { &mut self.root_links } else { &mut self.links };
            assert_eq!(index as usize, links.len());
            links.push(PaintItem::default());
            links.last_mut()
        }
        fn reserve_paint(&mut self, v: usize, _: &ResolvedVisual, span: PaintSpan) -> Option<&mut [u32]> {
            self.spans.push((v, span));
            None
        }
        fn insert_child(&mut self, _: usize, _: usize, _: u32) { unreachable!() }
        fn remove_child(&mut self, _: usize, _: usize) {}
        fn release_view(&mut self, _: usize) {}
        fn set_frame(&mut self, _: usize, _: f32, _: f32, _: f32, _: f32) {}
        fn set_visual(&mut self, _: usize, _: &ResolvedVisual) {}
        fn set_transform(&mut self, _: usize, _: &Transform2D, _: f32, _: f32) {}
        fn set_text(&mut self, _: usize, _: &ResolvedTextRuns) {}
        fn set_image(&mut self, _: usize, _: &ResolvedImage) {}
        fn set_control(&mut self, _: usize, _: &ControlPatch) {}
        fn set_custom(&mut self, _: usize, _: &CustomPayload) {}
        fn set_sticky(&mut self, _: usize, _: Option<&StickyConstraint>) {}
        fn set_scroll_to(&mut self, _: usize, _: f32, _: f32, _: bool) {}
        fn set_transform_direct(&mut self, _: usize, _: &Transform2D, _: f32, _: f32) {}
        fn set_opacity_direct(&mut self, _: usize, _: f32) {}
        fn set_list_config(&mut self, _: usize, _: &ListConfig) {}
        fn list_scroll_to(&mut self, _: usize, _: f32, _: bool) {}
        fn set_handlers(&mut self, _: usize, _: NodeId, _: u32) {}
        fn set_a11y(&mut self, _: usize, _: &ResolvedA11y) {}
        fn set_focus(&mut self, _: usize, _: FocusChange) {}
        fn on_commit_end(&mut self) {}
        fn measure_text(&mut self, _: &TextMeasureReq) -> Size { Size::new(30., 12.) }
        fn request_frame(&mut self) {}
        fn start_http(&mut self, _: &HttpReq) {}
        fn invoke_module(&mut self, _: &ModuleCall) {}
    }

    unsafe {
        let mut doc = Doc::new_with_host(Arena::default(), ROOT);
        let root = doc.root;
        append(&mut doc, root, Tag::View);
        let panes = doc.create_custom_node(4210);
        doc.insert_node(doc.root, panes, null_mut());
        let nodes = [Tag::View, Tag::Text, Tag::Image].map(|tag| {
            let n = append(&mut doc, panes, tag);
            doc.set_attr(n, "style", Some("position:absolute;left:4px;top:9px;width:30px;height:12px"));
            n
        });
        doc.set_text(nodes[1], "slot");
        doc.set_style(nodes[0], StyleKey::ZIndex, 1., UNIT_POINT);
        doc.commit(320., 480.);
        let decode = |w: &[u32]| u64::from(w[0]) | (u64::from(w[1]) << 32);
        assert_eq!(doc.host.root_links.len(), 2);
        assert_eq!(doc.host.root_links[1].payload[2], 0, "only custom containers route source slots");
        assert_eq!(doc.host.links.len(), 3);
        for ((i, tag), link) in [(1, TEXT), (2, IMAGE), (0, DRAW_VIEW)].into_iter().zip(&doc.host.links) {
            assert_eq!((link.tag, link.payload[2]), (tag, i as u32), "source slot must survive paint ordering");
            assert_eq!(link.xywh, [4., 9., 30., 12.]);
            assert_eq!(decode(&link.node_id), u64::from((*nodes[i]).layout_id));
            assert_eq!(decode(&link.payload), (*nodes[i]).view.addr() as u64);
        }
        let n = nodes[0];
        for mask in [HANDLER_PRESS, 0] {
            doc.host.spans.clear();
            doc.set_handlers(n, mask);
            doc.commit(320., 480.);
            let expected = PaintSpan { flat: mask == 0, ..Default::default() };
            assert_eq!(doc.host.spans, [((*n).view.addr(), expected)]);
        }
    }
}
