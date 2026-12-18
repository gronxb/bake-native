//! End-to-end host + rasterization checks for inline `<svg>` fill/stroke/opacity/stroke-width
//! resolved from document CSS classes, ancestor selectors, inline styles, and `var(--*)` custom properties.
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::tags::Tag;
use bake_svg::{Size, SvgElement, SvgRgba, Transform, rasterize};
use std::ffi::c_void;

struct Capture {
    xml: Vec<u8>,
    current_color: u32,
    payload_calls: usize,
}

impl Default for Capture {
    fn default() -> Self {
        Self { xml: Vec::new(), current_color: 0xFF00_0000, payload_calls: 0 }
    }
}

unsafe extern "C" fn create(ctx: *mut c_void, _: u32) -> *mut c_void {
    ctx
}

unsafe extern "C" fn set_payload(ctx: *mut c_void, _: *mut c_void, arg: u32, ptr: *const u8, len: usize) {
    let cap = unsafe { &mut *ctx.cast::<Capture>() };
    cap.current_color = arg;
    cap.xml = unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec();
    cap.payload_calls += 1;
}

fn argb_to_svg_rgba(argb: u32) -> SvgRgba {
    SvgRgba::new(
        f64::from((argb >> 16) & 0xFF) / 255.0,
        f64::from((argb >> 8) & 0xFF) / 255.0,
        f64::from(argb & 0xFF) / 255.0,
        f64::from((argb >> 24) & 0xFF) / 255.0,
    )
}

fn pixel_at(capture: &Capture, x: u32, y: u32) -> [u8; 4] {
    let xml = std::str::from_utf8(&capture.xml).unwrap();
    let svg = SvgElement::parse(xml).unwrap_or_else(|| panic!("invalid SVG XML:\nxml={xml}"));
    let current_color = argb_to_svg_rgba(capture.current_color);
    let raster = rasterize(&svg, Size::new(10.0, 10.0), 10, 10, Transform::IDENTITY, current_color).unwrap();
    let i = ((y * raster.width + x) * 4) as usize;
    [raster.data[i], raster.data[i + 1], raster.data[i + 2], raster.data[i + 3]]
}

fn center_rgba(capture: &Capture) -> [u8; 4] {
    pixel_at(capture, 5, 5)
}

fn assert_close(actual: [u8; 4], expected: [u8; 4], context: &str) {
    for c in 0..4 {
        assert!(
            actual[c].abs_diff(expected[c]) <= 2,
            "{context}: pixel {actual:?} did not match expected {expected:?}"
        );
    }
}

fn make_doc(cap: &mut Capture) -> Box<Doc> {
    Doc::new(
        HostCallbacks {
            ctx: (&raw mut *cap).cast(),
            create_view: Some(create),
            set_custom_payload: Some(set_payload),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    )
}

#[test]
fn root_svg_css_class_fill_inherits_to_child_path() {
    let mut cap = Capture::default();
    let mut doc = make_doc(&mut cap);
    unsafe {
        doc.load_stylesheet(".icon-blue { fill: #2563eb; }");
        let svg = doc.create_node(Tag::Svg);
        doc.set_class_list(svg, "icon-blue");
        doc.set_custom_payload(
            svg,
            r#"<svg class="icon-blue" viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>"#,
        );
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
    }
    assert_close(center_rgba(&cap), [37, 99, 235, 255], "root <svg class='icon-blue'>");
}

#[test]
fn descendant_path_css_class_and_ancestor_selector_fill() {
    let mut cap = Capture::default();
    let mut doc = make_doc(&mut cap);
    unsafe {
        doc.load_stylesheet(":root { --brand: #2563eb; } .parent .icon-blue { fill: var(--brand); }");
        let parent = doc.create_node(Tag::Div);
        doc.set_class_list(parent, "parent");
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r#"<svg viewBox="0 0 10 10"><path class="icon-blue" d="M0 0h10v10H0z"/></svg>"#,
        );
        doc.insert_node(parent, svg, std::ptr::null_mut());
        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
    }
    assert_close(center_rgba(&cap), [37, 99, 235, 255], ".parent .icon-blue { fill: var(--brand) }");
}

#[test]
fn presentation_attr_fill_var_on_root_svg_and_descendant() {
    // 1. Root <svg fill="var(--brand)"> from :root stylesheet variable
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(":root { --brand: #2563eb; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r#"<svg fill="var(--brand)" viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>"#,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "<svg fill='var(--brand)'>");
    }

    // 2. Descendant <path fill="var(--brand)"> from ancestor inline style (no stylesheet!)
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            let parent = doc.create_node(Tag::Div);
            doc.set_attr(parent, "style", Some("--brand: #10b981;"));
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r#"<svg viewBox="0 0 10 10"><path fill="var(--brand)" d="M0 0h10v10H0z"/></svg>"#,
            );
            doc.insert_node(parent, svg, std::ptr::null_mut());
            doc.insert_node(doc.root, parent, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [16, 185, 129, 255], "<path fill='var(--brand)'> from ancestor inline var");
    }
}

#[test]
fn inline_style_fill_var_on_root_svg_and_descendant() {
    // 1. Root <svg style="fill: var(--brand)">
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(":root { --brand: #2563eb; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_attr(svg, "style", Some("fill:var(--brand);"));
            doc.set_custom_payload(
                svg,
                r#"<svg style="fill:var(--brand)" viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>"#,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "<svg style='fill:var(--brand)'>");
    }

    // 2. Descendant <path style="fill: var(--brand)">
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(":root { --brand: #e11d48; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r#"<svg viewBox="0 0 10 10"><path style="fill: var(--brand)" d="M0 0h10v10H0z"/></svg>"#,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [225, 29, 72, 255], "<path style='fill: var(--brand)'>");
    }
}

#[test]
fn stroke_fill_none_current_color_and_opacities_resolve() {
    // fill="none" + stroke="var(--accent)" + stroke-width + stroke-opacity
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(
                ":root { --accent: #ff0000; --sw: 4; }
                 .outline { fill: none; stroke: var(--accent); stroke-width: var(--sw); stroke-opacity: 0.5; }",
            );
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r#"<svg viewBox="0 0 10 10"><rect class="outline" x="1" y="1" width="8" height="8"/></svg>"#,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        // Center is empty because fill: none
        assert_close(center_rgba(&cap), [0, 0, 0, 0], "fill: none center must be transparent");
        // Border pixel (x=1, y=5) has red at 50% opacity (premultiplied ~[128, 0, 0, 128])
        assert_close(pixel_at(&cap, 1, 5), [128, 0, 0, 128], "stroke var(--accent) at stroke-opacity 0.5");
    }

    // fill-opacity from CSS class
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".half-blue { fill: #0000ff; fill-opacity: 0.5; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_class_list(svg, "half-blue");
            doc.set_custom_payload(
                svg,
                r#"<svg class="half-blue" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [0, 0, 128, 128], "fill-opacity: 0.5 on root svg class");
    }

    // fill="currentColor" with descendant CSS class color
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".tint { color: #10b981; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r#"<svg viewBox="0 0 10 10"><rect class="tint" fill="currentColor" width="10" height="10"/></svg>"#,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [16, 185, 129, 255], "descendant color class + fill='currentColor'");
    }
}

#[test]
fn gradient_url_paint_server_and_stop_color_var_are_preserved() {
    // 1. Presentation attribute fill="url(#g)" with CSS var stop-color
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(":root { --grad-c: #2563eb; } .grad-box { fill: url(#g); }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r##"<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0%" stop-color="var(--grad-c)"/><stop offset="100%" stop-color="var(--grad-c)"/></linearGradient></defs><rect class="grad-box" width="10" height="10"/></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "CSS class fill: url(#g) + stop-color var(--grad-c)");
    }

    // 2. Presentation attribute fill="url(#g)" untouched when unrelated class exists
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".icon-red { fill: #ef4444; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_class_list(svg, "icon-red");
            doc.set_custom_payload(
                svg,
                r##"<svg class="icon-red" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0%" stop-color="#10b981"/><stop offset="100%" stop-color="#10b981"/></linearGradient></defs><rect fill="url(#g)" width="10" height="10"/></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [16, 185, 129, 255], "child fill='url(#g)' overrides root fill class");
    }
}

#[test]
fn precedence_css_overrides_presentation_and_child_overrides_inherited_root() {
    // 1. CSS class overrides presentation fill="#000000" on same element
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".icon-blue { fill: #2563eb; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r##"<svg viewBox="0 0 10 10"><path class="icon-blue" fill="#000000" d="M0 0h10v10H0z"/></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "class fill overrides presentation fill");
    }

    // 2. Inline style overrides presentation fill="#000000" on same element
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(":root { --brand: #2563eb; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r##"<svg viewBox="0 0 10 10"><path fill="#000000" style="fill: var(--brand)" d="M0 0h10v10H0z"/></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "inline style overrides presentation fill");
    }

    // 3. Explicit child presentation fill overrides inherited root <svg class="icon-blue"> fill
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".icon-blue { fill: #2563eb; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_class_list(svg, "icon-blue");
            doc.set_custom_payload(
                svg,
                r##"<svg class="icon-blue" viewBox="0 0 10 10"><path fill="#10b981" d="M0 0h10v10H0z"/></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [16, 185, 129, 255], "child presentation fill overrides inherited root class");
    }

    // 4. Inherited ancestor <div class="icon-blue"> applies to <svg>, but <svg fill="#10b981"> wins
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".icon-blue { fill: #2563eb; }");
            let parent = doc.create_node(Tag::Div);
            doc.set_class_list(parent, "icon-blue");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(svg, r#"<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#);
            doc.insert_node(parent, svg, std::ptr::null_mut());
            doc.insert_node(doc.root, parent, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "inherited fill from parent div");
    }
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".icon-blue { fill: #2563eb; }");
            let parent = doc.create_node(Tag::Div);
            doc.set_class_list(parent, "icon-blue");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r##"<svg fill="#10b981" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"##,
            );
            doc.insert_node(parent, svg, std::ptr::null_mut());
            doc.insert_node(doc.root, parent, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [16, 185, 129, 255], "own <svg fill> overrides inherited parent div fill");
    }
}

#[test]
fn dynamic_updates_parent_css_var_and_svg_class_re_rasterize() {
    // 1. Dynamic parent CSS variable mutation updates SVG payload
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            let parent = doc.create_node(Tag::Div);
            doc.set_attr(parent, "style", Some("--brand: #2563eb;"));
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r#"<svg fill="var(--brand)" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#,
            );
            doc.insert_node(parent, svg, std::ptr::null_mut());
            doc.insert_node(doc.root, parent, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
            assert_close(center_rgba(&cap), [37, 99, 235, 255], "initial parent --brand");
            let calls_before = cap.payload_calls;

            doc.set_attr(parent, "style", Some("--brand: #ef4444;"));
            doc.commit(100.0, 100.0);
            assert!(cap.payload_calls > calls_before, "expected DIRTY_CUSTOM payload update after parent var change");
            assert_close(center_rgba(&cap), [239, 68, 68, 255], "updated parent --brand");
        }
    }

    // 2. Dynamic <svg> class mutation updates and restores SVG fill
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".icon-blue { fill: #2563eb; } .icon-green { fill: #10b981; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_class_list(svg, "icon-blue");
            doc.set_custom_payload(
                svg,
                r#"<svg class="icon-blue" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
            assert_close(center_rgba(&cap), [37, 99, 235, 255], "initial .icon-blue");

            doc.set_class_list(svg, "icon-green");
            doc.commit(100.0, 100.0);
            assert_close(center_rgba(&cap), [16, 185, 129, 255], "switched to .icon-green");

            doc.set_class_list(svg, "");
            doc.commit(100.0, 100.0);
            assert_close(center_rgba(&cap), [0, 0, 0, 255], "cleared class reverts to initial black");
        }
    }
}

#[test]
fn modern_css_color_in_var_resolves_for_svg() {
    // 1. light-dark() inside var() resolves to exact hex for bake-svg
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(":root { --adaptive: light-dark(#2563eb, #60a5fa); }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r#"<svg fill="var(--adaptive)" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "light-dark() inside var() in light mode");
    }

    // 2. color-mix(in oklab, currentColor 50%, transparent) inside var()
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(
                ":root { --tint-half: color-mix(in oklab, currentColor 50%, transparent); }
                 .red-text { color: #ff0000; }",
            );
            let parent = doc.create_node(Tag::Div);
            doc.set_class_list(parent, "red-text");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r#"<svg fill="var(--tint-half)" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#,
            );
            doc.insert_node(parent, svg, std::ptr::null_mut());
            doc.insert_node(doc.root, parent, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [128, 0, 0, 128], "color-mix(currentColor 50%, transparent) inside var()");
    }
}

#[test]
fn non_direct_ancestor_css_var_update_and_removal_flush_to_host() {
    let mut cap = Capture::default();
    let mut doc = make_doc(&mut cap);
    unsafe {
        let grandparent = doc.create_node(Tag::Div);
        doc.set_attr(grandparent, "style", Some("--brand: #2563eb;"));
        let wrapper = doc.create_node(Tag::Div);
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r#"<svg fill="var(--brand, #10b981)" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#,
        );
        doc.insert_node(wrapper, svg, std::ptr::null_mut());
        doc.insert_node(grandparent, wrapper, std::ptr::null_mut());
        doc.insert_node(doc.root, grandparent, std::ptr::null_mut());
        doc.commit(100.0, 100.0);
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "initial grandparent --brand");

        // Update --brand on grandparent (wrapper's own StyleComputed does not change)
        let calls_before = cap.payload_calls;
        doc.set_attr(grandparent, "style", Some("--brand: #ef4444;"));
        doc.commit(100.0, 100.0);
        assert!(cap.payload_calls > calls_before, "grandparent var update must flush through unchanged wrapper");
        assert_close(center_rgba(&cap), [239, 68, 68, 255], "updated grandparent --brand");

        // Remove style attribute on zero-stylesheet tree -> falls back to var() fallback #10b981
        let calls_before_remove = cap.payload_calls;
        doc.set_attr(grandparent, "style", None);
        doc.commit(100.0, 100.0);
        assert!(cap.payload_calls > calls_before_remove, "removing grandparent style attr must flush to host");
        assert_close(center_rgba(&cap), [16, 185, 129, 255], "removed grandparent --brand uses fallback");
    }
}

#[test]
fn root_svg_css_color_overrides_root_color_attr_and_edge_cases_preserve_cascade() {
    // 1. Root <svg class="blue" color="#ff0000" fill="currentColor"> paints blue
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".blue { color: #2563eb; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_class_list(svg, "blue");
            doc.set_custom_payload(
                svg,
                r##"<svg class="blue" color="#ff0000" fill="currentColor" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "root CSS color overrides root color attr");
    }

    // 2. .reset { color: inherit; } inherits presentation color from <g>
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(".reset { color: inherit; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r##"<svg viewBox="0 0 10 10"><g color="#10b981"><rect class="reset" color="#ff0000" fill="currentColor" width="10" height="10"/></g></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [16, 185, 129, 255], "color: inherit uses ancestor <g> presentation color");
    }

    // 3. Invalid var(--bad) on fill-opacity emits inherit instead of clamping to fallback 1
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(":root { --bad: bogus; } .bad-op { fill-opacity: var(--bad); }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r##"<svg viewBox="0 0 10 10"><g fill-opacity="0.5"><rect class="bad-op" fill="#ff0000" width="10" height="10"/></g></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [128, 0, 0, 128], "invalid var() on fill-opacity inherits 0.5 from <g>");
    }

    // 4. Inline !important beats embedded <style> !important
    {
        let mut cap = Capture::default();
        let mut doc = make_doc(&mut cap);
        unsafe {
            doc.load_stylesheet(":root { --brand: #2563eb; }");
            let svg = doc.create_node(Tag::Svg);
            doc.set_custom_payload(
                svg,
                r##"<svg viewBox="0 0 10 10"><style>.x { fill: #ff0000 !important; }</style><rect class="x" style="fill: var(--brand) !important" width="10" height="10"/></svg>"##,
            );
            doc.insert_node(doc.root, svg, std::ptr::null_mut());
            doc.commit(100.0, 100.0);
        }
        assert_close(center_rgba(&cap), [37, 99, 235, 255], "inline !important beats embedded <style> !important");
    }
}
