//! Constructed histories for values ordinary random ranges cannot reach.

use crate::{
    ControlPatch, CustomPayload, Frame, HostCall, MockHostConfig, ModuleCall, NativeHostConfig,
    OwnedControlPatch, ResolvedImage, Size, TextMeasureReq,
};

fn send_payloads<H: NativeHostConfig>(host: &mut H, root: H::View, bytes: Option<&[u8]>) -> Size {
    let (ptr, len) = bytes.map_or((std::ptr::null(), 0), |b| (b.as_ptr(), b.len()));
    let null = H::null_view();
    host.set_focus(null, crate::FocusChange::Focus);
    host.insert_child(root, null, 0);
    host.remove_child(root, null);
    host.set_control(
        root,
        &ControlPatch {
            value_ptr: ptr,
            value_len: len,
            ..Default::default()
        },
    );
    host.set_image(
        root,
        &ResolvedImage {
            src_ptr: ptr,
            src_len: len,
            ..Default::default()
        },
    );
    host.set_custom(
        root,
        &CustomPayload {
            utf8_ptr: ptr,
            utf8_len: len,
            floats_ptr: std::ptr::null(),
            ..Default::default()
        },
    );
    host.invoke_module(&ModuleCall {
        module_ptr: ptr,
        module_len: len,
        ..Default::default()
    });
    host.measure_text(&TextMeasureReq {
        text_ptr: ptr,
        text_len: len,
        ..Default::default()
    })
}

/// Chromium 159.0.8154.6: five letters are 2.52 to 2.53 times as wide as their size, from 100 px down to 1 px, at a device
/// scale of 1, 2, 2.625 and 3.
#[test]
fn a_letter_of_the_mock_has_no_smallest_width() {
    let mut host = MockHostConfig::new();
    let widths = [100.0, 12.0, 1.5, 1.0, 0.5].map(|font_size| {
        let text = "ab cd";
        let size = host.measure_text(&TextMeasureReq {
            text_ptr: text.as_ptr(),
            text_len: text.len(),
            font_size,
            max_width: f32::INFINITY,
            ..Default::default()
        });
        size.width / font_size
    });
    assert!(widths.iter().all(|width| (width - 3.0).abs() < 1e-5), "five letters of 0.6 em: {widths:?}");
}

#[test]
fn null_views_and_payload_decoding_match_direct_dispatch() {
    let rtl = "🦀 مرحبا שלום";
    for (input, expected) in [
        (None, ""),
        (Some(&b""[..]), ""),
        (Some(rtl.as_bytes()), rtl),
        (Some(&b"x\xffy"[..]), ""),
        (Some(&b"\xf0\x9f\xa6"[..]), ""),
    ] {
        let mut direct = MockHostConfig::new();
        let root = direct.root_view();
        let size = send_payloads(&mut direct, root, input);
        let mut bridged = MockHostConfig::new();
        let view = std::ptr::without_provenance_mut(root.0);
        let actual = bridged.with_c_vtable(|vt| send_payloads(vt, view, input));
        assert_eq!(size, actual);
        assert_eq!(direct, bridged);

        // Pin the documented empty-string fallback even if both paths share a decoder.
        let state = &bridged.views[&root];
        assert_eq!(state.control.as_ref().unwrap().value, expected);
        assert_eq!(state.image.as_ref().unwrap().src, expected);
        let custom = state.custom.as_ref().unwrap();
        assert_eq!(custom.utf8, expected);
        assert!(custom.floats.is_empty());
        let [
            HostCall::InvokeModule { call },
            HostCall::MeasureText { req, .. },
        ] = &bridged.calls[6..]
        else {
            panic!("missing module or measurement")
        };
        assert_eq!(call.module, expected);
        assert_eq!(req.text, expected);
    }
}

fn send_floats<H: NativeHostConfig>(host: &mut H, view: H::View, x: f32, n: f64) -> Size {
    host.set_frame(view, x, -0.0, f32::INFINITY, f32::NEG_INFINITY);
    host.set_opacity_direct(view, x);
    host.set_control(
        view,
        &ControlPatch {
            numeric_value: n,
            min: f64::NEG_INFINITY,
            max: f64::INFINITY,
            step: -0.0,
            ..Default::default()
        },
    );
    let values = [x, -0.0, f32::NAN, f32::INFINITY, f32::NEG_INFINITY];
    host.set_custom(
        view,
        &CustomPayload {
            floats_ptr: values.as_ptr(),
            floats_len: values.len(),
            ..Default::default()
        },
    );
    host.measure_text(&TextMeasureReq {
        max_width: x,
        line_height: f32::INFINITY,
        ..Default::default()
    })
}

// Extract bits before comparing the rest with derived PartialEq. Replacing just
// the extracted fields avoids both NaN != NaN and -0 == +0 without reading padding.
#[derive(Debug, PartialEq)]
struct FloatBits {
    single: Vec<u32>,
    double: Vec<u64>,
}

impl FloatBits {
    fn record(&mut self, value: &mut f32) {
        self.single.push(std::mem::take(value).to_bits());
    }

    fn frame(&mut self, frame: &mut Frame) {
        for v in [&mut frame.x, &mut frame.y, &mut frame.w, &mut frame.h] {
            self.record(v);
        }
    }

    fn control(&mut self, patch: &mut OwnedControlPatch) {
        for v in [
            &mut patch.numeric_value,
            &mut patch.min,
            &mut patch.max,
            &mut patch.step,
        ] {
            self.double.push(std::mem::take(v).to_bits());
        }
    }

    fn size(&mut self, size: &mut Size) {
        self.record(&mut size.width);
        self.record(&mut size.height);
    }
}

fn observations(mut host: MockHostConfig, mut size: Size) -> (FloatBits, MockHostConfig) {
    let mut bits = FloatBits {
        single: vec![],
        double: vec![],
    };
    bits.size(&mut size);
    for call in &mut host.calls {
        match call {
            HostCall::SetFrame { frame, .. } => bits.frame(frame),
            HostCall::SetOpacityDirect { opacity, .. } => bits.record(opacity),
            HostCall::SetControl { patch, .. } => bits.control(patch),
            HostCall::SetCustom { payload, .. } => {
                for value in &mut payload.floats {
                    bits.record(value);
                }
            }
            HostCall::MeasureText { req, result } => {
                bits.record(&mut req.max_width);
                bits.record(&mut req.line_height);
                bits.size(result);
            }
            _ => panic!("unexpected float workload call: {call:?}"),
        }
    }
    let state = host.views.get_mut(&MockHostConfig::ROOT_ID).unwrap();
    bits.frame(state.frame.as_mut().unwrap());
    bits.record(state.opacity_direct.as_mut().unwrap());
    bits.control(state.control.as_mut().unwrap());
    for value in &mut state.custom.as_mut().unwrap().floats {
        bits.record(value);
    }
    (bits, host)
}

#[test]
fn float_dispatch_preserves_signed_zero_infinities_and_nan_payloads() {
    for (x, n) in [
        (0.0, 0.0),
        (-0.0, -0.0),
        (f32::NAN, f64::NAN),
        (
            f32::from_bits(0xffc0_1234),
            f64::from_bits(0xfff8_0000_0000_5678),
        ),
        (f32::INFINITY, f64::INFINITY),
        (f32::NEG_INFINITY, f64::NEG_INFINITY),
    ] {
        let mut direct = MockHostConfig::new();
        let root = direct.root_view();
        let size = send_floats(&mut direct, root, x, n);
        let mut bridged = MockHostConfig::new();
        let view = std::ptr::without_provenance_mut(root.0);
        let actual = bridged.with_c_vtable(|vt| send_floats(vt, view, x, n));
        assert_eq!(observations(direct, size), observations(bridged, actual));
    }
}

#[test]
fn float_check_rejects_zero_sign_and_nan_payload_changes() {
    let observe = |x, n| {
        let mut host = MockHostConfig::new();
        let size = send_floats(&mut host, MockHostConfig::ROOT_ID, x, n);
        observations(host, size)
    };
    assert_ne!(observe(-0.0, 0.0), observe(0.0, 0.0));
    assert_ne!(observe(0.0, -0.0), observe(0.0, 0.0));
    assert_ne!(
        observe(f32::NAN, 0.0),
        observe(f32::from_bits(0x7fc0_0001), 0.0)
    );
    assert_ne!(
        observe(0.0, f64::NAN),
        observe(0.0, f64::from_bits(0x7ff8_0000_0000_0001))
    );
}

#[test]
fn null_context_disables_every_mock_callback() {
    let mut host = MockHostConfig::new();
    // SAFETY: the mock stays exclusively borrowed. These callbacks explicitly
    // accept a null context as an inert table.
    let mut table = unsafe { host.as_c_vtable() };
    table.ctx = std::ptr::null_mut();
    let (views, sizes) = super::run_scripted_sequence(&mut table, std::ptr::null_mut());
    assert!(views.iter().all(|view| view.is_null()));
    assert_eq!(sizes, [Size::ZERO]);
    assert_eq!(host, MockHostConfig::new());
}
