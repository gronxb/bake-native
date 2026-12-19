use super::*;
use bake_host::*;
use bake_services::{Clock, FakeClock};

type Bridge = AndroidHostBridge<RecordingAndroidSink>;

#[test]
fn wire_layout_for_recycled_lists_and_handlers() {
    let mut host = Bridge::new(RecordingAndroidSink::default());
    let list = host.create_view(HostNodeKind::List, 0);
    let cfg = ListConfig {
        item_count: u32::MAX,
        item_height: 7.25,
        horizontal: 1,
        flags: 0x80000000,
    };
    host.set_list_config(list, &cfg);
    host.list_scroll_to(list, -3.5, true);
    let node = NodeId(0x12345678_90abcdef_u64 as usize);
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
            if usize::BITS == 64 { 0x12345678 } else { 0 },
            -1,
        ]
    );
    assert_eq!(batch.floats, [7.25, -3.5]);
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
        ResolvedTextRun::from_str(&name, "serif", 0xff00_0102, 18.5, 700, 1, 2, -0.25, 24.),
        ResolvedTextRun::from_str(&hint, "", 0x80ee_aa22, 12., 500, 0, 1, 0.5, 15.),
    ];
    host.set_text(
        view,
        &ResolvedTextRuns::from_slice(&runs, 4, 3, 2, 1, 0, [1., 2., 3., 4.]),
    );
    host.set_text(view, &ResolvedTextRuns::default());
    host.set_image(
        view,
        &ResolvedImage::from_str(&name, 2, 0.25, 3., 0.75, -5., [4., 3., 2., 1.]),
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
                radius: 3.,
                opacity: 0.2,
                elevation: 22.,
            },
            gradient: GradientSpec {
                angle_deg: 67.,
                stop_count: 4,
                colors: [14, 15, 16, 17],
                stops: [0., 0.2, 0.4, 1.],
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
    host.set_focus(id, false);
    host.on_commit_end();
    assert_eq!(host.sink.batches.len(), 2);
    assert_eq!(decode_packed_batch(&host.sink.batches[0]), reference.calls);
    assert_eq!(
        decode_packed_batch(&host.sink.batches[1]),
        [HostCall::SetFocus {
            view: MockViewId(usize::MAX),
            focused: false
        }]
    );
}

#[test]
fn synchronous_calls_leave_pending_mutations_alone() {
    let clock = FakeClock::new(100);
    let mut host = AndroidHostBridge::with_clock(RecordingAndroidSink::default(), &clock);
    let now = host.prefetch.clock().now_ms();
    host.timers.set_timeout(now, 7, 99);
    assert!(host.timers.tick(clock.advance_ms(6)).is_empty());
    assert_eq!(host.timers.tick(clock.advance_ms(1))[0].payload, 99);
    let root = AndroidViewId::ROOT;
    host.set_focus(root, true);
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
