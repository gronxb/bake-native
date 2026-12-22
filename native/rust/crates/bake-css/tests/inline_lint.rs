use bake_css::{Vars, collect_vars, lint_inline_declarations};

#[test]
fn inline_declarations_accept_valid_css_text() {
    let vars = Vars::new();
    assert!(lint_inline_declarations("", None, &vars).is_none());
    assert!(lint_inline_declarations("isolation: isolate; box-shadow: 0px 2px 6px rgba(0,0,0,0.2);", None, &vars).is_none());
    assert!(lint_inline_declarations("border: 1px solid #d1d1d6; transform-origin: center;", None, &vars).is_none());
    assert!(lint_inline_declarations("grid-template-columns: repeat(2, 1fr); gap: 8px 16px;", None, &vars).is_none());
    // Line-clamp idiom without sibling `overflow` (overflow lives on STYLE_KEY or stylesheet class).
    assert!(lint_inline_declarations("display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;", None, &vars).is_none());
    // Unresolved external CSS custom property is resolved at cascade time.
    assert!(lint_inline_declarations("color: var(--theme-fg);", None, &vars).is_none());
}

#[test]
fn inline_declarations_reject_unparseable_values_and_unknown_properties() {
    let vars = Vars::new();
    let d1 = lint_inline_declarations("box-shadow: banana;", None, &vars).expect("invalid box-shadow");
    assert_eq!(d1.id, "css-value");

    let d2 = lint_inline_declarations("isolation: banana;", None, &vars).expect("invalid isolation");
    assert_eq!(d2.id, "css-value");

    let d3 = lint_inline_declarations("grid-template-columns: repeat(2, 1ff);", None, &vars).expect("invalid grid track");
    assert_eq!(d3.id, "css-value");

    let d4 = lint_inline_declarations("border: banana;", None, &vars).expect("invalid border");
    assert_eq!(d4.id, "css-value");

    let d5 = lint_inline_declarations("unknown-prop: 1px;", None, &vars).expect("unknown property");
    assert_eq!(d5.id, "css-property");

    let mut sheet_vars = Vars::new();
    collect_vars(":root { --good: #ff0000; --bad: banana; }", &mut sheet_vars);
    assert!(lint_inline_declarations("color: var(--good);", None, &sheet_vars).is_none());
    let d6 = lint_inline_declarations("color: var(--bad);", None, &sheet_vars).expect("bad var substitution");
    assert_eq!(d6.id, "css-value");
}
