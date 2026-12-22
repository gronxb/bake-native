//! Chromium 159.0.8154.6, 20×20 SVG at DPR 1, transparent screenshot.
//! Samples below use premultiplied RGBA, the native raster format.
mod support;
use bake_core::tags::Tag;
use bake_svg::{Size, SvgElement, SvgRgba, Transform, rasterize};

fn samples(body: &str, css: &str, xs: &[usize]) -> Vec<[u8; 4]> {
    let mut doc = support::mock_doc();
    let xml = format!(r#"<svg width="20" height="20" fill="red">{body}</svg>"#);
    let svg = unsafe {
        doc.load_stylesheet(&format!(".target{{{css}}}"));
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(svg, &xml);
        doc.insert_node(doc.root, svg, std::ptr::null_mut());
        doc.commit(100., 100.);
        svg
    };
    let xml = unsafe {
        (*svg)
            .custom
            .as_ref()
            .unwrap()
            .styled_svg
            .as_deref()
            .unwrap_or(&xml)
    };
    let raster = rasterize(
        &SvgElement::parse(xml).unwrap(),
        Size::new(20., 20.),
        20,
        20,
        Transform::IDENTITY,
        SvgRgba::new(0., 0., 0., 1.),
    )
    .unwrap();
    xs.iter()
        .map(|x| {
            let i = 4 * (200 + x);
            raster.data[i..i + 4].try_into().unwrap()
        })
        .collect()
}

#[test]
fn chromium_shape_visibility() {
    for tag in [
        r#"path d="M0 0h20v20H0z""#,
        r#"rect width="20" height="20""#,
        r#"circle cx="10" cy="10" r="10""#,
        r#"ellipse cx="10" cy="10" rx="10" ry="8""#,
        r#"line x2="20" y1="10" y2="10" stroke="red" stroke-width="4""#,
        r#"polygon points="0,0 20,0 20,20 0,20""#,
        r#"polyline points="0,0 20,0 20,20 0,20""#,
    ] {
        let body = format!(r#"<{tag} class="target"/>"#);
        for (css, pixel) in [
            ("opacity:.5", [128, 0, 0, 128]),
            ("opacity:0", [0; 4]),
            ("display:none", [0; 4]),
        ] {
            assert_eq!(samples(&body, css, &[10]), [pixel], "{tag} {css}");
        }
    }
}

#[test]
fn chromium_composites_each_group_once() {
    let rects = r#"<rect width="14" height="20"/><rect x="6" width="14" height="20" fill="blue"/>"#;
    let group = format!(r#"<g class="target">{rects}</g>"#);
    for (body, a) in [
        (group.clone(), 128),
        (format!(r#"<g class="target">{group}</g>"#), 64),
    ] {
        assert_eq!(
            samples(&body, "opacity:.5", &[3, 10, 17]),
            [[a, 0, 0, a], [0, 0, a, a], [0, 0, a, a]]
        );
        assert_eq!(samples(&body, "display:none", &[3, 10, 17]), [[0; 4]; 3]);
    }
}

#[test]
fn chromium_dash_phase() {
    let line = r#"<line class="target" stroke="red" stroke-width="4" y1="10" y2="10" x2="20" stroke-dasharray="4 4"/>"#;
    for (offset, alpha) in [
        ("0", [255, 255, 0, 0, 255]),
        ("4", [0, 0, 255, 255, 0]),
        ("-2px", [0, 255, 255, 0, 0]),
        ("20%", [0, 0, 255, 255, 0]),
    ] {
        let pixels = samples(
            line,
            &format!("stroke-dashoffset:{offset}"),
            &[1, 3, 5, 7, 9],
        );
        assert_eq!(pixels, alpha.map(|a| [a, 0, 0, a]), "{offset}");
    }
}
