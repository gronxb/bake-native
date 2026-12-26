//! Where a one-line field draws its letters (#1159), from the place and the line that the painter gets.
//!
//! Every expected number is measured: Chromium 159.0.8154.6 on Windows, an `<input>` with a border of 1px and a padding
//! of 7px above and below. A number is the baseline in device px from the outer top, for the font sizes 13 to 18.
use super::*;

const PARITY: &str = "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf";
const GEIST: &str = "packages/core/fonts/Geist-Variable.ttf";

struct Measured {
    scale: f32,
    font: &'static str,
    /// `height: 36px`, whatever the `line-height`.
    set: [i32; 6],
    /// No height, and `line-height: 20px`.
    automatic: [i32; 6],
}

const CHROMIUM: [Measured; 6] = [
    Measured { scale: 1.0, font: PARITY, set: [24, 24, 25, 25, 26, 26], automatic: [23, 24, 24, 25, 25, 26] },
    Measured { scale: 1.0, font: GEIST, set: [23, 23, 24, 24, 24, 25], automatic: [22, 23, 23, 23, 24, 24] },
    Measured { scale: 1.25, font: PARITY, set: [30, 30, 31, 31, 32, 33], automatic: [29, 30, 31, 31, 32, 32] },
    Measured { scale: 1.25, font: GEIST, set: [28, 29, 29, 30, 30, 31], automatic: [28, 29, 29, 29, 30, 30] },
    Measured { scale: 1.5, font: PARITY, set: [36, 36, 37, 38, 39, 39], automatic: [35, 36, 37, 37, 38, 38] },
    Measured { scale: 1.5, font: GEIST, set: [34, 35, 35, 36, 36, 37], automatic: [34, 34, 35, 35, 36, 36] },
];

/// What a field shows: the attribute that holds its text, and the text. Chromium puts a placeholder on the baseline of
/// the first font, also when its letters come from another.
const SHOWN: [(&str, &str); 3] = [("value", "H"), ("placeholder", "H"), ("placeholder", "H한")];

/// The baselines of all fields of one page in `css`, in device px from the top of each: for every size, one for each
/// of [`SHOWN`].
fn baselines(scale: f32, font: &str, css: &str) -> Vec<i32> {
    let mut host = BakeDesktopHost::new(400.0, 300.0, scale);
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../..");
    assert!(root.join(font).is_file(), "{font}");
    let registry = AppFontRegistry::from_manifest_css(&[format!("font-family: Field; src: url({font});")], &root);
    crate::text_measure::install_with_faces(None, registry.font_face_set().clone());
    *host.app_fonts().borrow_mut() = registry;
    host.set_environment(false, scale, false, "en");
    // At the top of the page, so that no field stands at a part of a device px.
    host.load_stylesheet(&format!(
        "body {{ margin: 0 }} input {{ position: absolute; top: 0; left: 0; box-sizing: border-box; width: 200px;
         border: 1px solid #ccc; padding: 7px 0; font-family: Field; {css} }}
         .s13 {{ font-size: 13px }} .s14 {{ font-size: 14px }} .s15 {{ font-size: 15px }}
         .s16 {{ font-size: 16px }} .s17 {{ font-size: 17px }} .s18 {{ font-size: 18px }}"
    ));
    let mut js = String::new();
    for size in 13..=18 {
        for (attribute, text) in SHOWN {
            js += &format!(
                "var i = __bn.create({}); __bn.className(i, 's{size}'); __bn.attr(i, {attribute:?}, {text:?}); __bn.insert(__bn.root(), i, null);",
                Tag::TextInput as u32
            );
        }
    }
    host.boot_hermes_and_eval(format!("{js} __bn.commit();").as_bytes(), "field-line.js").expect("eval the page");
    let app_fonts = host.app_fonts();
    let scene = host.build_scene(400.0, 300.0, scale);
    let fields = scene.records.iter().filter(|r| matches!(r.content, PaintContent::Control { .. }));
    fields.map(|rec| baseline(rec, &params_of(rec, &app_fonts), scale)).collect()
}

/// Where `paint_text_control` and `paint_custom_face_text` put the letters of one field.
fn baseline(rec: &crate::scene::PaintRecord, p: &ControlPaintParams<'_>, scale: f32) -> i32 {
    let value = ShownText::new(p.value, p.secure);
    let (shown, _, color) = text_and_color(p, &value, 0xFF11_1111);
    let field = Bounds {
        origin: point(px(rec.bounds.x), px(rec.bounds.y)),
        size: size(px(rec.bounds.w), px(rec.bounds.h)),
    };
    let inner = inset_bounds(field, p.insets);
    let line_height = piece_params(p, shown, Bounds::default(), color, None).line_height;
    let style = FieldStyle {
        width: inner.size.width.into(),
        height: inner.size.height.into(),
        line_height,
        align: 0,
        multiline: false,
        longest_piece: None,
    };
    let line = FieldLines::of(shown, style, |_| 10.0).line_box(0);
    let (ascent, descent, _) = field_font(p, shown, scale).line_metrics().expect("the font");
    let above = bake_core::doc::half_leading_above(line_height - (ascent + descent), scale);
    let y = f32::from(text_origin(inner, style, scale).y) + line.y + above + ascent;
    ((bake_text::round_device(f64::from(y), f64::from(scale)) - f64::from(rec.bounds.y)) * f64::from(scale)).round() as i32
}

/// Fails with every place that is not Chromium's, so that one run shows them all.
fn check(line_heights: &[&str], css: &str, chromium: impl Fn(&Measured) -> [i32; 6]) {
    let _alone = crate::text_measure::alone();
    let mut wrong = Vec::new();
    for measured in &CHROMIUM {
        let font = if measured.font == PARITY { "Parity" } else { "Geist" };
        for line_height in line_heights {
            let got = baselines(measured.scale, measured.font, &format!("line-height: {line_height}; {css}"));
            assert_eq!(got.len(), 6 * SHOWN.len(), "every field is in the scene");
            for (i, got) in got.into_iter().enumerate() {
                let (size, shown, expected) = (13 + i / SHOWN.len(), SHOWN[i % SHOWN.len()], chromium(measured)[i / SHOWN.len()]);
                if got != expected {
                    wrong.push(format!("{} {font} {size}px line-height {line_height} {shown:?}: {got}, Chromium {expected}", measured.scale));
                }
            }
        }
    }
    crate::text_measure::install(None);
    bake_text::TextSystem::set_device_scale(1.0);
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// The text of `inbox-settings` is Parity at 15px, `line-height: 20px` and scale 1.
#[test]
fn letters_of_a_field_with_a_height_stand_where_chromium_puts_them() {
    check(&["20px", "normal"], "height: 36px", |m| m.set);
}

/// The text of `ui`. At scale 1.5 its line starts between two device px.
#[test]
fn letters_of_a_field_without_a_height_stand_where_chromium_puts_them() {
    check(&["20px"], "", |m| m.automatic);
}

/// The first font of the list that is there counts, also one that the app gets only after the field was laid out. The
/// letters are large because two fonts can round to the same line at a usual size.
#[test]
fn an_automatic_height_follows_a_font_registered_later() {
    let _alone = crate::text_measure::alone();
    let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    host.load_stylesheet(
        "input { border: 0; padding: 0; flex-shrink: 0; line-height: normal; font-size: 200px;
         font-family: 'No Such Font', RegistrationProbe }",
    );
    let js = format!("var i = __bn.create({}); __bn.attr(i, 'value', 'H'); __bn.insert(__bn.root(), i, null); __bn.commit();", Tag::TextInput as u32);
    host.boot_hermes_and_eval(js.as_bytes(), "later.js").expect("eval the page");
    // The height of the field, and the normal line of the font that its letters are drawn with.
    let field = |host: &mut BakeDesktopHost| {
        let app_fonts = host.app_fonts();
        let scene = host.build_scene(400.0, 300.0, 1.0);
        let rec = scene.records.iter().find(|r| matches!(r.content, PaintContent::Control { .. })).expect("the field");
        let (_, _, normal) = field_font(&params_of(rec, &app_fonts), "H", 1.0).line_metrics().expect("the font");
        (rec.bounds.h, normal)
    };
    let before = field(&mut host);
    register_probe(&mut host);
    let after = field(&mut host);
    assert_eq!(before.0, before.1, "before");
    assert_eq!(after.0, after.1, "after");
    assert_ne!(before.0, after.0, "the new font has another line");
}
