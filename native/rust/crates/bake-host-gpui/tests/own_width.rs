//! A word in a box of exactly its own width stays on one line, with this host's own measure (#532). `OwnWidthTests.swift`
//! and `OwnWidthTest.kt` are the same check. A file of its own: the device scale belongs to the whole process.
//!
//! On a Mac the rows of the initial family and of `system-ui` are the same font, and use the measure without a window. They
//! are no proof for a text in a window, which has another measure (#1132). On Windows they are Times New Roman and Segoe UI.

use bake_core::tags::Tag;
use bake_host_gpui::host::BakeDesktopHost;

/// Name, declaration, and whether the app brings the font. A text without a `font-family` has the initial one of CSS, Times.
const FONTS: [(&str, &str, bool); 3] =
    [("initial family", "", false), ("system-ui", "font-family: system-ui", false), ("app font", "font-family: Probe", true)];

/// The scales to check a font at. A Mac has only the scales 1 and 2, and an app font can miss at the others there (#1132).
fn scales(app_font: bool) -> &'static [f32] {
    if cfg!(target_os = "macos") && app_font { &[1., 2.] } else { &[1., 1.25, 1.5, 2., 2.625, 3.] }
}

/// Words of Bake Parity Sans that end on a layout unit (1/64 device px) at the scale. There is no room between such a
/// word and the edge of its box, so a width that is rounded twice, or compared unrounded, can be wider than the box.
const ON_THE_GRID: [(f32, &[(&str, f32)]); 2] = [
    (1.25, &[
        ("iub", 9.1), ("nnmmmmiu", 9.6), ("nnnmmmib", 11.1), ("miib", 12.8), ("iiblll", 12.8), ("bllllll", 12.8),
        ("mmiiiubb", 12.8), ("nnnibbl", 14.6), ("mdddl", 17.6), ("miiddl", 19.1), ("mmblll", 19.2), ("nniillll", 19.2),
    ]),
    (2.625, &[
        ("nnndl", 9.9), ("nmmmibbb", 10.9), ("nnnmidl", 12.9), ("nnnmdbll", 13.4), ("ddddbbb", 13.9), ("nmmiub", 15.4),
        ("nnndb", 17.4), ("mmmiddbb", 18.1), ("mmmdbbb", 18.9), ("nnndl", 19.8),
    ]),
];

/// The box of each word, as wide as the word, in one layout at `scale`.
fn boxes(host: &mut BakeDesktopHost, scale: f32, font: &str, words: &[(&str, f32)]) -> Vec<(f32, f32)> {
    host.set_environment(false, scale, false, "en");
    // SAFETY: the document stays in its host, and the nodes belong to it and are used only here.
    unsafe {
        let doc = host.document_mut();
        doc.replace_stylesheet(&format!(
            ".words {{ position: absolute; display: flex; flex-direction: column; align-items: flex-start }}
             .word {{ width: max-content; line-height: 20px; {font} }}"
        ));
        let column = doc.create_node(Tag::View);
        doc.set_class_list(column, "words");
        doc.insert_node(doc.root, column, std::ptr::null_mut());
        let nodes: Vec<_> = words
            .iter()
            .map(|(word, size)| {
                let node = doc.create_node(Tag::Text);
                doc.set_class_list(node, "word");
                doc.set_attr(node, "style", Some(&format!("font-size: {size}px")));
                doc.set_text(node, word);
                doc.insert_node(column, node, std::ptr::null_mut());
                node
            })
            .collect();
        doc.commit(390., 844.);
        let rects = nodes.iter().map(|node| doc.node_rect(*node)).map(|rect| (rect.w, rect.h)).collect();
        doc.remove_node(doc.root, column);
        rects
    }
}

#[test]
fn a_word_in_a_box_of_its_own_width_is_on_one_line() {
    let fonts = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5/fonts");
    let bundle = std::env::temp_dir().join(format!("bake-own-width-{}", std::process::id()));
    std::fs::create_dir_all(&bundle).unwrap();
    std::fs::copy(fonts.join("BakeParitySans-Regular.ttf"), bundle.join("face.ttf")).unwrap();
    let manifest = r#"{ "fonts": [{ "css": "font-family: \"Probe\"; src: url(\"face.ttf\"); font-weight: 1 1000;" }] }"#;
    std::fs::write(bundle.join("manifest.json"), manifest).unwrap();
    let mut host = BakeDesktopHost::new(390., 844., 1.);
    host.set_bundle_dir(Some(bundle.clone()));

    let mut words: Vec<(&str, f32)> = ON_THE_GRID.iter().flat_map(|(_, words)| words.iter().copied()).collect();
    words.extend((90..=200_u16).flat_map(|tenths| ["Mina", "Kim"].map(|word| (word, f32::from(tenths) / 10.))));
    let mut wrong = Vec::new();
    let mut widths = Vec::new();
    for (name, font, app_font) in FONTS {
        // One em of 2048px is one px for each unit of Bake Parity Sans.
        let long: Vec<_> = words.iter().map(|(word, _)| (*word, 2048.)).collect();
        let units = boxes(&mut host, 1., font, &long);
        widths.push(units.iter().map(|(w, _)| *w).collect::<Vec<_>>());
        for &scale in scales(app_font) {
            let rects = boxes(&mut host, scale, font, &words);
            let mut wider = 0;
            for (((word, size), (w, h)), (units, _)) in words.iter().zip(&rects).zip(&units) {
                assert!(*w > 5. && *w < 200., "SETUP: {word} at {size}px is {w}px wide");
                // Where the box ends before the unrounded word, a host that compares the two breaks the line.
                let whole = f64::from(*units) * f64::from(*size) / 2048.;
                let left = app_font && whole as f32 > *w;
                wider += usize::from(left);
                if left || *h != 20. {
                    println!("{name}: {word} {size}px at {scale}: word {whole}, box {w}, wider {left}, {}", h / 20.);
                }
                if *h != 20. {
                    wrong.push(format!("{name}: {word} {size}px at {scale}: {w}px wide, {} lines", h / 20.));
                }
            }
            // Only the units of the app font are known, so only there the word itself is compared with its box.
            let wider = if app_font { format!(", {wider} wider than their box") } else { String::new() };
            println!("{name} at {scale}: {} words{wider}", words.len());
        }
        if app_font {
            for (scale, sample) in ON_THE_GRID {
                for (word, size) in sample {
                    let i = words.iter().position(|w| w == &(*word, *size)).unwrap();
                    let end = f64::from(units[i].0) * f64::from(*size) / 2048. * f64::from(scale) * 64.;
                    assert!((end - end.round()).abs() < 0.01, "SETUP: {word} {size}px at {scale} ends at {end} units");
                }
            }
        }
    }
    std::fs::remove_dir_all(&bundle).unwrap();
    assert!(!cfg!(windows) || widths[0] != widths[1], "SETUP: system-ui is the initial family here");
    assert!(widths[1] != widths[2], "SETUP: the app font is system-ui here");
    assert!(wrong.is_empty(), "{} boxes:\n{}", wrong.len(), wrong.join("\n"));
}
