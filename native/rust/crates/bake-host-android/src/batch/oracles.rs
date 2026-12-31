//! The Phase 3A Android contract covers the bridge and packed codec at the sink
//! boundary. The zero-hop host rules in AGENTS.md govern these histories.
//!
//!     doc.commit(320., 480.)                 // one ordered batch for changed views
//!     doc.set_transform_direct(node, t)      // immediate, like direct opacity
//!     doc.focus_node(input, true)            // immediate outside an explicit commit
//!     doc.tick_motion_and_flush(50.)         // frame delivered before return
//!     drop(doc)                              // detach and release delivered
//!     doc.set_text(fixed, "changed")         // only text at the next commit
//!     load_baked(&mut doc, &bytes, Some(7))  // full tree at the first commit
//!
//! For every nonempty commit the decoded mutations must match the unbatched
//! host calls exactly, including calls made before the tree walk. A list must
//! already be mounted to scroll, so reconfigure a live list while mounting a
//! second one. For every direct write to a mounted static leaf, the sink must
//! observe the new value before commit with no batch or layout. For every
//! fixed-box text change, exactly one text write crosses the boundary without
//! layout. For every successful snapshot mount, the first batch contains the
//! full hierarchy and content. Direct writes follow creation and any older
//! conflicting visual or geometry on their target. Outside a commit, each
//! scroll, focus or blur reaches the sink before the command returns. Every motion frame and teardown must drain its pending mutations.
//!
//! Compare the same inputs on the independent, synchronous MockHostConfig and
//! check the requested effects separately so two empty traces cannot agree.
//! These tests stop at AndroidFlushSink. Kotlin view application is separate.
#![allow(unsafe_op_in_unsafe_fn)]
use super::{
    AndroidFlushSink, AndroidHostBridge, AndroidViewId, PackedCommitBatch, RecordingAndroidSink,
    SinkEvent, decode_packed_batch,
};
use bake_core::{
    baked::{encode_baked_from_doc, load_baked},
    doc::Doc,
    motion::{ActiveTransition, Easing, MotionProp},
    node::Node,
    style::Transform2D,
    style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::{
    FocusChange, HostCall as Op, HostNodeKind, ListConfig, MockHostConfig, MockViewId, NativeHostConfig,
    Transform2D as HostTransform,
};

type Android = AndroidHostBridge<RecordingAndroidSink>;

fn android() -> Box<Doc<Android>> {
    Doc::new_with_host(
        Android::new(RecordingAndroidSink::default()),
        AndroidViewId::ROOT,
    )
}

fn reference() -> Box<Doc<MockHostConfig>> {
    Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID)
}

unsafe fn append<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, kind: Tag) -> *mut Node {
    let node = doc.create_baked_node(kind);
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

// The unbatched host observes each borrowed payload synchronously. Exclude
// measurement (a synchronous query) and the commit boundary itself.
fn compare_commit(actual: &mut Doc<Android>, model: &mut Doc<MockHostConfig>) -> Vec<Op> {
    assert!(actual.host.sink.batches.is_empty(), "early flush");
    unsafe {
        model.commit(320., 480.);
        actual.commit(320., 480.);
    }
    let mut expected = std::mem::take(&mut model.host.calls);
    assert_eq!(expected.pop(), Some(Op::OnCommitEnd));
    expected.retain(|op| !matches!(op, Op::MeasureText { .. }));
    let batches = std::mem::take(&mut actual.host.sink.batches);
    assert_eq!(batches.len(), 1);
    let mut decoded = decode_packed_batch(&batches[0]);
    let mut heights = vec![];
    decoded.retain(|op| match op {
        Op::SetPageHeight { height, .. } => {
            heights.push(*height);
            false
        }
        _ => true,
    });
    assert_eq!(decoded, expected);
    assert_eq!(heights, std::mem::take(&mut model.host.page_heights));
    assert_eq!(actual.layout_runs, model.layout_runs);
    actual.host.on_commit_end();
    assert!(actual.host.sink.batches.is_empty(), "empty commit flushed");
    decoded
}

unsafe fn mount_list<H: NativeHostConfig>(doc: &mut Doc<H>) -> *mut Node {
    let list = append(doc, doc.root, Tag::List);
    doc.set_style(list, StyleKey::Height, 60., UNIT_POINT);
    doc.set_list_config(
        list,
        &ListConfig {
            item_count: 20,
            item_height: 16.,
            ..Default::default()
        },
    );
    list
}

unsafe fn populate<H: NativeHostConfig>(
    doc: &mut Doc<H>,
    list: *mut Node,
    cfg: ListConfig,
    title: &str,
) -> (*mut Node, *mut Node, *mut Node) {
    doc.list_scroll_to(list, 35.5, cfg.horizontal != 0);
    doc.set_list_config(list, &cfg);
    let panel = append(doc, doc.root, Tag::View);
    doc.set_handlers(panel, HANDLER_PRESS);
    doc.set_attr(panel, "aria-label", Some(title));
    doc.set_style(panel, StyleKey::TranslateX, 3.25, UNIT_POINT);
    let scroll = append(doc, panel, Tag::ScrollView);
    doc.set_style(scroll, StyleKey::Height, 50., UNIT_POINT);
    let label = append(doc, scroll, Tag::Text);
    doc.set_style(label, StyleKey::Position, 3., UNIT_POINT);
    doc.set_style(label, StyleKey::Top, 4., UNIT_POINT);
    doc.set_text(label, title);
    let image = append(doc, scroll, Tag::Image);
    doc.set_style(image, StyleKey::Height, 240., UNIT_POINT);
    doc.set_style(image, StyleKey::FlexShrink, 0., UNIT_POINT);
    doc.set_image_source(image, "photo.png");
    let other = append(doc, panel, Tag::List);
    doc.set_list_config(other, &cfg);
    let input = append(doc, panel, Tag::TextInput);
    doc.set_attr(input, "value", Some(title));
    doc.set_attr(input, "placeholder", Some("write"));
    let toggle = append(doc, panel, Tag::Switch);
    doc.set_attr(toggle, "checked", Some("true"));
    let custom = append(doc, panel, Tag::Custom);
    doc.set_custom_type(custom, 501);
    doc.set_custom_payload(custom, title);
    doc.set_custom_floats(custom, &[-1.25, 0., 42.]);
    (scroll, input, custom)
}

unsafe fn interact<H: NativeHostConfig>(
    doc: &mut Doc<H>,
    (scroll, input, custom): (*mut Node, *mut Node, *mut Node),
) {
    doc.focus_node(input, true);
    doc.scroll_to(scroll, 0., 20., true);
    doc.remove_node((*custom).parent, custom);
}

#[test]
fn single_flush_reconstructs_all_mutations_in_order() {
    for (horizontal, title) in [(0, "Header"), (1, "서울 🌄")] {
        unsafe {
            let (mut a, mut m) = (android(), reference());
            let (list, base) = (mount_list(&mut a), mount_list(&mut m));
            compare_commit(&mut a, &mut m);
            let cfg = ListConfig {
                item_count: 128,
                item_height: 23.5,
                horizontal,
                flags: 1,
                column_gap: 0.0,
                row_gap: 0.0,
            };
            a.host.begin_commit();
            let live = populate(&mut a, list, cfg, title);
            let original = populate(&mut m, base, cfg, title);
            let ops = compare_commit(&mut a, &mut m);
            use HostNodeKind::*;
            for kind in [
                View, Text, Image, ScrollView, List, TextInput, Switch, Custom,
            ] {
                assert!(
                    ops.iter()
                        .any(|op| matches!(op, Op::CreateView {kind: k, ..} if *k == kind)),
                    "{kind:?}"
                );
            }
            macro_rules! saw {
                ($ops:expr, $p:pat $(if $guard:expr)?) => {
                    assert!($ops.iter().any(|op| matches!(op, $p $(if $guard)?)), "{}", stringify!($p))
                };
            }
            saw!(ops, Op::ListScrollTo {view: MockViewId(2), offset: 35.5, animated} if *animated == (horizontal != 0));
            saw!(ops, Op::SetListConfig {view: MockViewId(2), cfg: value} if *value == cfg);
            saw!(
                ops,
                Op::SetSticky {
                    sticky: Some(_),
                    ..
                }
            );
            saw!(ops, Op::SetText {runs, ..} if runs.runs[0].text == title);
            saw!(ops, Op::SetImage {image, ..} if image.src == "photo.png");
            saw!(ops, Op::SetControl {patch, ..} if patch.value == title && patch.placeholder == "write");
            saw!(ops, Op::SetControl {patch, ..} if patch.checked == 1);
            saw!(ops, Op::SetCustom {payload, ..} if payload.utf8 == title && payload.floats == [-1.25, 0., 42.]);
            saw!(
                ops,
                Op::SetHandlers {
                    mask: HANDLER_PRESS,
                    ..
                }
            );
            saw!(ops, Op::SetA11y {a11y, ..} if a11y.label == title);
            saw!(ops, Op::SetTransform {transform, ..} if transform.tx == 3.25);
            saw!(ops, Op::SetFrame { .. });
            saw!(ops, Op::SetVisual { .. });
            a.host.begin_commit();
            interact(&mut a, live);
            interact(&mut m, original);
            let changes = compare_commit(&mut a, &mut m);
            saw!(changes, Op::SetFocus { focused: FocusChange::Focus, .. });
            saw!(
                changes,
                Op::SetScrollTo {
                    y: 20.,
                    animated: true,
                    ..
                }
            );
            saw!(changes, Op::RemoveChild { .. });
            saw!(changes, Op::ReleaseView { .. });

            // Even without a dirty tree, an explicitly grouped sequence must
            // reach the sink exactly once and perform no layout.
            a.host.begin_commit();
            let before = a.layout_runs;
            a.list_scroll_to(list, 0., false);
            a.focus_node(std::ptr::null_mut(), false);
            a.scroll_to(live.0, 0., 0., false);
            assert!(a.host.has_pending_commit());
            assert!(a.host.sink.batches.is_empty());
            a.commit(320., 480.);
            assert_eq!(a.layout_runs, before);
            assert!(!a.host.has_pending_commit());
            assert_eq!(a.host.sink.batches.len(), 1);
            let pending = decode_packed_batch(&a.host.sink.batches[0]);
            assert!(
                matches!(
                    &pending[..],
                    [
                        Op::ListScrollTo {
                            view: MockViewId(2),
                            offset: 0.,
                            animated: false
                        },
                        Op::SetFocus { focused: FocusChange::Blur, .. },
                        Op::SetScrollTo {
                            x: 0.,
                            y: 0.,
                            animated: false,
                            ..
                        },
                    ]
                ),
                "{pending:?}"
            );
        }
    }
}

// A text of one run, then a text whose first three runs have a value of their own
// and whose last one inherits.
unsafe fn synthesis_texts<H: NativeHostConfig>(doc: &mut Doc<H>) -> [*mut Node; 2] {
    doc.load_stylesheet(
        ".weight { font-synthesis: weight; }
        .style { font-synthesis: style; }
        .none { font-synthesis: none; }",
    );
    let single = append(doc, doc.root, Tag::Text);
    doc.set_text(single, "single");
    let mixed = append(doc, doc.root, Tag::Text);
    for class in ["weight", "style", "none", ""] {
        let run = append(doc, mixed, Tag::Text);
        doc.set_class_list(run, class);
        doc.set_text(run, "run ");
    }
    [single, mixed]
}

// A resize that breaks a line, or joins it again, changes nothing of the text but that one bit.
#[test]
fn the_unbroken_lines_cross_with_a_text_and_alone() {
    unsafe {
        let build = |spacing: f32| {
            let (mut a, mut m) = (android(), reference());
            let live = spaced_and_mixed_texts(&mut a, spacing);
            let original = spaced_and_mixed_texts(&mut m, spacing);
            ((a, live), (m, original))
        };
        for (spacing, single) in [(1., [true, false]), (0., [false, false])] {
            let ((mut a, live), (mut m, original)) = build(spacing);
            let sent = compare_commit(&mut a, &mut m);
            let told: Vec<_> = sent
                .iter()
                .filter_map(|op| match op {
                    Op::SetText { runs, .. } => Some(runs.unbroken),
                    _ => None,
                })
                .collect();
            assert_eq!(told, [single[0], true], "spacing {spacing}");
            for (width, single, paragraph) in [(50., single[1], false), (200., single[0], true)] {
                a.set_style(live, StyleKey::Width, width, UNIT_POINT);
                m.set_style(original, StyleKey::Width, width, UNIT_POINT);
                let sent = compare_commit(&mut a, &mut m);
                assert!(!sent.iter().any(|op| matches!(op, Op::SetText { .. })), "{width} px: a text again");
                let told: Vec<_> = sent
                    .iter()
                    .filter_map(|op| match op {
                        Op::SetTextInsets { unbroken, .. } => Some(*unbroken),
                        _ => None,
                    })
                    .collect();
                let expected = if spacing == 0. { vec![paragraph] } else { vec![single, paragraph] };
                assert_eq!(told, expected, "spacing {spacing}, {width} px");
            }
        }
    }
}

// A text of one style and one of two, in a column of 200 px. Each is 54 px wide without spacing.
unsafe fn spaced_and_mixed_texts<H: NativeHostConfig>(doc: &mut Doc<H>, spacing: f32) -> *mut Node {
    let column = append(doc, doc.root, Tag::View);
    doc.set_style(column, StyleKey::Width, 200., UNIT_POINT);
    let single = append(doc, column, Tag::Text);
    doc.set_style(single, StyleKey::FontSize, 10., UNIT_POINT);
    doc.set_style(single, StyleKey::LetterSpacing, f64::from(spacing), UNIT_POINT);
    doc.set_text(single, "abcd efgh");
    let mixed = append(doc, column, Tag::Text);
    doc.set_style(mixed, StyleKey::FontSize, 10., UNIT_POINT);
    for part in ["abcd ", "efgh"] {
        let run = append(doc, mixed, Tag::Text);
        doc.set_text(run, part);
    }
    column
}

// Every commit after the first changes nothing but the value. `weight` and `style` alone are the
// values that show a swap of the two bits, so each is on a text and on a run.
#[test]
fn each_run_crosses_with_its_own_font_synthesis() {
    unsafe {
        let (mut a, mut m) = (android(), reference());
        let (live, original) = (synthesis_texts(&mut a), synthesis_texts(&mut m));
        for (class, own) in [("weight", 1), ("style", 2), ("none", 0), ("", 3)] {
            for i in 0..2 {
                a.set_class_list(live[i], class);
                m.set_class_list(original[i], class);
            }
            let sent: Vec<Vec<u8>> = compare_commit(&mut a, &mut m)
                .iter()
                .filter_map(|op| match op {
                    Op::SetText { runs, .. } => {
                        Some(runs.runs.iter().map(|run| run.synthesis).collect())
                    }
                    _ => None,
                })
                .collect();
            assert_eq!(sent, [vec![own], vec![1, 2, 0, own]], "{class:?}");
        }
    }
}

#[test]
fn idle_commands_reach_the_sink_without_another_renderer_commit() {
    unsafe {
        let (mut a, mut m) = (android(), reference());
        let (list, base) = (mount_list(&mut a), mount_list(&mut m));
        compare_commit(&mut a, &mut m);
        a.host.begin_commit();
        let (scroll, input, _) = populate(&mut a, list, ListConfig::default(), "idle");
        let (scroll_ref, input_ref, _) = populate(&mut m, base, ListConfig::default(), "idle");
        compare_commit(&mut a, &mut m);
        let layouts = a.layout_runs;
        let check = |a: &mut Doc<Android>, m: &mut Doc<MockHostConfig>| {
            let batches = std::mem::take(&mut a.host.sink.batches);
            assert_eq!(batches.len(), 1);
            let expected = std::mem::take(&mut m.host.calls);
            assert_eq!(expected.len(), 1);
            assert_eq!(decode_packed_batch(&batches[0]), expected);
            assert!(!a.host.has_pending_commit());
            assert_eq!(a.layout_runs, layouts);
        };
        a.scroll_to(scroll, 0., 20., false);
        m.scroll_to(scroll_ref, 0., 20., false);
        check(&mut a, &mut m);
        a.focus_node(input, true);
        m.focus_node(input_ref, true);
        check(&mut a, &mut m);
        // The field has the focus and the keyboard is closed.
        a.focus_node_from_script(input);
        m.focus_node_from_script(input_ref);
        assert!(matches!(m.host.calls[..], [Op::SetFocus { focused: FocusChange::ShowKeyboard, .. }]));
        check(&mut a, &mut m);
        a.focus_node(std::ptr::null_mut(), false);
        m.focus_node(std::ptr::null_mut(), false);
        check(&mut a, &mut m);
        a.list_scroll_to(list, 23., true);
        m.list_scroll_to(base, 23., true);
        check(&mut a, &mut m);
    }
}

unsafe fn fixed_text(doc: &mut Doc<Android>) -> *mut Node {
    let node = append(doc, doc.root, Tag::Text);
    doc.set_style(node, StyleKey::Width, 100., UNIT_POINT);
    doc.set_style(node, StyleKey::Height, 28., UNIT_POINT);
    doc.set_style(node, StyleKey::Position, 4., UNIT_POINT);
    doc.set_text(node, "initial");
    doc.commit(320., 480.);
    assert_eq!(doc.host.sink.batches.len(), 1);
    doc.host.sink.batches.clear();
    node
}

#[test]
fn consecutive_motion_frames_finish_before_the_next_direct_write() {
    unsafe {
        let mut doc = android();
        let node = fixed_text(&mut doc);
        let before = doc.layout_runs;
        doc.host.sink.events.clear();
        doc.start_transition(ActiveTransition {
            node,
            prop: MotionProp::TranslateX,
            prop_name: "transform".into(),
            start_ms: 0.,
            duration_ms: 100.,
            delay_ms: 0.,
            easing: Easing::Linear,
            from: 0.,
            to: 32.,
            from_color: 0,
            to_color: 0,
            is_animation: false,
            animation_name: String::new(),
        });
        for (time, tx) in [(25., 8_f32), (50., 16.), (75., 24.), (100., 32.)] {
            assert!(doc.tick_motion_and_flush(time));
            assert!(!doc.host.has_pending_commit(), "unflushed frame at {time}");
            assert_eq!(doc.layout_runs, before);
            let events = std::mem::take(&mut doc.host.sink.events);
            let [SinkEvent::Flush(batch)] = events.as_slice() else {
                panic!("{events:?}")
            };
            let ops = decode_packed_batch(batch);
            assert!(
                matches!(&ops[..], [Op::SetTransform {view: MockViewId(2), transform, ..}]
                if transform.tx.to_bits() == tx.to_bits()),
                "{ops:?}"
            );
        }
        let t = Transform2D {
            tx: -7.,
            ..Default::default()
        };
        assert!(doc.set_transform_direct(node, t));
        doc.host.on_commit_end();
        assert_eq!(
            doc.host.sink.events,
            [SinkEvent::DirectTransform(
                AndroidViewId(2),
                t.into(),
                50.,
                50.
            )]
        );
    }
}

struct Capture<'a>(&'a mut Vec<Vec<Op>>);

impl AndroidFlushSink for Capture<'_> {
    fn flush_batch(&mut self, batch: &PackedCommitBatch) {
        self.0.push(decode_packed_batch(batch));
    }
    fn set_transform_direct(&mut self, _: AndroidViewId, _: &HostTransform, _: f32, _: f32) {
        unreachable!()
    }
    fn set_opacity_direct(&mut self, _: AndroidViewId, _: f32) {
        unreachable!()
    }
    fn measure_text(&mut self, _: &bake_host::TextMeasureReq) -> bake_host::Size {
        unreachable!()
    }
    fn request_frame(&mut self) {
        unreachable!()
    }
    fn start_http(&mut self, _: &bake_host::HttpReq) {
        unreachable!()
    }
    fn invoke_module(&mut self, _: &bake_host::ModuleCall) {
        unreachable!()
    }
}

#[test]
fn document_drop_delivers_detach_and_release_once() {
    for count in [1, 3] {
        let mut batches = vec![];
        let host = AndroidHostBridge::new(Capture(&mut batches));
        let mut doc = Doc::new_with_host(host, AndroidViewId::ROOT);
        let root = doc.root;
        unsafe {
            for _ in 0..count {
                append(&mut doc, root, Tag::View);
            }
            doc.commit(320., 480.);
        }
        drop(doc);
        assert_eq!(batches.len(), 2);
        let mut expected = Vec::new();
        let parent = MockViewId(1);
        for child in (2..2 + count).map(MockViewId) {
            expected.push(Op::RemoveChild { parent, child });
            expected.push(Op::ReleaseView { view: child });
        }
        assert_eq!(batches[1], expected);
    }
}

#[test]
fn bridge_drop_delivers_only_outstanding_mutations() {
    for committed in [false, true] {
        let mut batches = vec![];
        let mut host = AndroidHostBridge::new(Capture(&mut batches));
        host.begin_commit();
        host.set_focus(AndroidViewId::ROOT, FocusChange::Focus);
        if committed {
            host.on_commit_end();
        }
        drop(host);
        assert_eq!(
            batches,
            [vec![Op::SetFocus {
                view: MockViewId(1),
                focused: FocusChange::Focus
            }]]
        );
    }
}

#[test]
fn queued_visual_or_geometry_precedes_a_direct_override_on_the_same_view() {
    use SinkEvent::*;
    for op in [5, 6, 7] {
        let mut host = Android::new(RecordingAndroidSink::default());
        let view = host.create_view(HostNodeKind::View, 0);
        host.on_commit_end();
        host.sink.events.clear();
        let t = HostTransform {
            tx: 42.,
            ..Default::default()
        };
        match op {
            5 => host.set_frame(view, 1., 2., 3., 4.),
            6 => host.set_visual(view, &Default::default()),
            _ => host.set_transform(view, &Default::default(), 0., 0.),
        }
        let direct = if op == 6 {
            host.set_opacity_direct(view, 0.7);
            DirectOpacity(view, 0.7)
        } else {
            host.set_transform_direct(view, &t, 0., 0.);
            DirectTransform(view, t, 0., 0.)
        };
        host.on_commit_end();
        assert!(
            matches!(&host.sink.events[..], [Flush(b), d] if b.ops == [op] && *d == direct),
            "{:?}",
            host.sink.events
        );
    }
}

#[test]
fn direct_writes_wait_only_for_creation_of_their_target() {
    use SinkEvent::*;
    for opacity_first in [false, true] {
        let mut host = Android::new(RecordingAndroidSink::default());
        let mounted = host.create_view(HostNodeKind::View, 0);
        host.on_commit_end();
        host.sink.events.clear();
        let first = host.create_view(HostNodeKind::Text, 0);
        let last = host.create_view(HostNodeKind::Image, 0);
        let t = HostTransform {
            tx: 12.,
            ..Default::default()
        };
        host.set_opacity_direct(mounted, 0.1);
        host.set_transform_direct(mounted, &t, 1., 2.);
        assert!(host.has_pending_commit());
        if opacity_first {
            host.set_opacity_direct(first, 0.3);
            host.set_transform_direct(last, &t, 3., 4.);
        } else {
            host.set_transform_direct(last, &t, 3., 4.);
            host.set_opacity_direct(first, 0.3);
        }
        assert!(!host.has_pending_commit());
        host.begin_commit();
        host.set_focus(first, FocusChange::Focus);
        host.set_opacity_direct(last, 0.5);
        host.on_commit_end();
        let mut writes = [DirectOpacity(first, 0.3), DirectTransform(last, t, 3., 4.)];
        if !opacity_first {
            writes.reverse();
        }
        let [a, b] = writes;
        assert_eq!(
            host.sink.events,
            [
                DirectOpacity(mounted, 0.1),
                DirectTransform(mounted, t, 1., 2.),
                Flush(PackedCommitBatch {
                    ops: vec![1, 1],
                    ints: vec![3, 0, 1, 0, 4, 0, 2, 0],
                    ..Default::default()
                }),
                a,
                b,
                DirectOpacity(last, 0.5),
                Flush(PackedCommitBatch {
                    ops: vec![18],
                    ints: vec![3, 0, 1],
                    ..Default::default()
                }),
            ]
        );
    }
}

#[test]
fn direct_view_ref_writes_are_immediate_and_never_replayed() {
    unsafe {
        let mut doc = android();
        let node = fixed_text(&mut doc);
        let before = doc.layout_runs;
        for opacity in [0.25, 1., 0., 0.7] {
            let t = Transform2D {
                tx: 1. + opacity,
                ty: -3.,
                ..Default::default()
            };
            assert!(doc.set_transform_direct(node, t));
            assert_eq!(
                doc.host.sink.transforms,
                [(AndroidViewId(2), t.into(), 50., 50.)]
            );
            doc.set_opacity_direct(node, opacity);
            assert_eq!(doc.host.sink.opacities, [(AndroidViewId(2), opacity)]);
            assert!(!doc.host.has_pending_commit());
            assert_eq!(doc.layout_runs, before);
            doc.host.sink.transforms.clear();
            doc.host.sink.opacities.clear();
            doc.commit(320., 480.);
            doc.host.on_commit_end();
            assert_eq!(doc.layout_runs, before);
            assert!(doc.host.sink.batches.is_empty());
            assert!(doc.host.sink.transforms.is_empty() && doc.host.sink.opacities.is_empty());
        }
    }
}

/// Nobody can scroll further for any of these texts: the window is higher than all their lines.
#[test]
fn fixed_text_updates_only_text_without_layout() {
    unsafe {
        let mut doc = android();
        let node = fixed_text(&mut doc);
        doc.set_style(node, StyleKey::LineHeight, 20., UNIT_POINT);
        doc.commit(320., 8000.);
        doc.host.sink.batches.clear();
        let before = doc.layout_runs;
        for text in ["short", "wide ".repeat(64).as_str(), "", "한글\0🌄"] {
            doc.set_text(node, text);
            assert!(doc.host.sink.batches.is_empty());
            assert!(doc.host.has_pending_commit());
            doc.commit(320., 8000.);
            assert!(!doc.host.has_pending_commit());
            assert_eq!(doc.layout_runs, before);
            assert!(after_text(&mut doc, text).is_empty());
        }
    }
}

/// The page ends with the text that runs out of the fixed box, so these texts run one layout each. The host gets
/// the text and the new height of the page, and no frame.
#[test]
fn fixed_text_that_runs_out_of_the_page_updates_text_and_page_height() {
    unsafe {
        let mut doc = android();
        let node = fixed_text(&mut doc);
        let end = doc.content_height();
        for (text, runs_out) in [("wide ".repeat(256).as_str(), true), ("short", false)] {
            let before = doc.layout_runs;
            doc.set_text(node, text);
            assert!(doc.host.sink.batches.is_empty());
            doc.commit(320., 480.);
            assert!(!doc.host.has_pending_commit());
            assert_eq!(doc.layout_runs, before + 1);
            assert_eq!(doc.content_height() > end, runs_out);
            let page = Op::SetPageHeight { view: MockViewId(1), height: doc.content_height() };
            assert_eq!(after_text(&mut doc, text), [page]);
        }
    }
}

/// The last commit sent one batch, with `text` for the view of [`fixed_text`] first. Returns what came after it.
fn after_text(doc: &mut Doc<Android>, text: &str) -> Vec<Op> {
    let batches = std::mem::take(&mut doc.host.sink.batches);
    assert_eq!(batches.len(), 1);
    let mut ops = decode_packed_batch(&batches[0]);
    let first = ops.remove(0);
    assert!(
        matches!(&first, Op::SetText {view: MockViewId(2), runs} if runs.runs.len() == 1 && runs.runs[0].text == text),
        "{first:?}"
    );
    ops
}

#[test]
fn first_frame_mounts_the_complete_binary_snapshot() {
    for count in [1, 3, 12] {
        unsafe {
            let mut source = reference();
            let root = source.root;
            let panel = append(&mut source, root, Tag::View);
            let titles: Vec<_> = (0..count).map(|i| format!("row {i} 🌄")).collect();
            for title in &titles {
                let label = append(&mut source, panel, Tag::Text);
                source.set_text(label, title);
            }
            let bytes = encode_baked_from_doc(&source, "", 0, 7, 320., 480.);
            let (mut a, mut m) = (android(), reference());
            load_baked(&mut a, &bytes, Some(7)).unwrap();
            load_baked(&mut m, &bytes, Some(7)).unwrap();
            let ops = compare_commit(&mut a, &mut m);
            let links: Vec<_> = ops
                .iter()
                .filter_map(|op| match op {
                    Op::InsertChild {
                        parent,
                        child,
                        index,
                    } => Some((parent.0, child.0, *index)),
                    _ => None,
                })
                .collect();
            assert_eq!(links.len(), count + 1);
            assert!(links.contains(&(1, 2, 0)));
            for i in 0..count {
                assert!(links.contains(&(2, i + 3, i as u32)));
            }
            let text: Vec<_> = ops
                .iter()
                .filter_map(|op| match op {
                    Op::SetText { runs, .. } => Some(&runs.runs[0].text),
                    _ => None,
                })
                .collect();
            assert_eq!(text, titles.iter().collect::<Vec<_>>());
        }
    }
}
