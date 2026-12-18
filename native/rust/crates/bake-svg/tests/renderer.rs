mod support;

use bake_svg::{
    Point, Size, SvgElement, SvgRgba, Transform, aspect_ratio, intrinsic_size, parse_color,
    parse_path,
};
use support::{
    BLUE, Pixel, RED, approx_point, contains, make_logo, render, render_with, skia_path,
};

fn viewport_svg(par: Option<&str>) -> String {
    let par = par
        .map(|p| format!(r#"preserveAspectRatio="{p}""#))
        .unwrap_or_default();
    format!(r#"<svg viewBox="0 0 10 10" {par}><rect width="10" height="10" fill="red"/></svg>"#)
}

fn one(body: &str) -> Pixel {
    one_with_color(body, SvgRgba::BLACK)
}

fn one_with_color(body: &str, color: SvgRgba) -> Pixel {
    let svg = SvgElement::parse(&format!(r#"<svg viewBox="0 0 10 10">{body}</svg>"#)).unwrap();
    render_with(&svg, Size::new(10.0, 10.0), 1.0, color).pixel(5.0, 5.0)
}

#[test]
fn orientation_is_top_left() {
    // A rect in the top-left only: guards against double flips.
    let bmp = render(
        r#"<svg viewBox="0 0 100 100"><rect width="20" height="10" fill="blue"/></svg>"#,
        Size::new(100.0, 100.0),
    );
    assert!(bmp.pixel(5.0, 5.0) == BLUE);
    assert!(bmp.pixel(5.0, 95.0) == Pixel::CLEAR);
    assert!(bmp.pixel(95.0, 5.0) == Pixel::CLEAR);
    assert!(bmp.pixel(15.0, 5.0) == BLUE);
    assert!(bmp.pixel(5.0, 15.0) == Pixel::CLEAR);
}

#[test]
fn meet_letterboxes_horizontally() {
    let bmp = render(&viewport_svg(None), Size::new(200.0, 100.0));
    assert!(bmp.pixel(25.0, 50.0) == Pixel::CLEAR);
    assert!(bmp.pixel(51.0, 50.0) == RED);
    assert!(bmp.pixel(149.0, 50.0) == RED);
    assert!(bmp.pixel(175.0, 50.0) == Pixel::CLEAR);
}

#[test]
fn meet_letterboxes_vertically() {
    let bmp = render(
        &viewport_svg(Some("xMidYMid meet")),
        Size::new(100.0, 200.0),
    );
    assert!(bmp.pixel(50.0, 25.0) == Pixel::CLEAR);
    assert!(bmp.pixel(50.0, 100.0) == RED);
    assert!(bmp.pixel(50.0, 175.0) == Pixel::CLEAR);
}

#[test]
fn align_min_and_max() {
    let min_bmp = render(&viewport_svg(Some("xMinYMin")), Size::new(200.0, 100.0));
    assert!(min_bmp.pixel(5.0, 50.0) == RED && min_bmp.pixel(105.0, 50.0) == Pixel::CLEAR);
    let max_bmp = render(
        &viewport_svg(Some("xMaxYMax meet")),
        Size::new(200.0, 100.0),
    );
    assert!(
        max_bmp.pixel(5.0, 50.0) == Pixel::CLEAR
            && max_bmp.pixel(195.0, 50.0) == RED
            && max_bmp.pixel(95.0, 50.0) == Pixel::CLEAR
    );
}

#[test]
fn slice_fills_and_clips() {
    // viewBox 10x10 into 200x100 with slice -> scale 20, centered vertically, cropped.
    let bmp = render(
        r#"<svg viewBox="0 0 10 10" preserveAspectRatio="xMidYMid slice"><rect width="10" height="5" fill="red"/></svg>"#,
        Size::new(200.0, 100.0),
    );
    // Top half of the viewBox (y 0..5) maps to y -50..50 -> the top half of the viewport is red.
    assert!(bmp.pixel(5.0, 10.0) == RED && bmp.pixel(195.0, 40.0) == RED);
    assert!(bmp.pixel(100.0, 60.0) == Pixel::CLEAR);
}

#[test]
fn none_stretches() {
    let bmp = render(&viewport_svg(Some("none")), Size::new(200.0, 100.0));
    assert!(bmp.pixel(2.0, 50.0) == RED && bmp.pixel(198.0, 50.0) == RED);
}

/// A `width: 100%; height: auto` chart of viewBox 600 x 180 in a 308 px box: Blink's layout
/// height is 92.390625 (LayoutUnits), painted in the snapped 308 x 92 box. Chromium takes the
/// meet scale from the layout box (308 / 600, content 0.0156 px in) and draws it unscaled;
/// laid out in the snapped box the scale came from 92 / 180 and the content started 0.667 px
/// in, a 60 / 255 difference on every vertical edge.
#[test]
fn layout_size_lays_out_before_the_pixel_snap() {
    let raster = |attr: &str| {
        let svg = SvgElement::parse(&format!(
            r#"<svg viewBox="0 0 600 180" {attr}><rect x="12" width="576" height="180" fill="red"/><rect x="0" y="90" width="2" height="90" fill="red"/></svg>"#
        ))
        .unwrap();
        bake_svg::rasterize(&svg, Size::new(308.0, 92.0), 308, 92, Transform::IDENTITY, SvgRgba::BLACK).unwrap()
    };
    let alpha = |r: &bake_svg::Raster, x: u32, y: u32| r.data[((y * r.width + x) * 4 + 3) as usize];
    // The rect's left edge: 12 * 308/600 + 0.0156 = 6.175 (Chromium) vs 12 * 92/180 + 0.667 = 6.80.
    let snapped = raster("");
    assert!(alpha(&snapped, 6, 40) < 70, "{}", alpha(&snapped, 6, 40));
    let chrome = raster(&format!(r#"{}="308 92.390625""#, bake_svg::LAYOUT_SIZE_ATTRIBUTE));
    let a = alpha(&chrome, 6, 40);
    assert!((205..=215).contains(&a), "{a}");
    // Not stretched to the snapped height: y 90 is 46.195 (stretched to 92 it would be 46.0).
    let a = alpha(&chrome, 0, 46);
    assert!((200..=210).contains(&a), "{a}");
    // Clipped to the snapped box, which the layout box overflows by 0.39 px: the last row is full.
    assert_eq!(alpha(&chrome, 150, 91), 255);
    // Without a usable layout size the snapped box is the layout box.
    let bad = raster(&format!(r#"{}="308""#, bake_svg::LAYOUT_SIZE_ATTRIBUTE));
    assert_eq!(bad.data, snapped.data);
}

#[test]
fn view_box_offset() {
    let bmp = render(
        r#"<svg viewBox="10 10 10 10"><rect x="10" y="10" width="5" height="5" fill="red"/></svg>"#,
        Size::new(100.0, 100.0),
    );
    assert!(bmp.pixel(25.0, 25.0) == RED && bmp.pixel(75.0, 75.0) == Pixel::CLEAR);
}

#[test]
fn no_view_box_draws_one_to_one() {
    let bmp = render(
        r#"<svg width="10" height="10"><rect width="10" height="10" fill="red"/></svg>"#,
        Size::new(40.0, 40.0),
    );
    assert!(bmp.pixel(5.0, 5.0) == RED && bmp.pixel(15.0, 15.0) == Pixel::CLEAR);
}

#[test]
fn image_viewport_scales_svg_image_without_view_box() {
    let no_vb = SvgElement::parse(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="16"><rect width="24" height="16" fill="#00897b"/><circle cx="12" cy="8" r="6" fill="#ffffff"/></svg>"##,
    )
    .unwrap();
    let target = Size::new(48.0, 32.0);
    let vp = bake_svg::image_viewport(&no_vb, target);
    assert_eq!(vp, Size::new(24.0, 16.0));
    let raster = bake_svg::rasterize(
        &no_vb,
        vp,
        48,
        32,
        Transform::scale(48.0 / vp.width, 32.0 / vp.height),
        SvgRgba::BLACK,
    )
    .unwrap();
    let px = |x: u32, y: u32| {
        let i = ((y * raster.width + x) * 4) as usize;
        [raster.data[i], raster.data[i + 1], raster.data[i + 2], raster.data[i + 3]]
    };
    assert_eq!(px(24, 16), [255, 255, 255, 255]);
    assert_eq!(px(46, 30), [0, 137, 123, 255]);

    let with_vb = SvgElement::parse(r#"<svg width="24" height="16" viewBox="0 0 24 16"></svg>"#).unwrap();
    assert_eq!(bake_svg::image_viewport(&with_vb, target), target);
}

#[test]
fn nested_svg() {
    let xml = r#"
    <svg viewBox="0 0 100 100">
      <svg x="50" y="0" width="50" height="50" viewBox="0 0 1 1">
        <rect width="1" height="1" fill="red"/>
        <rect x="-5" y="-5" width="20" height="20" fill="none" stroke="blue"/>
      </svg>
    </svg>
    "#;
    let bmp = render(xml, Size::new(100.0, 100.0));
    assert!(bmp.pixel(75.0, 25.0) == RED);
    assert!(bmp.pixel(25.0, 25.0) == Pixel::CLEAR);
    assert!(bmp.pixel(75.0, 75.0) == Pixel::CLEAR); // nested viewport clips its content
}

#[test]
fn parse_order_is_right_to_left() {
    let t = Transform::parse("translate(10) scale(2)").unwrap();
    assert!(approx_point(
        t.apply(Point::new(1.0, 1.0)),
        Point::new(12.0, 2.0),
        1e-6
    ));
    let u = Transform::parse("scale(2) translate(10, 5)").unwrap();
    assert!(approx_point(
        u.apply(Point::new(1.0, 1.0)),
        Point::new(22.0, 12.0),
        1e-6
    ));
}

#[test]
fn rotate_around_center() {
    let t = Transform::parse("rotate(90 10 10)").unwrap();
    assert!(approx_point(
        t.apply(Point::new(20.0, 10.0)),
        Point::new(10.0, 20.0),
        1e-9
    ));
    let r = Transform::parse("rotate(90)").unwrap();
    assert!(approx_point(
        r.apply(Point::new(1.0, 0.0)),
        Point::new(0.0, 1.0),
        1e-9
    ));
}

#[test]
fn matrix_skew_and_lists() {
    let m = Transform::parse("matrix(1,0,0,1,5,6)").unwrap();
    assert!(approx_point(
        m.apply(Point::ZERO),
        Point::new(5.0, 6.0),
        1e-6
    ));
    let sx = Transform::parse("skewX(45)").unwrap();
    assert!(approx_point(
        sx.apply(Point::new(0.0, 10.0)),
        Point::new(10.0, 10.0),
        1e-9
    ));
    let sy = Transform::parse("skewY(45)").unwrap();
    assert!(approx_point(
        sy.apply(Point::new(10.0, 0.0)),
        Point::new(10.0, 10.0),
        1e-9
    ));
    let list = Transform::parse(" translate(1,2),scale(3 ,4)  rotate( 0 ) ").unwrap();
    assert!(approx_point(
        list.apply(Point::new(1.0, 1.0)),
        Point::new(4.0, 6.0),
        1e-6
    ));
    assert!(Transform::parse("scale(2").is_none());
    assert!(Transform::parse("wobble(2)").is_none());
    assert!(Transform::parse("") == Some(Transform::IDENTITY));
}

#[test]
fn rendered_transform() {
    let bmp = render(
        r#"<svg viewBox="0 0 100 100"><rect transform="translate(10 0) scale(2)" width="5" height="5" fill="red"/></svg>"#,
        Size::new(100.0, 100.0),
    );
    assert!(bmp.pixel(5.0, 5.0) == Pixel::CLEAR);
    assert!(bmp.pixel(11.0, 1.0) == RED && bmp.pixel(19.0, 9.0) == RED);
    assert!(bmp.pixel(21.0, 5.0) == Pixel::CLEAR && bmp.pixel(15.0, 11.0) == Pixel::CLEAR);
}

#[test]
fn group_transforms_compose() {
    let xml = r#"<svg viewBox="0 0 100 100"><g transform="translate(50 50)"><g transform="rotate(90)"><rect width="20" height="5" fill="red"/></g></g></svg>"#;
    let bmp = render(xml, Size::new(100.0, 100.0));
    // rotate(90) maps the 20x5 rect onto x -5..0, y 0..20; then translated to x 45..50, y 50..70.
    assert!(bmp.pixel(47.0, 60.0) == RED);
    assert!(bmp.pixel(60.0, 52.0) == Pixel::CLEAR);
}

#[test]
fn default_fill_is_black_and_stroke_none() {
    assert!(one(r#"<rect width="10" height="10"/>"#) == Pixel(0, 0, 0, 255));
    assert!(one(r#"<rect width="10" height="10" fill="none" stroke-width="20"/>"#) == Pixel::CLEAR);
}

#[test]
fn inheritance_and_precedence() {
    assert!(one(r#"<g fill="red"><rect width="10" height="10"/></g>"#) == RED);
    assert!(one(r#"<g fill="red"><rect width="10" height="10" fill="blue"/></g>"#) == BLUE);
    assert!(one(r#"<rect width="10" height="10" fill="red" style="fill: blue"/>"#) == BLUE);
    assert!(one(r#"<g style="fill:blue !important;"><rect width="10" height="10"/></g>"#) == BLUE);
    assert!(one(r#"<g fill="red"><rect width="10" height="10" fill="inherit"/></g>"#) == RED);
    assert!(one(r#"<svg fill="none"><rect width="10" height="10"/></svg>"#) == Pixel::CLEAR);
}

#[test]
fn jsx_style_attribute_names() {
    let el = SvgElement {
        tag: "svg".into(),
        attributes: [
            ("viewbox", "0 0 10 10"),
            ("preserveaspectratio", "xMinYMin"),
        ]
        .map(|(k, v)| (k.into(), v.into()))
        .into(),
        children: vec![SvgElement {
            tag: "path".into(),
            attributes: [
                ("d", "M0 0H10V10H0Z M2 2H8V8H2Z"),
                ("fill", "red"),
                ("fillRule", "evenodd"),
            ]
            .map(|(k, v)| (k.into(), v.into()))
            .into(),
            children: vec![],
        }],
    };
    let bmp = render_with(&el, Size::new(20.0, 10.0), 1.0, SvgRgba::BLACK);
    assert!(
        bmp.pixel(1.0, 1.0) == RED
            && bmp.pixel(5.0, 5.0) == Pixel::CLEAR
            && bmp.pixel(15.0, 5.0) == Pixel::CLEAR
    );
    let mut line = SvgElement::new("line");
    line.attributes.insert("strokeWidth".into(), "3".into());
    assert_eq!(line.attribute("stroke-width"), Some("3"));
}

#[test]
fn current_color_and_color_property() {
    let green = SvgRgba::new(0.0, 1.0, 0.0, 1.0);
    assert!(
        one_with_color(
            r#"<rect width="10" height="10" fill="currentColor"/>"#,
            green
        ) == Pixel(0, 255, 0, 255)
    );
    assert!(
        one_with_color(
            r#"<g color="red"><rect width="10" height="10" fill="currentColor"/></g>"#,
            green
        ) == RED
    );
}

#[test]
fn opacities() {
    let half = one(r#"<rect width="10" height="10" fill="red" fill-opacity="0.5"/>"#);
    assert!(half.is_close(Pixel(128, 0, 0, 128), 1));
    // Group opacity composites once: two overlapping opaque rects at opacity .5 -> alpha .5, not .75.
    let group = one(
        r#"<g opacity="0.5"><rect width="10" height="10" fill="red"/><rect width="10" height="10" fill="blue"/></g>"#,
    );
    assert!(group.is_close(Pixel(0, 0, 128, 128), 1));
    // Opacity is not inherited: nested .5 inside .5 -> .25
    let nested =
        one(r#"<g opacity="0.5"><rect width="10" height="10" fill="red" opacity="50%"/></g>"#);
    assert!(nested.is_close(Pixel(64, 0, 0, 64), 1));
    assert!(one(r#"<rect width="10" height="10" fill="red" opacity="0"/>"#) == Pixel::CLEAR);
    assert!(
        one(r#"<rect width="10" height="10" fill="rgba(255,0,0,0.5)"/>"#)
            .is_close(Pixel(128, 0, 0, 128), 1)
    );
    // Standalone SVG documents (e.g. `<img src="data:image/svg+xml,...">`) still honor root `<svg>`
    // inline style opacity, root presentation attribute opacity, and nested `<svg>` opacity.
    let root_style = render(
        r#"<svg viewBox="0 0 10 10" style="opacity:0.5"><rect width="10" height="10" fill="red"/></svg>"#,
        Size::new(10.0, 10.0),
    )
    .pixel(5.0, 5.0);
    assert!(root_style.is_close(Pixel(128, 0, 0, 128), 1));
    let root_attr = render(
        r#"<svg viewBox="0 0 10 10" opacity="0.5"><rect width="10" height="10" fill="red"/></svg>"#,
        Size::new(10.0, 10.0),
    )
    .pixel(5.0, 5.0);
    assert!(root_attr.is_close(Pixel(128, 0, 0, 128), 1));
    let nested_svg = render(
        r#"<svg viewBox="0 0 10 10"><svg style="opacity:0.5"><rect width="10" height="10" fill="red"/></svg></svg>"#,
        Size::new(10.0, 10.0),
    )
    .pixel(5.0, 5.0);
    assert!(nested_svg.is_close(Pixel(128, 0, 0, 128), 1));
}

#[test]
fn fill_rule() {
    let rings = r#"<path d="M0 0H10V10H0Z M2 2H8V8H2Z" fill="red" RULE/>"#;
    assert_eq!(
        one(&rings.replace("RULE", r#"fill-rule="evenodd""#)),
        Pixel::CLEAR
    );
    assert_eq!(one(&rings.replace("RULE", "")), RED);
    assert_eq!(
        one(&format!(
            r#"<g fill-rule="evenodd">{}</g>"#,
            rings.replace("RULE", "")
        )),
        Pixel::CLEAR
    );
}

#[test]
fn strokes() {
    let bmp = render(
        r#"<svg viewBox="0 0 100 100"><line x1="0" y1="50" x2="100" y2="50" stroke="red" stroke-width="10"/></svg>"#,
        Size::new(100.0, 100.0),
    );
    assert!(
        bmp.pixel(50.0, 47.0) == RED
            && bmp.pixel(50.0, 53.0) == RED
            && bmp.pixel(50.0, 40.0) == Pixel::CLEAR
    );
    // Inherited stroke-width + linecap square extends the ends.
    let cap = render(
        r#"<svg viewBox="0 0 100 100"><g stroke="red" stroke-width="10" stroke-linecap="square"><line x1="20" y1="50" x2="80" y2="50"/></g></svg>"#,
        Size::new(100.0, 100.0),
    );
    assert!(cap.pixel(17.0, 50.0) == RED && cap.pixel(13.0, 50.0) == Pixel::CLEAR);
    // Dashes: 10 on, 10 off along y=50
    let dash = render(
        r#"<svg viewBox="0 0 100 100"><line x1="0" y1="50" x2="100" y2="50" stroke="red" stroke-width="4" stroke-dasharray="10 10"/></svg>"#,
        Size::new(100.0, 100.0),
    );
    assert!(
        dash.pixel(5.0, 50.0) == RED
            && dash.pixel(15.0, 50.0) == Pixel::CLEAR
            && dash.pixel(25.0, 50.0) == RED
    );
    // stroke-opacity
    let so = render(
        r#"<svg viewBox="0 0 100 100"><line x1="0" y1="50" x2="100" y2="50" stroke="red" stroke-width="10" stroke-opacity=".5"/></svg>"#,
        Size::new(100.0, 100.0),
    );
    assert!(so.pixel(50.0, 50.0).is_close(Pixel(128, 0, 0, 128), 1));
}

#[test]
fn shapes() {
    let s = Size::new(100.0, 100.0);
    let circle = render(
        r#"<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="red"/></svg>"#,
        s,
    );
    assert!(
        circle.pixel(50.0, 50.0) == RED
            && circle.pixel(15.0, 15.0) == Pixel::CLEAR
            && circle.pixel(12.0, 50.0) == RED
    );
    let ellipse = render(
        r#"<svg viewBox="0 0 100 100"><ellipse cx="50" cy="50" rx="40" ry="10" fill="red"/></svg>"#,
        s,
    );
    assert!(ellipse.pixel(15.0, 50.0) == RED && ellipse.pixel(50.0, 35.0) == Pixel::CLEAR);
    let rounded = render(
        r#"<svg viewBox="0 0 100 100"><rect width="100" height="100" rx="30" fill="red"/></svg>"#,
        s,
    );
    assert!(
        rounded.pixel(2.0, 2.0) == Pixel::CLEAR
            && rounded.pixel(50.0, 2.0) == RED
            && rounded.pixel(2.0, 50.0) == RED
    );
    let clamped = render(
        r#"<svg viewBox="0 0 100 100"><rect width="100" height="100" ry="500" fill="red"/></svg>"#,
        s,
    );
    assert!(clamped.pixel(50.0, 50.0) == RED && clamped.pixel(5.0, 5.0) == Pixel::CLEAR); // rx=ry clamped to 50 -> circle
    let polygon = render(
        r#"<svg viewBox="0 0 100 100"><polygon points="0,0 100,0 0,100" fill="red"/></svg>"#,
        s,
    );
    assert!(polygon.pixel(10.0, 10.0) == RED && polygon.pixel(90.0, 90.0) == Pixel::CLEAR);
    let polyline = render(
        r#"<svg viewBox="0 0 100 100"><polyline points="0 0 100 0 0 100" fill="none" stroke="red" stroke-width="4"/></svg>"#,
        s,
    );
    assert!(polyline.pixel(50.0, 1.0) == RED && polyline.pixel(1.0, 50.0) == Pixel::CLEAR);
    assert!(one(r#"<rect width="0" height="10" fill="red"/>"#) == Pixel::CLEAR);
    assert!(one(r#"<rect width="10" height="10" fill="red" display="none"/>"#) == Pixel::CLEAR);
    assert!(
        one(r#"<g style="display:none"><rect width="10" height="10" fill="red"/></g>"#)
            == Pixel::CLEAR
    );
    assert!(one(r#"<defs><rect width="10" height="10" fill="red"/></defs>"#) == Pixel::CLEAR);
}

fn logo_path(logo: &SvgElement, index: usize) -> tiny_skia::Path {
    skia_path(&parse_path(logo.children[index].attribute("d").unwrap()).unwrap()).unwrap()
}

// Sample points with the same half-point grid and 1.5-point margin as the Swift tests.
fn sample_point(inside: &tiny_skia::Path, outside: Option<&tiny_skia::Path>) -> Option<Point> {
    let margin = 1.5;
    for y in 0..=216 {
        let y = f64::from(y) / 2.0;
        for x in 0..=168 {
            let x = f64::from(x) / 2.0;
            let probes = [
                Point::new(x, y),
                Point::new(x - margin, y),
                Point::new(x + margin, y),
                Point::new(x, y - margin),
                Point::new(x, y + margin),
            ];
            if probes
                .into_iter()
                .all(|p| contains(inside, p) && !outside.is_some_and(|o| contains(o, p)))
            {
                return Some(Point::new(x, y));
            }
        }
    }
    None
}

#[test]
fn logo_pixels() {
    let logo = make_logo();
    let red_path = logo_path(&logo, 1);
    let main_path = logo_path(&logo, 0);
    let red_point = sample_point(&red_path, None).unwrap();
    let main_point = sample_point(&main_path, Some(&red_path)).unwrap();
    let ink = SvgRgba::new(0.2, 0.4, 0.6, 1.0);
    let bmp = render_with(&logo, Size::new(84.0, 108.0), 2.0, ink);
    assert_eq!((bmp.width(), bmp.height()), (168, 216));

    let r = bmp.pixel(red_point.x, red_point.y);
    assert!(
        r.is_close(Pixel(0xFF, 0x41, 0x5A, 255), 2),
        "red sample at {red_point:?} = {r:?}"
    );
    let m = bmp.pixel(main_point.x, main_point.y);
    assert!(
        m.is_close(Pixel(51, 102, 153, 255), 2),
        "currentColor sample at {main_point:?} = {m:?}"
    );
    assert_eq!(bmp.pixel(0.0, 0.0), Pixel::CLEAR);
    assert_eq!(bmp.pixel(83.9, 0.0), Pixel::CLEAR);
    assert_eq!(bmp.pixel(83.9, 107.9), Pixel::CLEAR);
}

#[test]
fn logo_at_layout_size() {
    let logo = make_logo();
    let size = Size::new(80.0, 102.86);
    let scale = 80.0 / 84.0;
    let red_point = sample_point(&logo_path(&logo, 1), None).unwrap();
    let bmp = render_with(&logo, size, 2.0, SvgRgba::new(1.0, 1.0, 1.0, 1.0));
    assert!(
        bmp.pixel(red_point.x * scale, red_point.y * scale)
            .is_close(Pixel(0xFF, 0x41, 0x5A, 255), 2)
    );
    // The bottom of the mark in viewBox units maps near the bottom edge.
    assert!(
        bmp.pixel(34.0 * scale, 106.0 * scale)
            .is_close(Pixel(255, 255, 255, 255), 2)
    );
    assert_eq!(bmp.pixel(0.0, 0.0), Pixel::CLEAR);
}

#[test]
fn aspect_ratio_and_intrinsic_size() {
    assert!((aspect_ratio(&make_logo()).unwrap() - 84.0 / 108.0).abs() < 1e-9);
    assert_eq!(
        aspect_ratio(&SvgElement::parse(r#"<svg width="24px" height="12"/>"#).unwrap()),
        Some(2.0)
    );
    assert_eq!(
        aspect_ratio(&SvgElement::parse(r#"<svg width="100%" height="12"/>"#).unwrap()),
        None
    );
    assert_eq!(aspect_ratio(&SvgElement::new("svg")), None);
    assert_eq!(
        aspect_ratio(&SvgElement::parse(r#"<svg viewBox="0 0 0 10"/>"#).unwrap()),
        None
    );
    assert_eq!(
        intrinsic_size(&SvgElement::parse(r#"<svg width="48" viewBox="0 0 24 12"/>"#).unwrap()),
        Some(Size::new(48.0, 24.0))
    );
}

#[test]
fn hex() {
    assert_eq!(parse_color("#f00"), Some(SvgRgba::new(1.0, 0.0, 0.0, 1.0)));
    assert_eq!(
        parse_color("#F008"),
        Some(SvgRgba::new(1.0, 0.0, 0.0, 8.0 / 15.0))
    );
    assert_eq!(
        parse_color("#FF415A"),
        Some(SvgRgba::new(1.0, 65.0 / 255.0, 90.0 / 255.0, 1.0))
    );
    assert_eq!(
        parse_color("#ff000080"),
        Some(SvgRgba::new(1.0, 0.0, 0.0, 128.0 / 255.0))
    );
    assert_eq!(parse_color("#12345"), None);
    assert_eq!(parse_color("#ggg"), None);
}

#[test]
fn functions() {
    assert_eq!(
        parse_color("rgb(255, 0, 0)"),
        Some(SvgRgba::new(1.0, 0.0, 0.0, 1.0))
    );
    assert_eq!(
        parse_color("rgba(0,0,255,0.5)"),
        Some(SvgRgba::new(0.0, 0.0, 1.0, 0.5))
    );
    assert_eq!(
        parse_color("rgb(100% 0% 0% / 25%)"),
        Some(SvgRgba::new(1.0, 0.0, 0.0, 0.25))
    );
    let h = parse_color("hsl(120, 100%, 50%)").unwrap();
    assert!(h.r.abs() < 1e-9 && (h.g - 1.0).abs() < 1e-9 && h.b.abs() < 1e-9);
    assert_eq!(parse_color("rgb(1,2)"), None);
}

#[test]
fn signed_view_box_preserves_cgrect_size_and_origin() {
    // CGRect.width/height are positive, but CGRect.size retains the original signs.
    let xml = r#"<svg viewBox="10 10 -10 -10"><rect width="5" height="5" fill="red"/></svg>"#;
    let svg = SvgElement::parse(xml).unwrap();
    assert_eq!(aspect_ratio(&svg), Some(1.0));
    assert_eq!(intrinsic_size(&svg), Some(Size::new(-10.0, -10.0)));
    let bmp = render(xml, Size::new(10.0, 10.0));
    assert_eq!(bmp.pixel(2.0, 2.0), RED);
    assert_eq!(bmp.pixel(7.0, 7.0), Pixel::CLEAR);
}

#[test]
fn clip_path_with_one_shape() {
    let bmp = render(
        r#"<svg viewBox="0 0 20 20"><defs><clipPath id="c"><rect x="0" y="0" width="10" height="20"/></clipPath></defs>
        <g clip-path="url(#c)"><rect width="20" height="20" rx="2" fill="red"/></g></svg>"#,
        Size::new(20.0, 20.0),
    );
    assert_eq!(bmp.pixel(5.0, 10.0), RED);
    assert_eq!(bmp.pixel(15.0, 10.0), Pixel::CLEAR);
}

/// A thread keeps the scratch storage of its last bitmap for the next of the same size (a chart
/// in every row of a list). What it kept never shows: each drawing has the pixels a thread
/// that drew nothing before gives it, in whatever order and size they come.
#[test]
fn bitmaps_drawn_one_after_another_are_drawn_alone() {
    let chart = |points: &str, color: &str| {
        SvgElement::parse(&format!(
            r##"<svg width="96" height="32" viewBox="0 0 96 32" fill="none"><polyline points="{points}" stroke="{color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>"##
        ))
        .unwrap()
    };
    // Lines that run out of the box on every side (the outline is clipped to the bitmap).
    let a = chart("0.0,17.9 12.3,13.0 30.6,3.8 38.8,0.0 57.2,13.7 75.5,32.0 96.0,9.1", "#16a34a");
    let b = chart("0.0,0.0 24.5,31.9 47.0,8.4 69.4,29.7 96.0,32.0", "#dc2626");
    let draw = |el: &SvgElement, w: u32, h: u32, scale: f64, dx: f64| {
        let mut out = vec![0u8; (w * h * 4) as usize];
        let t = Transform::new(scale, 0.0, 0.0, scale, dx, 0.0);
        assert!(bake_svg::rasterize_into(el, Size::new(96.0, 32.0), w, h, t, SvgRgba::new(0.0, 0.0, 0.0, 1.0), (0, 0), &mut out));
        assert!(out.iter().any(|&v| v != 0), "drew something");
        out
    };
    let alone = |el: &SvgElement, w: u32, h: u32, scale: f64, dx: f64| {
        std::thread::scope(|s| s.spawn(|| draw(el, w, h, scale, dx)).join().unwrap())
    };
    let (a3, b3, a2, b_off) = (alone(&a, 288, 96, 3.0, 0.0), alone(&b, 288, 96, 3.0, 0.0), alone(&a, 192, 64, 2.0, 0.0), alone(&b, 289, 96, 3.0, 0.375));
    assert!(a3 != b3);
    for _ in 0..2 {
        assert!(draw(&a, 288, 96, 3.0, 0.0) == a3);
        assert!(draw(&b, 288, 96, 3.0, 0.0) == b3);
        assert!(draw(&a, 192, 64, 2.0, 0.0) == a2);
        assert!(draw(&b, 289, 96, 3.0, 0.375) == b_off);
        assert!(draw(&b, 288, 96, 3.0, 0.0) == b3);
    }
}

/// `rasterize_into` draws into the caller's buffer the same pixels `rasterize` returns, layers
/// (group opacity, a mask, a clip path, a gradient) included, at a fractional phase and at an
/// origin.
#[test]
fn rasterize_into_draws_what_rasterize_does() {
    let logo = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/octane-logo.svg")).unwrap();
    let layered = r##"<svg viewBox="0 0 40 30">
      <defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>
        <mask id="m"><rect x="5" y="5" width="30" height="20" fill="white"/><circle cx="20" cy="15" r="6" fill="black"/></mask>
        <clipPath id="c"><circle cx="20" cy="15" r="12"/></clipPath></defs>
      <g opacity="0.6"><rect width="40" height="30" fill="url(#g)"/><path d="M2 28 L20 2 L38 28" stroke="currentColor" stroke-width="2.5" fill="none"/></g>
      <g mask="url(#m)"><rect width="40" height="30" fill="green"/></g>
      <g clip-path="url(#c)"><polyline points="0,0 40,30 0,30" stroke="#22c55e" stroke-width="1.5" fill="none"/></g>
    </svg>"##;
    for xml in [logo.as_str(), layered] {
        let el = SvgElement::parse(xml).unwrap();
        for (scale, dx, origin) in [(2.0, 0.0, (0, 0)), (3.0, 0.375, (101, 57))] {
            let size = Size::new(40.0, 30.0);
            let (w, h) = ((40.0 * scale + dx as f64).ceil() as u32, (30.0 * scale) as u32);
            let t = Transform::new(scale, 0.0, 0.0, scale, dx, 0.0);
            let color = SvgRgba::new(0.2, 0.4, 0.6, 1.0);
            let owned = bake_svg::rasterize_at(&el, size, w, h, t, color, origin).unwrap();
            let mut buf = vec![0u8; (w * h * 4) as usize];
            assert!(bake_svg::rasterize_into(&el, size, w, h, t, color, origin, &mut buf));
            assert!(buf == owned.data, "scale {scale}, origin {origin:?}: pixels differ");
            assert!(buf.iter().any(|&v| v != 0), "drew something");
        }
    }
    // A buffer too short is refused, untouched.
    let el = SvgElement::parse(layered).unwrap();
    let mut short = vec![7u8; 10];
    assert!(!bake_svg::rasterize_into(&el, Size::new(40.0, 30.0), 40, 30, Transform::new(1.0, 0.0, 0.0, 1.0, 0.0, 0.0), SvgRgba::BLACK, (0, 0), &mut short));
    assert!(short.iter().all(|&v| v == 7));
}
