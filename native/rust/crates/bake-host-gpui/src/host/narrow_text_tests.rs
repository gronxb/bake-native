//! Text in a box narrower than one character, from the stylesheet to the lines, with this host's own measure (#532).
//! `NarrowTextTests.swift` and `NarrowTextMeasureDeviceTest.kt` have the same cases. The expected lines are the ones
//! of Chromium 159.0.8154.6 at device scale 1 and 3 (`docs/design/narrow-text/widths.html`).
use super::BakeDesktopHost;
use bake_core::tags::Tag;

/// Name, class, text, its number of lines. The core places the lines unless a word may be cut (`anywhere`).
const CASES: [(&str, &str, &str, usize); 5] = [
    ("two words", "", "Mina Kim", 2),
    ("Korean", "", "한국 사람", 4),
    ("a long word", "", "extraordinary", 1),
    ("a long word that may be cut", "anywhere", "extraordinary", 13),
    ("right to left", "rtl", "שלום עולם", 2),
];

/// What is wrong with each case at 0, 0.3 and 0.6px in a host whose texts have the style `font`.
fn wrong_cases(host: &mut BakeDesktopHost, font: &str) -> Vec<String> {
    let doc = &mut host.doc;
    let mut wrong = Vec::new();
    for (name, class, text, lines) in CASES {
        for width in [0., 0.3, 0.6] {
            // SAFETY: the nodes belong to this document and are used only here.
            unsafe {
                // `load_stylesheet` skips a sheet that it has, so a width that comes again would not apply.
                doc.replace_stylesheet(&format!(
                    ".box {{ flex: none; width: {width}px }} .text {{ font-size: 16px; line-height: 20px; {font} }}
                     .anywhere {{ overflow-wrap: anywhere }} .rtl {{ direction: rtl }}"
                ));
                let bx = doc.create_node(Tag::View);
                doc.set_class_list(bx, "box");
                doc.insert_node(doc.root, bx, std::ptr::null_mut());
                let node = doc.create_node(Tag::Text);
                doc.set_class_list(node, &format!("text {class}"));
                doc.set_text(node, text);
                doc.insert_node(bx, node, std::ptr::null_mut());
                doc.commit(390., 844.);

                let box_width = doc.node_rect(bx).w;
                assert!((box_width - width).abs() < 0.02, "{name}: the box is {box_width}px wide, not {width}px");
                let rect = doc.node_rect(node);
                let counted = doc.text_lines(node);
                if (rect.h, counted) != (lines as f32 * 20., Some(lines as u32)) {
                    wrong.push(format!("{name} at {width}px: {}px high, {counted:?} lines, not {lines}", rect.h));
                }
                let pieces: Vec<_> = (*node).text_fragments().iter().filter(|f| !f.text.trim().is_empty()).collect();
                let by_core = class != "anywhere";
                let sticks_out = |x: f32, w: f32| match class {
                    "rtl" => x < -8. && (x + w - rect.w).abs() < 0.1,
                    _ => x.abs() < 0.1 && w > 8.,
                };
                if pieces.is_empty() == by_core || !pieces.iter().all(|f| sticks_out(f.frame.x, f.frame.w)) {
                    let found: Vec<_> = pieces.iter().map(|f| (&f.text, f.frame.x, f.frame.w)).collect();
                    wrong.push(format!("{name} at {width}px: the pieces of the core are {found:?}"));
                }
            }
        }
    }
    wrong
}

#[test]
fn the_default_font_breaks_narrow_lines_as_chromium() {
    let wrong = wrong_cases(&mut BakeDesktopHost::new(390., 844., 1.), "");
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

#[test]
fn an_app_font_breaks_narrow_lines_as_chromium() {
    let mut host = BakeDesktopHost::new(390., 844., 1.);
    let fonts = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5/fonts");
    let css = r#"font-family: "Bake Parity Sans"; src: url("BakeParitySans-Regular.ttf"); font-weight: 1 1000;"#;
    *host.app_fonts().borrow_mut() = crate::fonts::AppFontRegistry::from_manifest_css(&[css.into()], &fonts);
    let wrong = wrong_cases(&mut host, r#"font-family: "Bake Parity Sans""#);
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// Number `n` of the test below, in one of three shapes.
fn number(n: usize) -> String {
    let digits = n * 7919 % 100_003;
    match n % 3 {
        0 => format!("${}.{:02}", digits / 100 % 1000, digits % 100),
        1 => format!("{},{:03}", digits / 1000, digits % 1000),
        _ => format!("+1{}.7%", digits % 1000),
    }
}

/// The median width of the first nine numbers, three of each shape, in the style `font`. It has a host of its own, so the
/// host under test has not seen these characters.
fn middle_width(font: &str) -> f32 {
    let mut host = BakeDesktopHost::new(390., 844., 1.);
    let doc = &mut host.doc;
    // SAFETY: the nodes belong to this document and are used only here.
    unsafe {
        doc.load_stylesheet(&format!(
            ".max {{ align-self: flex-start; width: max-content }} .text {{ font-size: 16px; line-height: 20px; {font} }}"
        ));
        let nodes: [_; 9] = std::array::from_fn(|n| {
            let bx = doc.create_node(Tag::View);
            doc.set_class_list(bx, "max");
            doc.insert_node(doc.root, bx, std::ptr::null_mut());
            let node = doc.create_node(Tag::Text);
            doc.set_class_list(node, "text");
            doc.set_text(node, &number(n));
            doc.insert_node(bx, node, std::ptr::null_mut());
            node
        });
        doc.commit(390., 844.);
        let mut widths = nodes.map(|node| doc.node_rect(node).w);
        widths.sort_by(f32::total_cmp);
        widths[4]
    }
}

/// In a box of fixed height the core knows from the font's characters whether a new number fits; with an automatic height it
/// measures the number. Both have to say the same in real fonts, which have kerning.
#[test]
fn a_new_number_fits_a_fixed_box_exactly_when_it_fits_one_with_an_automatic_height() {
    for font in ["", "font-family: system-ui", "font-family: system-ui; font-weight: 700"] {
        let width = middle_width(font);
        let mut host = BakeDesktopHost::new(390., 844., 1.);
        let doc = &mut host.doc;
        // SAFETY: the nodes belong to this document and are used only here.
        unsafe {
            doc.load_stylesheet(&format!(
                "html, body, #root {{ height: 100%; margin: 0 }}
                 .text {{ flex: none; width: {width}px; font-size: 16px; line-height: 20px; {font} }} .fixed {{ height: 20px }}"
            ));
            let nodes = ["text fixed", "text"].map(|class| {
                let node = doc.create_node(Tag::Text);
                doc.set_class_list(node, class);
                doc.set_text(node, "$1");
                doc.insert_node(doc.root, node, std::ptr::null_mut());
                node
            });
            doc.commit(390., 844.);
            let mut seen = [0; 2];
            for n in 0..500 {
                let word = number(n);
                for node in nodes {
                    doc.set_text(node, &word);
                }
                doc.commit(390., 844.);
                let [fixed, measured] = nodes.map(|node| !(*node).text_fragments().is_empty());
                assert_eq!(fixed, measured, "{word:?} in {font:?}: whether the core places it");
                seen[usize::from(measured)] += 1;
            }
            println!("{font:?}: {seen:?} fit and stick out at {width}px");
            assert!(seen.into_iter().all(|count| count > 50), "SETUP: {font:?} at {width}px: {seen:?}");
        }
    }
}

/// The measure cuts a word that is too wide, but the min-content width still counts whole words, so a flex item does not
/// get narrower than its word (CSS Sizing 3 §5.1, Flexbox §4.5).
#[test]
fn an_item_is_at_least_as_wide_as_its_word_in_the_default_font() {
    let mut host = BakeDesktopHost::new(390., 844., 1.);
    let doc = &mut host.doc;
    // SAFETY: the nodes belong to this document and are used only here.
    unsafe {
        doc.load_stylesheet(
            ".row { display: flex; flex-direction: row; width: 10px } .min { align-self: flex-start; width: min-content }
             .max { align-self: flex-start; width: max-content } .text { font-size: 16px; line-height: 20px }",
        );
        let sizes = ["max", "min", "row"].map(|class| {
            let bx = doc.create_node(Tag::View);
            doc.set_class_list(bx, class);
            doc.insert_node(doc.root, bx, std::ptr::null_mut());
            let node = doc.create_node(Tag::Text);
            doc.set_class_list(node, "text");
            doc.set_text(node, "extraordinary");
            doc.insert_node(bx, node, std::ptr::null_mut());
            doc.commit(390., 844.);
            let rect = doc.node_rect(node);
            (rect.w, rect.h)
        });
        assert!(sizes[0].0 > 60. && sizes[0].1 == 20., "{sizes:?}");
        assert_eq!(sizes, [sizes[0]; 3], "max-content, min-content, an item in a row of 10px");
    }
}
