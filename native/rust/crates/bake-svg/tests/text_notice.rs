//! #580: SVG text is not drawn. An SVG the build cannot see (a file from the network, a string made
//! at run time) is named once per source in development, and the rest of it is still drawn.
//! What the build sees: `packages/cli/test/svg-text.test.ts`.

use bake_svg::{SvgElement, TextNotices};

const MON: &str = r#"<svg width="10" height="10"><g><text>Mon</text></g><path d="M0 0H9"/></svg>"#;

fn svg(xml: &str) -> SvgElement {
    SvgElement::parse(xml).expect("an svg")
}

#[test]
fn a_source_with_text_is_named_once() {
    let mut notices = TextNotices::default();
    let first = notices
        .check("https://a.test/mon.svg", &svg(MON))
        .expect("a notice");
    assert!(first.contains("https://a.test/mon.svg"), "{first}");
    assert!(first.contains("over the SVG"), "{first}");
    assert_eq!(notices.check("https://a.test/mon.svg", &svg(MON)), None);
    assert!(notices.check("https://a.test/tue.svg", &svg(MON)).is_some());
}

#[test]
fn every_text_element_counts_and_a_title_does_not() {
    for (body, named) in [
        ("<text/>", true),
        ("<tspan>a</tspan>", true),
        ("<textPath>a</textPath>", true),
        ("<title>text</title><desc>text</desc>", false),
        ("<path d='M0 0'/>", false),
    ] {
        let mut notices = TextNotices::default();
        let xml = format!("<svg width='10' height='10'>{body}</svg>");
        assert_eq!(
            notices.check("a.svg", &svg(&xml)).is_some(),
            named,
            "{body}"
        );
    }
}

/// A `data:` URI can be long: the notice shows its start only.
#[test]
fn a_long_source_is_shortened() {
    let source = format!("data:image/svg+xml,{}", "a".repeat(10_000));
    let notice = TextNotices::default()
        .check(&source, &svg(MON))
        .expect("a notice");
    assert!(notice.len() < 400, "{}", notice.len());
}
