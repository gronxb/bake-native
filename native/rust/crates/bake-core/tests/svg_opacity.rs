//! End-to-end host + rasterization checks for inline `<svg>` opacity.
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style::AppliedVisual;
use bake_core::style_keys::{StyleKey, UNIT_AUTO, UNIT_PERCENT, UNIT_POINT, UNIT_REM};
use bake_core::tags::Tag;
use bake_svg::{Size, SvgElement, SvgRgba, Transform, rasterize};
use std::ffi::c_void;

struct Capture {
    xml: Vec<u8>,
    opacity: f32,
}

unsafe extern "C" fn create(ctx: *mut c_void, _: u32) -> *mut c_void {
    ctx
}

unsafe extern "C" fn set_visual(ctx: *mut c_void, view: *mut c_void, visual: *const AppliedVisual) {
    if view == ctx {
        unsafe { (*ctx.cast::<Capture>()).opacity = (*visual).opacity };
    }
}

unsafe extern "C" fn set_payload(ctx: *mut c_void, _: *mut c_void, _: u32, ptr: *const u8, len: usize) {
    unsafe { (*ctx.cast::<Capture>()).xml = std::slice::from_raw_parts(ptr, len).to_vec() };
}

fn composite_center_rgba(capture: &Capture) -> [u8; 4] {
    let xml = std::str::from_utf8(&capture.xml).unwrap();
    let svg = SvgElement::parse(xml).unwrap();
    let raster = rasterize(&svg, Size::new(10.0, 10.0), 10, 10, Transform::IDENTITY, SvgRgba::BLACK).unwrap();
    let i = ((5 * raster.width + 5) * 4) as usize;
    let op = capture.opacity.clamp(0.0, 1.0);
    [
        (f32::from(raster.data[i]) * op).round() as u8,
        (f32::from(raster.data[i + 1]) * op).round() as u8,
        (f32::from(raster.data[i + 2]) * op).round() as u8,
        (f32::from(raster.data[i + 3]) * op).round() as u8,
    ]
}

fn assert_close(actual: [u8; 4], expected: [u8; 4]) {
    for c in 0..4 {
        assert!(
            actual[c].abs_diff(expected[c]) <= 1,
            "pixel {actual:?} did not match expected {expected:?}"
        );
    }
}

fn make_doc(cap: &mut Capture) -> Box<Doc> {
    Doc::new(
        HostCallbacks {
            ctx: (&raw mut *cap).cast(),
            create_view: Some(create),
            set_visual: Some(set_visual),
            set_custom_payload: Some(set_payload),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    )
}

#[test]
fn host_inline_opacity_does_not_multiply_twice_when_root_svg_xml_contains_style_opacity() {
    let mut cap = Capture { xml: Vec::new(), opacity: 1.0 };
    let mut doc = make_doc(&mut cap);
    unsafe {
        let svg = doc.create_node(Tag::Svg);
        doc.set_style(svg, StyleKey::Opacity, 0.5, UNIT_POINT);
        doc.set_custom_payload(
            svg,
            r##"<svg viewBox="0 0 10 10" style="opacity:0.5"><rect width="10" height="10" fill="#ff0000"/></svg>"##,
        );
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
    }
    assert!((cap.opacity - 0.5).abs() < 1e-5);
    assert_close(composite_center_rgba(&cap), [128, 0, 0, 128]);
}

#[test]
fn css_class_opacity_overrides_svg_root_presentation_opacity_without_double_multiplying() {
    let mut cap = Capture { xml: Vec::new(), opacity: 1.0 };
    let mut doc = make_doc(&mut cap);
    unsafe {
        doc.load_stylesheet(".fade { opacity: 0.5; }");
        let svg = doc.create_node(Tag::Svg);
        doc.set_class_list(svg, "fade");
        doc.set_custom_payload(
            svg,
            r##"<svg class="fade" opacity="0.2" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>"##,
        );
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
    }
    assert!((cap.opacity - 0.5).abs() < 1e-5);
    assert_close(composite_center_rgba(&cap), [128, 0, 0, 128]);
}

#[test]
fn presentation_opacity_on_root_svg_applies_once_when_host_has_no_opacity() {
    let mut cap = Capture { xml: Vec::new(), opacity: 1.0 };
    let mut doc = make_doc(&mut cap);
    unsafe {
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r##"<svg opacity="0.5" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>"##,
        );
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
    }
    assert!((cap.opacity - 1.0).abs() < 1e-5);
    assert_close(composite_center_rgba(&cap), [128, 0, 0, 128]);
}

#[test]
fn child_rect_style_opacity_and_nested_svg_opacity_remain_intact() {
    let mut cap = Capture { xml: Vec::new(), opacity: 1.0 };
    let mut doc = make_doc(&mut cap);
    unsafe {
        let svg = doc.create_node(Tag::Svg);
        doc.set_style(svg, StyleKey::Opacity, 0.5, UNIT_POINT);
        doc.set_custom_payload(
            svg,
            r##"<svg viewBox="0 0 10 10" style="opacity:0.5"><rect width="10" height="10" fill="#ff0000" style="opacity:0.5"/></svg>"##,
        );
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
    }
    assert!((cap.opacity - 0.5).abs() < 1e-5);
    // Root 0.5 * child 0.5 = 0.25 -> ~64
    assert_close(composite_center_rgba(&cap), [64, 0, 0, 64]);
}

#[test]
fn percentage_inline_opacity_resolves_on_svg_host_view() {
    let mut cap = Capture { xml: Vec::new(), opacity: 1.0 };
    let mut doc = make_doc(&mut cap);
    unsafe {
        let svg = doc.create_node(Tag::Svg);
        doc.set_style(svg, StyleKey::Opacity, 50.0, UNIT_PERCENT);
        doc.set_custom_payload(
            svg,
            r##"<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>"##,
        );
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
    }
    assert!((cap.opacity - 0.5).abs() < 1e-5);
    assert_close(composite_center_rgba(&cap), [128, 0, 0, 128]);
}

#[test]
fn host_opacity_clamps_out_of_range_and_non_finite_values() {
    for (unit, raw, expected) in [
        (UNIT_PERCENT, 150.0, 1.0f32),
        (UNIT_PERCENT, -20.0, 0.0f32),
        (UNIT_POINT, 2.0, 1.0f32),
        (UNIT_POINT, -0.5, 0.0f32),
        (UNIT_POINT, f64::NAN, 1.0f32),
        (UNIT_POINT, f64::INFINITY, 1.0f32),
    ] {
        let mut cap = Capture { xml: Vec::new(), opacity: -1.0 };
        let mut doc = make_doc(&mut cap);
        unsafe {
            let svg = doc.create_node(Tag::Svg);
            doc.set_style(svg, StyleKey::Opacity, raw, unit);
            doc.set_custom_payload(
                svg,
                r##"<svg opacity="0.2" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert!(
            (cap.opacity - expected).abs() < 1e-5,
            "raw={raw} unit={unit}: expected opacity {expected}, got {}",
            cap.opacity
        );
        if !raw.is_finite() {
            // Non-finite StyleKey::Opacity is invalid and must NOT claim host ownership over presentation opacity="0.2".
            assert_close(composite_center_rgba(&cap), [51, 0, 0, 51]);
        }
    }

    // Unsupported units (UNIT_REM / UNIT_AUTO) must also preserve root presentation opacity="0.2".
    for (unit, raw) in [(UNIT_REM, 10.0), (UNIT_AUTO, 0.0)] {
        let mut cap = Capture { xml: Vec::new(), opacity: -1.0 };
        let mut doc = make_doc(&mut cap);
        unsafe {
            let svg = doc.create_node(Tag::Svg);
            doc.set_style(svg, StyleKey::Opacity, raw, unit);
            doc.set_custom_payload(
                svg,
                r##"<svg opacity="0.2" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert!((cap.opacity - 1.0).abs() < 1e-5);
        assert_close(composite_center_rgba(&cap), [51, 0, 0, 51]);
    }
}

#[test]
fn removing_css_class_opacity_restores_svg_presentation_opacity() {
    let mut cap = Capture { xml: Vec::new(), opacity: 1.0 };
    let mut doc = make_doc(&mut cap);
    unsafe {
        doc.load_stylesheet(".fade { opacity: 0.5; }");
        let svg = doc.create_node(Tag::Svg);
        doc.set_class_list(svg, "fade");
        doc.set_custom_payload(
            svg,
            r##"<svg class="fade" opacity="0.2" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>"##,
        );
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
        assert!((cap.opacity - 0.5).abs() < 1e-5);
        assert_close(composite_center_rgba(&cap), [128, 0, 0, 128]);

        doc.set_class_list(svg, "");
        doc.commit(100.0, 100.0);
        assert!((cap.opacity - 1.0).abs() < 1e-5);
        assert_close(composite_center_rgba(&cap), [51, 0, 0, 51]);
    }
}

#[test]
fn set_opacity_direct_strips_root_presentation_opacity_on_svg() {
    let mut cap = Capture { xml: Vec::new(), opacity: 1.0 };
    let mut doc = make_doc(&mut cap);
    unsafe {
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r##"<svg opacity="0.2" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>"##,
        );
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
        assert!((cap.opacity - 1.0).abs() < 1e-5);
        assert_close(composite_center_rgba(&cap), [51, 0, 0, 51]);

        doc.set_opacity_direct(svg, 0.5);
        doc.commit(100.0, 100.0);
        assert!((cap.opacity - 0.5).abs() < 1e-5);
        assert_close(composite_center_rgba(&cap), [128, 0, 0, 128]);
    }
}

#[test]
fn keyframes_opacity_animation_on_svg_does_not_multiply_presentation_opacity() {
    let mut cap = Capture { xml: Vec::new(), opacity: 1.0 };
    let mut doc = make_doc(&mut cap);
    unsafe {
        doc.load_stylesheet(
            "@keyframes pulse { from { opacity: 0.5; } to { opacity: 0.5; } }
             .pulse { animation: pulse 1s linear infinite; }",
        );
        let svg = doc.create_node(Tag::Svg);
        doc.set_class_list(svg, "pulse");
        doc.set_custom_payload(
            svg,
            r##"<svg class="pulse" opacity="0.2" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>"##,
        );
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
        doc.tick_motion_and_flush(100.0);
        assert!((cap.opacity - 0.5).abs() < 1e-3);
        assert_close(composite_center_rgba(&cap), [128, 0, 0, 128]);
    }
}
