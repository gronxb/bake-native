//! The header and tab bar of `@bake-native/<renderer>/ui` on macOS and Windows: `ui.css` after React's
//! `primitives.css`, whose `bake-text` rule sets a font on every Text. The bars keep the web's sizes, and
//! a class of the app wins over them wherever its stylesheet stands.

#[path = "support/mod.rs"]
mod support;

use bake_css::*;
use support::*;

const DEFAULTS: &str = include_str!("../../../../../packages/react/src/primitives.css");
const UI: &str = include_str!("../../../../../packages/core/src/ui/ui.css");

fn bars() -> N {
    let text = |class: &str, key: &str| n("bake-text").cls(class).key(key);
    n("bake-container").kids(vec![
        n("bake-container").cls("bake-ui-header").key("header").kids(vec![
            n("bake-container").cls("bake-ui-header-item").key("item").kids(vec![
                n("bake-text").key("item-text"),
                text("bake-ui-header-badge", "header-badge"),
            ]),
            text("bake-ui-header-title", "title"),
            text("bake-ui-header-title bake-ui-header-title-large", "large"),
            text("bake-ui-header-subtitle", "subtitle"),
            text("bake-ui-header-title app-title", "app-title"),
        ]),
        n("bake-container").cls("bake-ui-tabbar").key("tabbar").kids(vec![
            n("bake-container").cls("bake-ui-tab").key("tab").kids(vec![
                text("bake-ui-tab-label", "tab-label"),
                text("bake-ui-badge", "tab-badge"),
            ]),
        ]),
    ])
}

#[test]
fn the_text_of_a_bar_has_the_size_the_web_gives_it() {
    let r = Rendered::new(&[DEFAULTS, UI], env_test(), bars());
    for (key, size) in [
        ("title", 17.0),
        ("large", 28.0),
        ("subtitle", 12.0),
        ("header-badge", 11.0),
        ("tab-label", 11.0),
        ("tab-badge", 11.0),
    ] {
        assert_eq!(r.key(key).font_size, size, "{key}");
    }
    // No class of its own: it takes the bar's text, as a span in a browser does.
    assert_eq!(r.key("item-text").font_size, r.key("header").font_size);
    assert_eq!(r.key("item-text").font_family, r.key("header").font_family);
    assert_eq!(r.key("title").font_family, r.key("header").font_family);
    assert_eq!(r.key("title").white_space, CssWhiteSpace::Nowrap);
    assert_eq!(r.key("subtitle").white_space, CssWhiteSpace::Normal);
}

#[test]
fn a_bar_is_a_row_and_a_class_of_the_app_wins_over_it() {
    let app = ".app-title { font-size: 20px; white-space: normal }";
    for sheets in [[DEFAULTS, UI, app], [DEFAULTS, app, UI]] {
        let r = Rendered::new(&sheets, env_test(), bars());
        assert_eq!(r.key("header").flex_direction, CssFlexDirection::Row);
        assert_eq!(r.key("tabbar").flex_direction, CssFlexDirection::Row);
        assert_eq!(r.key("item").height, px(32.0));
        assert_eq!(r.key("app-title").font_size, 20.0);
        assert_eq!(r.key("app-title").white_space, CssWhiteSpace::Normal);
    }
}
