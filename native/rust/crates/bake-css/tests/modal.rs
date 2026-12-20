use bake_css::lint;

#[test]
fn html_overlay_selectors_fail_closed_even_inside_selector_lists() {
    for selector in ["[popover]", ":is(.a, [POPOVER=auto])", ":not(:popover-open)", "dialog:modal", ".panel::backdrop"] {
        let findings = lint(&format!("{selector} {{ color: red }}"));
        assert_eq!(findings.len(), 1, "{selector}: {findings:?}");
        assert_eq!(findings[0].id, "css-html-overlay");
    }
    assert!(lint(".popover, [data-popover], [aria-modal] { position-anchor: --trigger; top: anchor(bottom) }").is_empty());
}
