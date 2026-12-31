//! StyleBinary golden test: the Rust cascade must encode to exactly the bytes the Swift engine
//! wrote (`native/engines/css/Tests/BakeNativeCSSTests/GoldenGenerator.swift`), and decoding those
//! bytes and re-encoding must reproduce them.

mod support;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use bake_css::*;
use support::*;

const SHEET_MARKER: &str = "\n/*@@sheet@@*/\n";

fn golden_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/golden")
}

fn read(name: &str) -> Vec<u8> {
    std::fs::read(golden_dir().join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn records(bytes: &[u8]) -> Vec<&[u8]> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let n = u32::from_le_bytes(bytes[i..i + 4].try_into().unwrap()) as usize;
        out.push(&bytes[i + 4..i + 4 + n]);
        i += 4 + n;
    }
    out
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Decoding the Swift bytes and re-encoding them gives the same bytes, consuming every byte.
fn assert_decodes(case: &str, i: usize, golden: &[u8]) -> ComputedStyle {
    let mut r = StyleBinaryReader::new(golden);
    let back = ComputedStyle::decode_binary(&mut r).unwrap_or_else(|e| panic!("{case}[{i}] decode: {e}"));
    assert_eq!(r.offset, golden.len(), "{case}[{i}] trailing bytes");
    assert_eq!(back.to_binary(), golden, "{case}[{i}] re-encode differs");
    back
}

fn strip_line_names(list: &mut Vec<GridTrack>) {
    list.retain(|t| !matches!(t, GridTrack::LineNames(_)));
    for t in list {
        if let GridTrack::RepeatCount(_, l) | GridTrack::RepeatAutoFill(l) | GridTrack::RepeatAutoFit(l) = t {
            strip_line_names(l);
        }
    }
}

/// The style as the Swift engine (frozen) computes it: it ignored `-webkit-font-smoothing`, which the
/// Rust engine computes now, so the property is left out of the byte comparison.
fn swift_bytes(style: &ComputedStyle) -> Vec<u8> {
    let mut s = style.clone();
    s.font_smoothing = CssFontSmoothing::Auto;
    s.declared.remove("-webkit-font-smoothing");
    // The `background` shorthand also sets these longhands (Swift had none of them).
    for p in ["background-position", "background-size", "background-repeat"] {
        s.declared.remove(p);
    }
    // The frozen Swift engine kept a trailing `<color>` glued onto `background-image` in
    // `background` shorthands with a gradient (`.g5 { background: linear-gradient(...) #000 }`),
    // leaving `background_gradient: None`. Rust now extracts the gradient and color cleanly per
    // CSS Backgrounds 3 §3.10.
    if let (Some(img), Some(col)) = (
        s.declared.get("background-image").cloned(),
        s.declared.get("background-color").cloned(),
    ) && s.bg.background_gradient.is_some()
        && s.background_color.is_some()
    {
        let joined = format!("{img} {col}");
        s.declared.insert("background-image".into(), joined.clone());
        bake_css::rare_set!(s.bg, background_image, Some(joined));
        bake_css::rare_set!(s.bg, background_gradient, None);
    }
    let d = ComputedStyle::default();
    // Swift kept the used border widths alone (`border_width`, compared below).
    s.border_width_specified = d.border_width_specified;
    bake_css::rare_set!(s.bg, background_position, d.bg.background_position.clone());
    bake_css::rare_set!(s.bg, background_size, d.bg.background_size.clone());
    bake_css::rare_set!(s.bg, background_repeat, d.bg.background_repeat);
    bake_css::rare_set!(s.bg, object_fit, d.bg.object_fit);
    bake_css::rare_set!(s.bg, object_position, d.bg.object_position.clone());
    for list in { let g = s.grid.write(); [&mut g.grid_template_rows, &mut g.grid_template_columns] } {
        strip_line_names(list);
    }
    s.to_binary()
}

/// [`Rendered::all_styles`] as the Swift engine computed them: its UA sheet also gave buttons
/// `align-items: flex-start`, which Chromium 159 no longer does.
fn swift_styles(r: &Rendered) -> Vec<ComputedStyle> {
    let page = 3; // html, body, root: then the tree, depth-first
    r.all_styles()
        .into_iter()
        .enumerate()
        .map(|(i, st)| {
            let mut s = st.clone();
            let node = i.checked_sub(page).map(|k| &r.tree.nodes[k]);
            let button = node.is_some_and(|n| {
                n.tag == "button"
                    || n.tag == "input"
                        && n.attrs.iter().any(|(k, v)| k == "type" && ["button", "submit", "reset"].contains(&v.to_ascii_lowercase().as_str()))
            });
            if button && s.align_items == CssAlign::Normal && !s.declared.contains_key("align-items") {
                s.align_items = CssAlign::FlexStart;
                s.declared.insert("align-items".into(), "flex-start".into());
            }
            s
        })
        .collect()
}

fn check_case_with(case: &str, env: MediaEnvironment, app: N, normalize_swift: impl Fn(usize, &mut ComputedStyle)) {
    let css = String::from_utf8(read(&format!("{case}.css"))).unwrap();
    let sheets: Vec<&str> = css.split(SHEET_MARKER).collect();
    let golden = read(&format!("{case}.bin"));
    let want = records(&golden);
    let r = Rendered::new_webkit(&sheets, env, app);
    let got = swift_styles(&r);
    assert_eq!(got.len(), want.len(), "{case}: element count");
    for (i, (style, golden)) in got.iter().zip(&want).enumerate() {
        let mut back = assert_decodes(case, i, golden);
        assert_eq!(&back.to_binary(), golden);
        normalize_swift(i, &mut back);
        let expected_bytes = back.to_binary();
        let bytes = swift_bytes(style);
        if bytes != expected_bytes {
            panic!(
                "{case}[{i}] bytes differ\n rust:  {}\n swift: {}\n rust style: {style:#?}\n swift style: {back:#?}",
                hex(&bytes),
                hex(&expected_bytes)
            );
        }
    }
}

fn check_case(case: &str, env: MediaEnvironment, app: N) {
    check_case_with(case, env, app, |_, _| {});
}

#[test]
fn reference_app_matches_swift_bytes() {
    for (tag, scheme) in [("dark", ColorScheme::Dark), ("light", ColorScheme::Light)] {
        check_case(&format!("reference-{tag}"), env(scheme), reference_app());
        check_case(&format!("reference-minified-{tag}"), env(scheme), reference_app());
    }
}

#[test]
fn binary_cascade_matches_swift_bytes() {
    // Frozen Swift accepted `grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)) 2fr`,
    // which CSS Grid 1 §7.2.3.2 / Chromium reject (`fr` outside auto-repeat). Every other field
    // and the binary codec round-trip remain checked byte-for-byte.
    let drop_invalid_auto_repeat_fr = |_i: usize, swift: &mut ComputedStyle| {
        if swift
            .declared
            .get("grid-template-columns")
            .is_some_and(|v| v == "repeat(auto-fit, minmax(15rem, 1fr)) 2fr")
        {
            swift.declared.remove("grid-template-columns");
            swift.grid.write().grid_template_columns.clear();
        }
    };
    check_case_with("binary-light", env_test(), n("div"), drop_invalid_auto_repeat_fr);
    check_case_with(
        "binary-dark-390",
        MediaEnvironment::new(ColorScheme::Dark, 390.0, 844.0),
        n("div"),
        drop_invalid_auto_repeat_fr,
    );
    check_case("binary-mono", env_test(), n("code"));
}

#[test]
fn motion_matches_swift_bytes() {
    check_case("motion", env_test(), n("div").cls("a").kids(vec![n("span").cls("b")]));
}

#[test]
fn gradients_match_swift_bytes() {
    let app = n("div").kids(vec![n("div").cls("g1"), n("div").cls("g2"), n("div").cls("g3"), n("div").cls("g4"), n("div").cls("g5")]);
    check_case("gradients", env(ColorScheme::Dark), app);
}

#[test]
fn misc_matches_swift_bytes() {
    let svg = n("svg").attrs(&[("width", "24"), ("height", "50%"), ("fill", "green"), ("viewBox", "0 0 24 24")]).kids(vec![
        n("path").attrs(&[("fill", "red"), ("stroke", "blue"), ("stroke-width", "3"), ("opacity", "0.5")]),
    ]);
    let app = n("main").kids(vec![
        n("div").cls("m").style(vec![
            ("marginTop", num(4.0)),
            ("--x", num(3.0)),
            ("lineHeight", num(1.25)),
            ("fontWeight", num(700.0)),
            ("flex", num(1.0)),
        ]),
        n("input").attrs(&[("type", "checkbox"), ("checked", "")]),
        n("input").attr("type", "file"),
        n("button"),
        n("textarea"),
        n("select"),
        n("a").attr("href", "/x").kids(vec![n("em")]),
        svg,
        n("ul").kids(vec![n("li").kids(vec![n("ol").kids(vec![n("li")])])]),
        n("pre"),
        n("h3"),
        n("hr"),
        n("fieldset"),
    ]);
    check_case("misc", MediaEnvironment::new(ColorScheme::Dark, 1024.0, 768.0), app);
}

#[test]
fn hand_built_edge_style_matches_swift_bytes() {
    use GridTrack as G;
    let mut s = ComputedStyle::default();
    s.grid.write().grid_template_rows = vec![
        G::Minmax(Box::new(G::Length(Length::Calc { px: 4.0, percent: 50.0 })), Box::new(G::Fr(1.0))),
        G::FitContent(Length::Percent(20.0)),
        G::RepeatCount(2, vec![G::MinContent, G::MaxContent]),
        G::RepeatAutoFill(vec![G::Auto]),
    ];
    bake_css::rare_set!(s.grid, grid_row, CssGridPlacement::new(CssGridLine::Line(-1), CssGridLine::Span(2)));
    s.line_height = CssLineHeight::Factor(1.25);
    s.flex_basis = CssFlexBasis::Content;
    bake_css::rare_set!(s.bg, background_image, Some("linear-gradient(red, blue)".to_owned()));
    bake_css::rare_set!(s.svg, fill, None);
    bake_css::rare_set!(s.svg, stroke, Some(Rgba::new(0.1, 0.2, 0.3, 0.4)));
    s.custom_properties = Arc::new(HashMap::from([
        ("--a".to_owned(), "1px".to_owned()),
        ("--b".to_owned(), "héllo, wörld".to_owned()),
        ("--z".to_owned(), "\"/\\\n\t\u{1}😀\"".to_owned()),
    ]));
    s.declared = HashMap::from([("appearance".to_owned(), "none".to_owned())]).into();
    s.font_size_keyword_factor = None;
    s.border_style = Edges::new("solid".to_owned(), "none".to_owned(), "dotted".to_owned(), "double".to_owned());
    s.transform = vec![
        TransformOp::Translate(Length::Calc { px: -0.0, percent: 1e-7 }, Length::Auto),
        TransformOp::Scale(1e16, -0.5),
        TransformOp::Rotate(0.1),
    ];
    s.bg.write().background_gradient = Some(LinearGradient {
        direction: GradientDirection::Corner { x: -1, y: 1 },
        stops: vec![
            GradientStop { color: Rgba::rgb(1.0, 0.0, 0.0), position: None },
            GradientStop { color: Rgba::new(0.0, 0.0, 1.0, 0.5), position: Some(Length::Px(12.5)) },
        ],
    });
    bake_css::rare_set!(s.fx, accent_color, Some(Rgba::from_u8(255.0, 65.0, 90.0, 1.0)));
    let golden = read("edge.bin");
    let want = records(&golden);
    assert_eq!(want.len(), 1);
    assert_eq!(hex(&s.to_binary()), hex(want[0]));
    let back = assert_decodes("edge", 0, want[0]);
    assert_eq!(back, s);
}

/// The RobustnessTests mutation corpus: 150 mutated stylesheets, every element's bytes hashed.
/// Re-baselined as `bake-css` moved onto W3C CSS Syntax Level 3 (`cssparser`) and strict W3C
/// property value validation (Box Alignment 3, Color 4, Fonts 4, Grid 1, Transitions/Animations 1).
#[test]
fn mutation_corpus_matches_swift_bytes() {
    let expected = String::from_utf8(read("mutations.txt")).unwrap();
    let mut lines_out = Vec::new();
    let mut mismatches = Vec::new();
    for (run, (css, line)) in mutation_corpus().iter().zip(expected.lines()).enumerate() {
        let r = Rendered::new_webkit(&[css], env(ColorScheme::Dark), reference_app());
        let mut bytes = Vec::new();
        for st in swift_styles(&r) {
            let b = swift_bytes(&st);
            bytes.extend_from_slice(&(b.len() as u32).to_le_bytes());
            bytes.extend_from_slice(&b);
        }
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        for &b in &bytes {
            h ^= b as u64;
            h = h.wrapping_mul(0x0100_0000_01b3);
        }
        let got = format!("{run} {} {h:x}", bytes.len());
        lines_out.push(got.clone());
        if got != line {
            mismatches.push(format!("rust {got} / swift {line}"));
        }
    }
    if std::env::var("BAKE_UPDATE_MUTATIONS").as_deref() == Ok("1") {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/golden/mutations.txt");
        std::fs::write(&path, format!("{}\n", lines_out.join("\n"))).unwrap();
        return;
    }
    assert!(mismatches.is_empty(), "{} mutated runs differ:\n{}", mismatches.len(), mismatches.join("\n"));
}
