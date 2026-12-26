use super::*;
use bake_host::*;
use bake_services::{
    ClaimResult, Clock, FakeClock, FiredTimer, PrefetchEvent, PrefetchRequestMeta, ResponseHead,
    StreamId,
};

type Bridge = AndroidHostBridge<RecordingAndroidSink>;

pub(crate) mod builtins;
mod text_names;

/// Robolectric replays these batches. `UPDATE_ANDROID_BUILTINS=1` writes the file.
fn matches_fixture(batches: &[crate::batch::PackedCommitBatch], name: &str) {
    // Inputs use ASCII strings and finite floats, whose debug arrays are valid JSON.
    let json = batches
        .iter()
        .map(|b| {
            format!(
                "[{:?},\n{:?},\n{:?},\n{:?}]",
                b.ops, b.ints, b.floats, b.strings
            )
        })
        .collect::<Vec<_>>()
        .join(",\n");
    let json = format!("[{json}]\n");
    let path = format!("../../../android/bakenative/src/test/resources/{name}");
    if std::env::var_os("UPDATE_ANDROID_BUILTINS").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n"),
        json
    );
}

#[test]
fn document_builtin_batches_match_android_registry_fixture() {
    let mut doc = bake_core::doc::Doc::new_with_host(
        Bridge::new(RecordingAndroidSink { direct: Some(vec![]), ..Default::default() }),
        AndroidViewId::ROOT,
    );
    let batches = builtins::commits(&mut doc, |host| host.sink.batches.last().unwrap().clone());
    assert_eq!(doc.host.sink.batches.len(), 3);
    builtins::check(&batches);
}

#[test]
fn wire_layout_for_recycled_lists_and_handlers() {
    let mut host = Bridge::new(RecordingAndroidSink::default());
    host.begin_commit();
    let list = host.create_view(HostNodeKind::List, 0);
    let cfg = ListConfig {
        item_count: u32::MAX,
        item_height: 7.25,
        horizontal: 1,
        flags: 0x80000000,
        padding: [1., 2., 3., 4.],
        border: [0.5, 1.5, 2.5, 3.5],
    };
    host.set_list_config(list, &cfg);
    host.list_scroll_to(list, -3.5, true);
    let node = NodeId::from_bits(0x12345678_90abcdef);
    host.set_handlers(list, node, u32::MAX);
    assert!(host.sink.batches.is_empty());
    host.on_commit_end();
    let batch = &host.sink.batches[0];
    assert_eq!(batch.ops, [1, 14, 15, 16]);
    assert_eq!(
        batch.ints,
        [
            2,
            0,
            4,
            0,
            2,
            0,
            -1,
            1,
            i32::MIN,
            2,
            0,
            1,
            2,
            0,
            0x90abcdef_u32 as i32,
            0x12345678,
            -1,
        ]
    );
    assert_eq!(batch.floats, [7.25, 1., 2., 3., 4., 0.5, 1.5, 2.5, 3.5, -3.5]);
    assert!(batch.strings.is_empty());
    let view = MockViewId(2);
    assert_eq!(
        decode_packed_batch(batch),
        [
            HostCall::CreateView {
                returned: view,
                kind: HostNodeKind::List,
                custom_type: 0
            },
            HostCall::SetListConfig { view, cfg },
            HostCall::ListScrollTo {
                view,
                offset: -3.5,
                animated: true
            },
            HostCall::SetHandlers {
                view,
                node_id: node,
                mask: u32::MAX
            },
        ]
    );
}

// Each operand differs from adjacent ones so swapped arguments are visible.
// Drop every borrowed buffer before commit, as happens with core's temporaries.
fn write_payloads<H: NativeHostConfig>(host: &mut H, view: H::View) {
    let name = String::from("한글\0🌄");
    let hint = String::from("Example");
    let runs = [
        ResolvedTextRun::from_str(&name, "serif", 0xff00_0102, 18.5, 700, 1, 2, -0.25, 24.).with_synthesis(1),
        ResolvedTextRun::from_str(&hint, "", 0x80ee_aa22, 12., 500, 0, 1, 0.5, 15.).with_joins_previous(true),
    ];
    host.set_text(
        view,
        &ResolvedTextRuns::from_slice(&runs, 4, 3, 2, 1, 3, [1., 2., 3., 4.]).with_unbroken(true),
    );
    host.set_text(view, &ResolvedTextRuns::default());
    host.set_image(
        view,
        &ResolvedImage::from_str(&name, 2, 0.25, 6., 0.75, -5., [4., 3., 2., 1.]),
    );
    host.set_control(
        view,
        &ControlPatch {
            kind: ControlKind::Slider,
            value_ptr: name.as_ptr(),
            value_len: name.len(),
            placeholder_ptr: hint.as_ptr(),
            placeholder_len: hint.len(),
            placeholder_argb: 0xff00_0080,
            checked: 1,
            disabled: 0,
            read_only: 1,
            secure: 0,
            multiline: 1,
            numeric_value: 1. + f64::EPSILON,
            min: -f64::MAX,
            max: f64::MAX,
            step: f64::MIN_POSITIVE,
        },
    );
    let numbers = [f32::MIN, 2., f32::MAX];
    host.set_custom(
        view,
        &CustomPayload {
            custom_type_id: u32::MAX,
            utf8_ptr: name.as_ptr(),
            utf8_len: name.len(),
            floats_ptr: numbers.as_ptr(),
            floats_len: numbers.len(),
            accent_argb: 0xaa00_ffff,
        },
    );
    host.set_custom(view, &CustomPayload::default());
    host.set_a11y(
        view,
        &ResolvedA11y {
            role: 12,
            heading_level: 3,
            flags: 0x80000001,
            label_ptr: name.as_ptr(),
            label_len: name.len(),
            value_ptr: b"42".as_ptr(),
            value_len: 2,
            test_id_ptr: b"id".as_ptr(),
            test_id_len: 2,
            hint_ptr: hint.as_ptr(),
            hint_len: hint.len(),
        },
    );
    host.set_visual(
        view,
        &ResolvedVisual {
            bg_argb: 0xff00_ff00,
            radius: [1., 2., 3., 4.],
            border_curve: 1,
            border_width: 5.,
            border_widths: [6., 7., 8., 9.],
            border_argb: 0xffff_ffff,
            border_colors: [10, 11, 12, 13],
            border_style: 2,
            opacity: 0.75,
            shadow: ShadowSpec {
                color_argb: 0x8000_0000,
                offset_x: -2.,
                offset_y: -1.,
                radius: 10.,
                opacity: 0.3,
                elevation: 22.,
            },
            gradient: GradientSpec {
                angle_deg: 67.,
                stop_count: 4,
                colors: [14, 15, 16, 17],
                stops: [0., 0.2, 0.4, 0.8],
            },
            overflow_clip: true,
            z_index: -43,
            filter_blur: 0.9,
            backdrop_blur: 3.7,
            background_clip: 3,
        },
    );
    host.set_sticky(
        view,
        Some(&StickyConstraint {
            edge_mask: 15,
            inset_top: 1.,
            inset_right: 2.,
            inset_bottom: 3.,
            inset_left: 4.,
            flow_x: 5.,
            flow_y: 6.,
            flow_w: 7.,
            flow_h: 8.,
            limit_x: 9.,
            limit_y: 10.,
            limit_w: 11.,
            limit_h: 12.,
        }),
    );
    host.set_sticky(view, None);
    host.set_transform(
        view,
        &Transform2D {
            a: 1.,
            b: 2.,
            c: 3.,
            d: 4.,
            tx: 5.,
            ty: 6.,
        },
        7.,
        8.,
    );
}

#[test]
fn wire_layout_for_tree_and_view_mutations() {
    // Together with the list and handler fixture, pin all 20 numeric tags and
    // operands independently of both the tag constants and the Rust decoder.
    let mut host = Bridge::new(RecordingAndroidSink::default());
    let root = AndroidViewId::ROOT;
    host.begin_commit();
    let view = host.create_view(HostNodeKind::Custom, 501);
    host.insert_child(root, view, 7);
    host.set_frame(view, 11., 12., 13., 14.);
    write_payloads(&mut host, view);
    host.set_scroll_to(view, 15., 16., true);
    host.set_focus(view, FocusChange::Blur);
    assert!(host.set_text_insets(view, [17., 18., 19., 20.], true));
    host.set_page_height(root, 21.);
    host.remove_child(root, view);
    host.release_view(view);
    host.on_commit_end();
    let batch = &host.sink.batches[0];
    assert_eq!(
        batch.ops,
        [1, 3, 5, 8, 8, 9, 10, 11, 11, 17, 6, 12, 12, 7, 13, 18, 19, 20, 4, 2]
    );
    let ints = [
        &[2, 0, 12, 501][..],      // create
        &[1, 0, 2, 0, 7],          // insert
        &[2, 0],                   // frame
        &[2, 0, 2, 4, 3, 2, 1, 3 | (1 << 4)], // text, text-transform with unbroken lines
        &[
            0xff00_0102u32 as i32,
            700,
            0b01_1, // font-synthesis: weight, italic
            2,
            0x80ee_aa22u32 as i32,
            500,
            0b1_11_0, // joins the run before, font-synthesis: weight style
            1,
        ],
        &[2, 0, 0, 0, 0, 0, 0, 0],                        // empty text
        &[2, 0, 2],                                       // image
        &[2, 0, 3, 0xff00_0080u32 as i32, 1, 0, 1, 0, 1], // control
        &[
            1,
            0x3ff0_0000,
            -1,
            -0x10_0001,
            -1,
            0x7fef_ffff,
            0,
            0x10_0000,
        ],
        &[2, 0, -1, 0xaa00_ffffu32 as i32, 3], // custom
        &[2, 0, 0, 0, 0],                      // empty custom
        &[2, 0, 12, 3, i32::MIN + 1],          // accessibility
        &[2, 0, 1, 15, 2, 0, 0], // set and clear sticky
        &[2, 0],                 // transform
        &[2, 0, 1, 2, 0, 0],     // scroll and focus
        &[2, 0, 1],              // text insets, unbroken lines
        &[1, 0],                 // page height
        &[1, 0, 2, 0, 2, 0],     // remove and release
    ]
    .concat();
    assert_eq!(batch.ints, ints);
    let floats = [
        &[11., 12., 13., 14.][..],                          // frame
        &[1., 2., 3., 4., 18.5, -0.25, 24., 12., 0.5, 15.], // text
        &[0.; 4],
        &[0.25, 6., 0.75, -5., 4., 3., 2., 1.],      // image
        &[f32::MIN, 2., f32::MAX],                   // custom
        &[1., 2., 3., 4., 5., 6., 7., 8., 9., 10., 11., 12.], // sticky
        &[1., 2., 3., 4., 5., 6., 7., 8.],                    // transform
        &[15., 16.],                                          // scroll
        &[17., 18., 19., 20.],                                // text insets
        &[21.],                                               // page height
    ]
    .concat();
    assert_float_bits(&batch.floats, &floats);
    let name = "한글\0🌄";
    assert_eq!(
        batch.strings,
        [
            name, "serif", "Example", "", name, name, "Example", name, "", name, "42", "id",
            "Example"
        ]
    );
}

fn assert_float_bits(actual: &[f32], expected: &[f32]) {
    let bits = |values: &[f32]| values.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
    assert_eq!(bits(actual), bits(expected));
}

#[test]
fn exceptional_float_bits_survive_both_wire_representations() {
    let mut host = Bridge::new(RecordingAndroidSink::default());
    let view = AndroidViewId::ROOT;
    let mut narrow = [
        0.,
        -0.,
        f32::INFINITY,
        f32::NEG_INFINITY,
        f32::from_bits(0x7fc0_1234),
        f32::from_bits(0xffc5_6789),
    ];
    let mut wide = [
        0.,
        -0.,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::from_bits(0x7ff8_0123_4567_89ab),
        f64::from_bits(0xfffa_bcde_f012_3456),
    ];
    for i in 0..narrow.len() {
        host.set_frame(view, narrow[0], narrow[1], narrow[2], narrow[3]);
        let flags = [1, 2, 4, 8, 16].map(|bit| u8::from((1 << i) == bit));
        host.set_control(
            view,
            &ControlPatch {
                checked: flags[0],
                disabled: flags[1],
                read_only: flags[2],
                secure: flags[3],
                multiline: flags[4],
                numeric_value: wide[0],
                min: wide[1],
                max: wide[2],
                step: wide[3],
                ..Default::default()
            },
        );
        host.on_commit_end();
        let batch = &host.sink.batches[i];
        assert_float_bits(&batch.floats, &narrow[..4]);
        assert_eq!(&batch.ints[6..11], &flags.map(i32::from));
        for (words, number) in batch.ints[11..].chunks_exact(2).zip(wide) {
            let [lo, hi] = [words[0].to_le_bytes(), words[1].to_le_bytes()];
            assert_eq!([lo, hi].concat(), number.to_le_bytes());
        }
        let decoded = decode_packed_batch(batch);
        let [
            HostCall::SetFrame { frame, .. },
            HostCall::SetControl { patch, .. },
        ] = &decoded[..]
        else {
            panic!("{decoded:?}")
        };
        assert_float_bits(&[frame.x, frame.y, frame.w, frame.h], &narrow[..4]);
        assert_eq!(
            [
                patch.checked,
                patch.disabled,
                patch.read_only,
                patch.secure,
                patch.multiline
            ],
            flags
        );
        let values = [patch.numeric_value, patch.min, patch.max, patch.step];
        assert_eq!(values.map(f64::to_bits), wide.map(f64::to_bits)[..4]);
        narrow.rotate_left(1);
        wide.rotate_left(1);
    }
}

#[test]
fn borrowed_payloads_survive_until_replay_and_lanes_reset_together() {
    let mut host = Bridge::new(RecordingAndroidSink::default());
    let mut reference = MockHostConfig::new();
    write_payloads(&mut host, AndroidViewId::ROOT);
    write_payloads(&mut reference, MockHostConfig::ROOT_ID);
    host.on_commit_end();
    host.on_commit_end();
    let id = AndroidViewId(usize::MAX);
    assert_eq!(Bridge::view_from_raw(Bridge::view_to_raw(id)), id);
    assert!(Bridge::view_to_raw(Bridge::null_view()).is_null());
    host.set_focus(id, FocusChange::Blur);
    host.on_commit_end();
    assert_eq!(host.sink.batches.len(), 2);
    assert_eq!(decode_packed_batch(&host.sink.batches[0]), reference.calls);
    assert_eq!(
        decode_packed_batch(&host.sink.batches[1]),
        [HostCall::SetFocus {
            view: MockViewId(usize::MAX),
            focused: FocusChange::Blur
        }]
    );
}

#[test]
fn synchronous_calls_leave_pending_mutations_alone() {
    let clock = FakeClock::new(100);
    let mut host = AndroidHostBridge::with_clock(RecordingAndroidSink::default(), &clock);
    let now = host.prefetch.clock().now_ms();
    let cancelled = host.timers.set_timeout(now, 5, 98);
    let id = host.timers.set_timeout(now, 7, 99);
    assert!(host.timers.clear_timer(cancelled));
    assert!(host.timers.tick(clock.advance_ms(6)).is_empty());
    assert_eq!(
        host.timers.tick(clock.advance_ms(1)),
        [FiredTimer {
            id,
            payload: 99,
            is_interval: false
        }]
    );
    assert_eq!(host.timers.pending_timer_count(), 0);
    let root = AndroidViewId::ROOT;
    host.begin_commit();
    host.set_focus(root, FocusChange::Focus);
    let t = Transform2D {
        tx: 5.,
        ..Default::default()
    };
    host.set_transform_direct(root, &t, 0.25, 0.75);
    host.set_opacity_direct(root, 0.5);
    let size = host.measure_text(&TextMeasureReq::default());
    host.request_frame();
    host.start_http(&HttpReq {
        request_id: 12,
        ..Default::default()
    });
    host.invoke_module(&ModuleCall {
        call_id: 34,
        ..Default::default()
    });
    assert_eq!(host.sink.transforms, [(root, t, 0.25, 0.75)]);
    assert_eq!(host.sink.opacities, [(root, 0.5)]);
    assert!(matches!(&host.sink.services.calls[..], [
        HostCall::MeasureText {result, ..}, HostCall::RequestFrame,
        HostCall::StartHttp {req}, HostCall::InvokeModule {call}
    ] if *result == size && size.height > 0. && req.request_id == 12 && call.call_id == 34));
    assert!(host.sink.batches.is_empty());
    host.on_commit_end();
    assert_eq!(host.sink.batches[0].ops, [18]);
    assert_eq!(
        host.sink.events,
        [
            SinkEvent::DirectTransform(root, t, 0.25, 0.75),
            SinkEvent::DirectOpacity(root, 0.5),
            SinkEvent::MeasureText,
            SinkEvent::RequestFrame,
            SinkEvent::StartHttp(12),
            SinkEvent::InvokeModule(34),
            SinkEvent::Flush(host.sink.batches[0].clone()),
        ]
    );
}

#[test]
fn each_focus_change_has_its_own_value_on_the_wire() {
    use FocusChange::*;
    for (value, change) in [Blur, Focus, FocusWithoutKeyboard, ShowKeyboard].into_iter().enumerate() {
        let mut host = Bridge::new(RecordingAndroidSink::default());
        host.set_focus(AndroidViewId(7), change);
        host.on_commit_end();
        let batch = &host.sink.batches[0];
        assert_eq!(batch.ints.last(), Some(&(value as i32)), "{change:?}");
        assert_eq!(decode_packed_batch(batch), [HostCall::SetFocus { view: MockViewId(7), focused: change }]);
    }
}

#[test]
fn completed_prefetch_replays_once_without_flushing_views() {
    let mut host =
        AndroidHostBridge::with_clock(RecordingAndroidSink::default(), FakeClock::new(0));
    host.begin_commit();
    host.set_focus(AndroidViewId::ROOT, FocusChange::Focus);
    let url = "https://example.org/data";
    let id = host.prefetch.start(PrefetchRequestMeta {
        method: "GET".into(),
        canonical_url: url.into(),
        credentials: "omit".into(),
        declared_headers: vec![],
        host_injected_headers: vec![],
        refreshed_headers: vec![],
        body: None,
        ttl_ms: 1000,
    });
    let head = ResponseHead {
        status: 200,
        final_url: url.into(),
        redirected: false,
        headers: vec![],
    };
    assert_eq!(host.prefetch.on_head(id, head.clone()), None);
    assert_eq!(host.prefetch.on_chunk(id, vec![1, 2]), None);
    assert_eq!(host.prefetch.on_chunk(id, vec![3]), None);
    assert_eq!(host.prefetch.on_complete(id), None);
    let mut claim = |stream| {
        host.prefetch
            .claim("GET", url, "omit", &[], None, StreamId(stream))
    };
    use PrefetchEvent::*;
    assert_eq!(
        claim(1),
        ClaimResult::HitCompleted {
            events: vec![Head(head), Chunk(vec![1, 2]), Chunk(vec![3]), End],
        }
    );
    assert_eq!(claim(2), ClaimResult::Miss);
    assert!(host.has_pending_commit());
    assert!(host.sink.events.is_empty());
}

#[test]
fn decoder_rejects_corruption_in_each_lane() {
    let mut host = Bridge::new(RecordingAndroidSink::default());
    write_payloads(&mut host, AndroidViewId::ROOT);
    host.on_commit_end();
    let original = &host.sink.batches[0];
    for lane in 0..5 {
        let mut bad = original.clone();
        match lane {
            0 => {
                bad.ops[0] = 255;
            }
            1 => {
                bad.ints.pop();
            }
            2 => {
                bad.floats.pop();
            }
            3 => {
                bad.strings.pop();
            }
            _ => bad.ints.push(42),
        }
        assert!(std::panic::catch_unwind(|| decode_packed_batch(&bad)).is_err());
    }
}
