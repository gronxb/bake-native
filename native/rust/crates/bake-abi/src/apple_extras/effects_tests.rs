use super::*;

#[test]
fn resolves_effective_dpr_falling_back_to_doc_dpr() {
    assert_eq!(resolve_effective_dpr(3.0, 2.0), 3.0);
    assert_eq!(resolve_effective_dpr(0.5, 2.0), 2.0);
    assert_eq!(resolve_effective_dpr(f32::NAN, 0.0), 1.0);
    assert_eq!(resolve_effective_dpr(f32::INFINITY, 2.5), 2.5);
}

#[test]
fn evaluates_effects_and_focus_ring_eligibility() {
    assert!(is_effects_eligible_view(VIEW_KIND_VIEW));
    assert!(is_effects_eligible_view(VIEW_KIND_TEXT));
    assert!(is_effects_eligible_view(VIEW_KIND_SCROLL));
    assert!(is_effects_eligible_view(VIEW_KIND_INPUT));
    assert!(!is_effects_eligible_view(VIEW_KIND_CONTROL));
    assert!(!is_effects_eligible_view(VIEW_KIND_SVG));

    assert!(has_border_bg_clip(1, [0.0, 1.0, 0.0, 0.0]));
    assert!(!has_border_bg_clip(1, [0.0; 4]));
    assert!(!has_border_bg_clip(0, [2.0; 4]));

    assert!(should_show_ua_focus_ring(
        true,
        true,
        0.0,
        false,
        VIEW_KIND_VIEW,
        false
    ));
    assert!(!should_show_ua_focus_ring(
        true,
        false,
        0.0,
        false,
        VIEW_KIND_VIEW,
        false
    ));
    assert!(!should_show_ua_focus_ring(
        true,
        true,
        2.0,
        false,
        VIEW_KIND_VIEW,
        false
    ));
    assert!(!should_show_ua_focus_ring(
        true,
        true,
        0.0,
        true,
        VIEW_KIND_VIEW,
        false
    ));
    assert!(!should_show_ua_focus_ring(
        true,
        true,
        0.0,
        false,
        VIEW_KIND_INPUT,
        false
    ));
    assert!(!should_show_ua_focus_ring(
        true,
        true,
        0.0,
        false,
        VIEW_KIND_CONTROL,
        false
    ));
    assert!(!should_show_ua_focus_ring(
        true,
        true,
        0.0,
        false,
        VIEW_KIND_VIEW,
        true
    ));
}

#[test]
fn computes_backdrop_blur_radius_and_svg_rgba() {
    assert_eq!(
        effective_backdrop_blur_radius(VIEW_KIND_VIEW, false, 8.0),
        8.0
    );
    assert_eq!(
        effective_backdrop_blur_radius(VIEW_KIND_SCROLL, false, 4.0),
        4.0
    );
    assert_eq!(
        effective_backdrop_blur_radius(VIEW_KIND_TEXT, false, 8.0),
        0.0
    );
    assert_eq!(
        effective_backdrop_blur_radius(VIEW_KIND_VIEW, true, 8.0),
        0.0
    );
    assert_eq!(
        effective_backdrop_blur_radius(VIEW_KIND_VIEW, false, 0.0),
        0.0
    );

    let c = argb_to_svg_rgba(0x80FF_00FF);
    assert!((c.r - 1.0).abs() < 1e-6);
    assert!((c.g - 0.0).abs() < 1e-6);
    assert!((c.b - 1.0).abs() < 1e-6);
    assert!((c.a - (128.0 / 255.0)).abs() < 1e-6);
}

#[test]
fn sized_axis_aligned_gradient_routes_to_apple_effects_without_native_gradient_layer() {
    use crate::apple_extras::{bake_native_doc_release_extras, bake_native_doc_sync_css_extras};
    use bake_core::tags::Tag;
    use bake_host::CHostVTable;

    unsafe extern "C" fn create_view(
        _ctx: *mut c_void,
        _kind: bake_host::HostNodeKind,
        _custom: u32,
    ) -> *mut c_void {
        Box::into_raw(Box::new(1u8)) as *mut c_void
    }
    unsafe extern "C" fn release_view(_ctx: *mut c_void, view: *mut c_void) {
        if !view.is_null() {
            drop(Box::from_raw(view as *mut u8));
        }
    }
    #[derive(Default)]
    struct Seen {
        calls: usize,
        w: u32,
        h: u32,
        rgba: Vec<u8>,
    }
    unsafe extern "C" fn on_fx(
        ctx: *mut c_void,
        _view: *mut c_void,
        _pl: f32,
        _pt: f32,
        _pr: f32,
        _pb: f32,
        w: u32,
        h: u32,
        rgba: *const u8,
        rgba_len: usize,
        _suppress: u8,
    ) {
        let seen = &mut *(ctx as *mut Seen);
        seen.calls += 1;
        seen.w = w;
        seen.h = h;
        seen.rgba = std::slice::from_raw_parts(rgba, rgba_len).to_vec();
    }

    let mut host = CHostVTable::default();
    host.create_view = Some(create_view);
    host.release_view = Some(release_view);
    let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
    let mut doc = Doc::new_with_host(host, root_sentinel);
    unsafe {
        doc.load_stylesheet(
            ".strip { width: 100px; height: 40px; background-color: #f1f5f9; \
             background-image: linear-gradient(90deg, #ff0000, #0000ff); \
             background-size: 100% 4px; background-position: top; background-repeat: no-repeat; }",
        );
        let node = doc.create_node(Tag::Div);
        doc.set_class_list(node, "strip");
        doc.insert_node(doc.root, node, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // Fast-path GradientSpec must be inactive so UIKit never paints a full-box CAGradientLayer.
        assert_eq!((*node).computed.gradient.stop_count, 0);

        let mut seen = Seen::default();
        let doc_ptr: *const Doc = &*doc;
        bake_native_doc_sync_css_extras(
            doc_ptr,
            (&mut seen as *mut Seen) as *mut c_void,
            1.0,
            Some(on_fx),
            None,
            None,
        );
        assert_eq!(seen.calls, 1);
        assert_eq!((seen.w, seen.h), (100, 40));
        let px = |x: u32, y: u32| -> [u8; 4] {
            let i = ((y * seen.w + x) * 4) as usize;
            [
                seen.rgba[i],
                seen.rgba[i + 1],
                seen.rgba[i + 2],
                seen.rgba[i + 3],
            ]
        };
        assert!(px(1, 2)[0] > 230 && px(1, 2)[2] < 25);
        assert!(px(98, 2)[2] > 230 && px(98, 2)[0] < 25);
        assert_eq!(px(50, 10), [0xF1, 0xF5, 0xF9, 0xFF]);
        assert_eq!(px(50, 35), [0xF1, 0xF5, 0xF9, 0xFF]);

        bake_native_doc_release_extras(doc_ptr);
        drop(doc);
        drop(Box::from_raw(root_sentinel as *mut u8));
    }
}
