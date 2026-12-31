//! Focused unit tests for FFI types, geometry math, sticky math, and zero-hop C vtable behavior.

use std::ffi::c_void;

use crate::c_vtable::CHostVTable;
use crate::config::NativeHostConfig;
use crate::types::{
    ControlKind, ControlPatch, CustomPayload, GradientSpec, HostNodeKind, HttpReq, ModuleCall,
    NodeId, ResolvedA11y, ResolvedImage, ResolvedTextRun, ResolvedTextRuns, ResolvedVisual,
    ShadowSpec, Size, StickyConstraint, TextMeasureReq, Transform2D,
};

#[test]
fn empty_c_vtable_is_safe_noop() {
    let mut vt = CHostVTable::default();
    assert_eq!(CHostVTable::null_view(), std::ptr::null_mut());
    let v = vt.create_view(HostNodeKind::View, 0);
    assert!(v.is_null());
    vt.set_frame(v, 0.0, 0.0, 10.0, 10.0);
    vt.set_visual(v, &ResolvedVisual::default());
    vt.set_sticky(v, None);
    vt.set_opacity_direct(v, 0.5);
    vt.on_commit_end();
    vt.request_frame();
    assert_eq!(vt.measure_text(&TextMeasureReq::default()), Size::ZERO);
}

#[test]
fn c_vtable_direct_gpu_hotpath_dispatches_zero_hop() {
    #[repr(C)]
    struct Counter {
        opacity_calls: u32,
        last_opacity: f32,
        transform_calls: u32,
        last_tx: f32,
    }

    unsafe extern "C" fn on_opacity(ctx: *mut c_void, _view: *mut c_void, opacity: f32) {
        let c = unsafe { &mut *ctx.cast::<Counter>() };
        c.opacity_calls += 1;
        c.last_opacity = opacity;
    }

    unsafe extern "C" fn on_transform(
        ctx: *mut c_void,
        _view: *mut c_void,
        t: *const Transform2D,
        _ox: f32,
        _oy: f32,
    ) {
        let c = unsafe { &mut *ctx.cast::<Counter>() };
        c.transform_calls += 1;
        c.last_tx = unsafe { (*t).tx };
    }

    let mut counter = Counter {
        opacity_calls: 0,
        last_opacity: 0.0,
        transform_calls: 0,
        last_tx: 0.0,
    };
    let mut vt = CHostVTable {
        ctx: (&mut counter as *mut Counter).cast::<c_void>(),
        set_opacity_direct: Some(on_opacity),
        set_transform_direct: Some(on_transform),
        ..CHostVTable::default()
    };

    let view = std::ptr::without_provenance_mut(7);
    vt.set_opacity_direct(view, 0.75);
    let tr = Transform2D::compose(42.0, 0.0, 1.0, 1.0, 0.0, 0.0, 0.0);
    vt.set_transform_direct(view, &tr, 50.0, 50.0);

    assert_eq!(counter.opacity_calls, 1);
    assert_eq!(counter.last_opacity, 0.75);
    assert_eq!(counter.transform_calls, 1);
    assert_eq!(counter.last_tx, 42.0);
}

#[test]
fn ffi_abi_sizes_and_enum_roundtrips() {
    assert_eq!(std::mem::size_of::<HostNodeKind>(), 1);
    assert_eq!(std::mem::size_of::<ControlKind>(), 1);
    assert_eq!(std::mem::size_of::<NodeId>(), 8);

    for raw in 0..=255u8 {
        let kind = HostNodeKind::from_u8(raw);
        if (raw as usize) < HostNodeKind::COUNT {
            let k = kind.expect("in-range HostNodeKind");
            assert_eq!(k as u8, raw);
            assert!(!k.as_str().is_empty());
        } else {
            assert!(kind.is_none());
        }
    }
    for raw in 0..=5u8 {
        assert_eq!(ControlKind::from_u8(raw).expect("valid") as u8, raw);
    }
    assert!(ControlKind::from_u8(6).is_none());
}

#[test]
fn transform_and_sticky_geometry_laws() {
    assert!(Transform2D::IDENTITY.is_identity());
    let t = Transform2D::compose(10.0, 20.0, 2.0, 3.0, 0.0, 0.0, 0.0);
    assert!(!t.is_identity());
    assert_eq!(Transform2D::multiply(Transform2D::IDENTITY, t), t);
    assert_eq!(Transform2D::multiply(t, Transform2D::IDENTITY), t);

    let rot90 = Transform2D::compose(0.0, 0.0, 1.0, 1.0, std::f32::consts::FRAC_PI_2, 0.0, 0.0);
    let mid = Transform2D::interpolate_decomposed(Transform2D::IDENTITY, rot90, 0.5);
    assert!((mid.a.hypot(mid.b) - 1.0).abs() < 1e-4);
    assert!((mid.c.hypot(mid.d) - 1.0).abs() < 1e-4);

    let sticky_top = StickyConstraint {
        edge_mask: 1,
        inset_top: 10.0,
        flow_y: 100.0,
        flow_h: 50.0,
        limit_y: 0.0,
        limit_h: 300.0,
        ..StickyConstraint::default()
    };
    assert_eq!(
        sticky_top.offset_for_scroll(0.0, 0.0, 400.0, 800.0),
        (0.0, 0.0)
    );
    assert_eq!(
        sticky_top.offset_for_scroll(0.0, 150.0, 400.0, 800.0),
        (0.0, 60.0)
    );
    assert_eq!(
        sticky_top.offset_for_scroll(0.0, 500.0, 400.0, 800.0),
        (0.0, 150.0)
    );

    let fixed = StickyConstraint {
        edge_mask: 16,
        ..StickyConstraint::default()
    };
    assert_eq!(
        fixed.offset_for_scroll(12.0, 34.0, 400.0, 800.0),
        (12.0, 34.0)
    );
}

#[test]
fn shadow_gradient_and_null_pointer_helpers_are_safe() {
    assert!(!ShadowSpec::default().is_visible());
    assert!(
        ShadowSpec {
            elevation: 2.0,
            ..ShadowSpec::default()
        }
        .is_visible()
    );
    assert!(!GradientSpec::default().is_active());
    assert!(
        GradientSpec {
            stop_count: 2,
            ..GradientSpec::default()
        }
        .is_active()
    );

    unsafe {
        assert_eq!(ResolvedTextRun::default().text_str(), "");
        assert_eq!(ResolvedTextRun::default().font_family_str(), "");
        assert!(ResolvedTextRuns::default().runs().is_empty());
        assert_eq!(ResolvedImage::default().src_str(), "");
        assert_eq!(ControlPatch::default().value_str(), "");
        assert_eq!(ControlPatch::default().placeholder_str(), "");
        assert_eq!(CustomPayload::default().utf8_str(), "");
        assert!(CustomPayload::default().floats().is_empty());
        assert_eq!(ResolvedA11y::default().label_str(), "");
        assert_eq!(ResolvedA11y::default().value_str(), "");
        assert_eq!(ResolvedA11y::default().test_id_str(), "");
        assert_eq!(ResolvedA11y::default().hint_str(), "");
        assert_eq!(TextMeasureReq::default().text_str(), "");
        assert_eq!(TextMeasureReq::default().font_family_str(), "");
        assert_eq!(HttpReq::default().method_str(), "");
        assert_eq!(HttpReq::default().url_str(), "");
        assert_eq!(HttpReq::default().headers_json_str(), "");
        assert!(HttpReq::default().body_bytes().is_empty());
        assert_eq!(ModuleCall::default().module_str(), "");
        assert_eq!(ModuleCall::default().method_str(), "");
        assert_eq!(ModuleCall::default().args_json_str(), "");
    }
}

#[test]
fn sticky_offsets_stay_finite_for_all_edges_and_extreme_coordinates() {
    let overflow = StickyConstraint {
        edge_mask: 9,
        flow_x: f32::MIN,
        flow_y: f32::MIN,
        limit_w: f32::MAX,
        limit_h: f32::MAX,
        ..Default::default()
    };
    assert_eq!(
        overflow.offset_for_scroll(f32::MAX, f32::MAX, 1.0, 1.0),
        (0.0, 0.0)
    );
    for value in [
        f32::NAN,
        f32::INFINITY,
        f32::NEG_INFINITY,
        f32::MAX,
        f32::MIN,
    ] {
        for edge_mask in 0..32 {
            let base = StickyConstraint {
                edge_mask,
                limit_w: 300.0,
                limit_h: 300.0,
                ..Default::default()
            };
            let flow = StickyConstraint {
                flow_x: value,
                flow_y: value,
                ..base
            };
            let limit = StickyConstraint {
                limit_x: value,
                limit_y: value,
                ..base
            };
            let insets = StickyConstraint {
                inset_top: value,
                inset_right: value,
                inset_bottom: value,
                inset_left: value,
                ..base
            };
            for (dx, dy) in [
                flow.offset_for_scroll(10.0, 20.0, 30.0, 40.0),
                limit.offset_for_scroll(value, value, 30.0, 40.0),
                insets.offset_for_scroll(10.0, 20.0, 30.0, 40.0),
                base.offset_for_scroll(value, value, 30.0, 40.0),
                base.offset_for_scroll(10.0, 20.0, value, value),
                flow.offset_for_scroll(-value, -value, 0.0, 0.0),
            ] {
                assert!(
                    dx.is_finite() && dy.is_finite(),
                    "{edge_mask}, {value}: {dx}, {dy}"
                );
            }
        }
    }
}

#[test]
fn mock_null_payloads_are_ignored_except_sticky_clear() {
    use crate::{HostCall, MockHostConfig};
    use std::ptr::null;
    let mut host = MockHostConfig::new();
    let root = host.root_view();
    let view = std::ptr::without_provenance_mut(root.0);
    // SAFETY: the host stays exclusively borrowed and the mock accepts null payloads.
    unsafe {
        let vt = host.as_c_vtable();
        let ctx = vt.ctx;
        vt.set_visual.unwrap()(ctx, view, null());
        vt.set_transform.unwrap()(ctx, view, null(), 0.0, 0.0);
        vt.set_transform_direct.unwrap()(ctx, view, null(), 0.0, 0.0);
        vt.set_text.unwrap()(ctx, view, null());
        vt.set_image.unwrap()(ctx, view, null());
        vt.set_control.unwrap()(ctx, view, null());
        vt.set_custom.unwrap()(ctx, view, null());
        vt.set_list_config.unwrap()(ctx, view, null());
        vt.set_a11y.unwrap()(ctx, view, null());
        vt.start_http.unwrap()(ctx, null());
        vt.invoke_module.unwrap()(ctx, null());
        assert_eq!(vt.measure_text.unwrap()(ctx, null()), Size::ZERO);
        vt.set_sticky.unwrap()(ctx, view, null());
    }
    assert_eq!(
        host.calls,
        [HostCall::SetSticky {
            view: root,
            sticky: None
        }]
    );
}

#[test]
fn scoped_mock_tables_expire_even_when_copied_or_nested() {
    use crate::MockHostConfig;
    let mut outer = MockHostConfig::new();
    let mut inner = MockHostConfig::new();
    let mut expired = outer.with_c_vtable(|first| {
        let mut copy = inner.with_c_vtable(|second| {
            first.request_frame();
            second.on_commit_end();
            *second
        });
        copy.request_frame();
        first.request_frame();
        *first
    });
    assert_eq!(outer.frame_requests, 2);
    assert_eq!(inner.commit_ends, 1);
    assert_eq!(inner.frame_requests, 0);
    drop(outer);
    inner.with_c_vtable(|current| {
        assert!(expired.create_view(HostNodeKind::View, 0).is_null());
        assert_eq!(expired.measure_text(&TextMeasureReq::default()), Size::ZERO);
        expired.request_frame();
        current.request_frame();
    });
    assert_eq!(inner.frame_requests, 1);
    assert_eq!(inner.views_created, 0);
}

#[test]
fn scoped_mock_tables_expire_on_unwind() {
    use crate::MockHostConfig;
    use std::panic::{AssertUnwindSafe, catch_unwind};
    let mut host = MockHostConfig::new();
    let mut copy = CHostVTable::default();
    let result = catch_unwind(AssertUnwindSafe(|| {
        host.with_c_vtable(|vt| {
            copy = *vt;
            panic!("leave scope");
        });
    }));
    assert!(result.is_err());
    copy.request_frame();
    assert!(host.calls.is_empty());
    host.with_c_vtable(|vt| vt.request_frame());
    assert_eq!(host.frame_requests, 1);
}

// E1. For every P1 span, independent native words survive a round trip,
// including high IDs and unknown middle tags. Short or overflowing spans fail.
#[test]
fn e1_paint_abi() {
    use crate::paint::*;
    for (count, content_bytes, expected) in [
        (0, 0, Some(0)), (0, 1, None), (1, 6, None),
        (1, 0x7fff_ffbc, Some(0x1fff_ffff)), (1, 0x7fff_ffc0, None),
        (1 << 26, 0, None), (1, u32::MAX - 3, None),
    ] {
        let span = PaintSpan { count, content_bytes, flat: false };
        assert_eq!(span.words(), expected, "{span:?}");
    }
    let span = PaintSpan { count: 3, content_bytes: 16, flat: false };
    let mut words = [0u32; 52];
    for (i, x) in words.iter_mut().enumerate() { *x = 0x8100_0000 + i as u32; }
    words[0] = 1;
    words[16] = 255;
    words[32] = 5;
    words[44] = 0;
    words[45] = 2;
    let original = words;
    for n in 0..52 { assert!(span.split(&mut words[..n]).is_none()); }
    let (items, content) = span.split(&mut words).unwrap();
    for (i, item) in items.iter().enumerate() {
        let mut encoded = vec![item.tag, item.flags];
        encoded.extend(item.node_id);
        encoded.extend(item.xywh.map(f32::to_bits));
        encoded.extend(item.payload);
        let check = |v: &[u32]| v == &original[i*16..i*16+16];
        assert!(check(&encoded));
        encoded.swap(2, 3);
        assert!(!check(&encoded));
    }
    assert_eq!(items[2].stops(content), Some(&original[48..]));
    for (offset, count, expected) in [(4, 1, &original[49..51]), (16, 0, &original[52..])] {
        items[2].payload[4..6].copy_from_slice(&[offset, count]);
        assert_eq!(items[2].stops(content), Some(expected));
    }
    for (offset, count) in [(1,1), (4,2), (u32::MAX-3,1), (0,u32::MAX)] {
        items[2].payload[4..6].copy_from_slice(&[offset,count]);
        assert!(items[2].stops(content).is_none());
    }
}

/// A move inside one parent, a move to another one, and a move out of a released one.
#[test]
fn a_mock_view_has_one_parent() {
    let mut host = crate::MockHostConfig::new();
    let [a, b, x, y, z] = [(); 5].map(|()| host.create_view(HostNodeKind::View, 0));
    for (index, child) in [x, y, z].into_iter().enumerate() {
        host.insert_child(a, child, index as u32);
    }
    host.insert_child(a, x, 2);
    assert_eq!(host.views[&a].children, [y, z, x]);

    host.insert_child(b, y, 0);
    assert_eq!(host.views[&a].children, [z, x]);
    assert_eq!(host.views[&b].children, [y]);
    // The old parent has nothing to remove any more.
    host.remove_child(a, y);
    assert_eq!(host.views[&b].children, [y]);

    host.release_view(a);
    host.insert_child(b, z, 0);
    assert_eq!(host.views[&a].children, [x]);
    assert_eq!(host.views[&b].children, [z, y]);

    host.remove_child(b, z);
    host.insert_child(b, z, 1);
    assert_eq!(host.views[&b].children, [y, z]);
}
