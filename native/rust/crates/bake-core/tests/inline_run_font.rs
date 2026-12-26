//! The font of a plain string between styled texts, on a host without an installed text engine (iOS, Android and
//! macOS): the lines of a paragraph have the heights that the fonts of its texts give (CSS Inline Layout 3).
use bake_core::doc::HostFontMetrics;
use bake_core::node::Node;
use bake_core::tags::Tag;

mod support;
use support::{mock_doc, MockDoc};

/// "Low" is 12 above and 4 below the baseline, "Tall" 20 and 8, any other font 15 and 5.
fn document(css: &str) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.styled_measure = Some(|_, _, s, size, _, _, _, _, _, _| Some((s.chars().count() as f32 * size * 0.5, size)));
    doc.styled_font_metrics = Some(|_, families, _, _, _| {
        let (ascent, descent) = match families.first().map(String::as_str) {
            Some("Low") => (12.0, 4.0),
            Some("Tall") => (20.0, 8.0),
            _ => (15.0, 5.0),
        };
        Some(HostFontMetrics { ascent, descent, normal_line_height: ascent + descent, ..Default::default() })
    });
    if !css.is_empty() {
        // SAFETY: the test owns the live document.
        unsafe { doc.load_stylesheet(css) };
    }
    doc
}

/// A string as a renderer writes it: a node without a style of its own.
unsafe fn string(doc: &mut MockDoc, parent: *mut Node, text: &str) {
    // SAFETY: the caller passes a live document and one of its nodes.
    unsafe {
        let n = doc.create_node(Tag::Text);
        doc.set_attr(n, "data-bake-text", Some("1"));
        doc.set_text(n, text);
        doc.insert_node(parent, n, std::ptr::null_mut());
    }
}

/// The height of `<Text class="p">` with these texts. One with a class is in a `<Text>` of that class.
fn height(css: &str, texts: &[(&str, &str)]) -> f32 {
    let mut doc = document(css);
    // SAFETY: the test owns the live document.
    unsafe {
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "p");
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        for (class, text) in texts {
            if class.is_empty() {
                string(&mut doc, p, text);
                continue;
            }
            let inner = doc.create_node(Tag::Text);
            doc.set_class_list(inner, class);
            doc.insert_node(p, inner, std::ptr::null_mut());
            string(&mut doc, inner, text);
        }
        doc.commit(390.0, 844.0);
        (*p).applied.frame.unwrap().h
    }
}

#[test]
fn each_line_has_the_height_of_its_own_fonts() {
    const NORMAL: &str = "body { margin: 0 } .p { font-family: Low; font-size: 16px; white-space: pre } .tall { font-family: Tall }";
    const FIXED: &str =
        "body { margin: 0 } .p { font-family: Low; font-size: 16px; line-height: 30px; white-space: pre } .tall { font-family: Tall }";
    // With a line height of 30, "Low" has 19 above and 11 below the baseline, "Tall" 21 and 9: a line with both is 32.
    let cases: &[(&str, &str, &[(&str, &str)], f32)] = &[
        ("no font named", "", &[("", "one"), ("", " two")], 20.0),
        ("one font", NORMAL, &[("", "one"), ("", " two")], 16.0),
        ("a taller font at the end", NORMAL, &[("", "low "), ("tall", "tall")], 28.0),
        ("a taller font at the start", NORMAL, &[("tall", "tall"), ("", " low")], 28.0),
        ("a taller font in the last line", NORMAL, &[("", "low\n"), ("tall", "tall")], 44.0),
        ("a taller font in the first line only", NORMAL, &[("tall", "tall"), ("", "\nlow")], 44.0),
        ("the same, line-height 30px", FIXED, &[("tall", "tall"), ("", "\nlow")], 62.0),
    ];
    let mut wrong = Vec::new();
    for (name, css, texts, want) in cases {
        let got = height(css, texts);
        // Not println!: a green test must print the table too.
        use std::io::Write as _;
        writeln!(std::io::stderr(), "LINE-HEIGHT-TABLE {name}: {got}, expected {want}").unwrap();
        if (got - want).abs() > 0.01 {
            wrong.push(format!("{name}: {got}, expected {want}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}
