//! A stylesheet and a style declaration must give the same build diagnostic.
use bake_css::{NATIVE_TARGETS, Vars, lint_inline_declarations, lint_with};

fn check(declaration: &str, expected: Option<(&str, &str)>) {
    let css = format!(".icon {{ {declaration} }}");
    let vars = Vars::new();
    for target in [None].into_iter().chain(NATIVE_TARGETS.map(Some)) {
        let sheet = lint_with(&css, target, &vars);
        let inline = lint_inline_declarations(declaration, target, &vars);
        let context = format!("{target:?} {declaration}");
        assert_eq!(sheet.len(), usize::from(expected.is_some()), "{context}: {sheet:?}");
        assert_eq!(sheet.first().map(|d| (d.id, &d.message)), inline.as_ref().map(|d| (d.id, &d.message)), "{context}");
        match expected {
            Some((id, name)) => {
                let d = inline.expect(&context);
                assert_eq!(d.id, id, "{context}");
                assert!(d.message.contains(name), "{context}: {}", d.message);
                if id == "css-transition-property" {
                    assert!(d.message.contains("at once"), "{context}: {}", d.message);
                }
            }
            None => assert!(sheet.is_empty(), "{context}: {sheet:?}"),
        }
    }
}

#[test]
fn stroke_dashes_are_attributes_only() {
    for name in ["stroke-dasharray", "stroke-dashoffset"] {
        for value in ["4px", "var(--spacing)", "initial"] {
            check(&format!("{name}: {value}"), Some(("css-property", name)));
        }
    }
    check("fill: red; stroke: blue; opacity: 50%; display: none", None);
}

#[test]
fn svg_transitions_need_a_property_that_animates() {
    for (properties, shorthand, name) in [
        ("fill", "fill 1s", "fill"),
        ("stroke", "stroke 1s", "stroke"),
        ("fill, stroke", "fill 1s, stroke .3s ease", "fill"),
        ("stroke-dashoffset", "stroke-dashoffset 1s", "stroke-dashoffset"),
        ("stroke-dasharray", "stroke-dasharray 1s", "stroke-dasharray"),
        ("display, fill", "display 1s, fill 1s", "fill"),
        ("FILL", "1s ease-in FILL", "fill"),
        ("var(--paint, stroke)", "var(--paint, stroke) 1s", "stroke"),
    ] {
        let expected = Some(("css-transition-property", name));
        check(&format!("transition-property: {properties}"), expected);
        check(&format!("transition: {shorthand}"), expected);
    }
}

#[test]
fn mixed_lists_keep_their_real_transitions() {
    for declaration in [
        "transition: fill 1s, opacity 2s",
        "transition-property: color, stroke",
        "transition: stroke-dashoffset 1s, height 1s",
        "transition-property: stroke-dasharray, transform",
        "transition-property: all",
        "transition: all 1s",
        "transition: fill 1s, all .5s",
        "transition-property: all, stroke",
        "transition-property: color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, --tw-gradient-from, --tw-gradient-via, --tw-gradient-to",
    ] {
        check(declaration, None);
    }
}
