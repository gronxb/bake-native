//! The React adapter's stylesheet for native targets (`packages/react/src/primitives.css`): the CSS
//! defaults of `View` and `Text`. Its selectors are `:where()`, with no specificity, the
//! place a browser's defaults have: a class or id rule of the app that sets the same property wins,
//! as do the element's own `style` and `!important`; a property nothing else sets keeps its default.

#[path = "support/mod.rs"]
mod support;

use bake_css::*;
use support::*;

const DEFAULTS: &str = include_str!("../../../../../packages/react/src/primitives.css");

fn keyword<T>(from: fn(&str) -> Option<T>, word: &str) -> T {
    from(word).unwrap()
}

#[test]
fn a_view_has_the_standard_box_defaults() {
    // The app's own stylesheet comes after the adapter's, as in the bundle.
    let app = ".plain { color: red }";
    let view = style_in(&[DEFAULTS, app].concat(), n("div").kids(vec![n("bake-container").cls("plain").key("v")]), "v");
    assert_eq!(view.display, CssDisplay::Flex);
    assert_eq!(view.flex_direction, CssFlexDirection::Column);
    assert_eq!(view.flex_shrink, 1.0);
    assert_eq!(view.align_content, CssAlign::Normal);
    assert_eq!(view.position, CssPosition::Static);
    assert_eq!(view.box_sizing, CssBoxSizing::BorderBox);
    assert_eq!(view.min_width, Length::Auto);
    assert_eq!(view.min_height, Length::Auto);
    assert_eq!(view.border_width, edges(0.0, 0.0, 0.0, 0.0));
    assert_eq!(view.border_style.top, "none");
    assert_eq!(view.color, rgb(255.0, 0.0, 0.0));
}

#[test]
fn native_ua_leaves_html_only_elements_at_initial_values() {
    let tree = n("bake-container").kids(vec![n("h1").key("title"), n("li").key("item"), n("table").key("table")]);
    let r = Rendered::new(&["bake-container { display: block }"], env_test(), tree);
    assert_eq!(r.key("title").font_size, r.app().font_size);
    assert_eq!(r.key("title").font_weight, r.app().font_weight);
    for key in ["title", "item", "table"] {
        assert_eq!(r.key(key).display, CssDisplay::Inline);
        assert_eq!(r.key(key).margin, Edges::all(px(0.0)));
    }
}

#[test]
fn compat_defaults_are_author_styles() {
    let ua = style("", n("bake-container"));
    assert_eq!(ua.display, CssDisplay::Flex);
    assert_eq!(ua.flex_direction, CssFlexDirection::Column);
    assert_eq!(ua.box_sizing, CssBoxSizing::BorderBox);
    assert_eq!(ua.flex_shrink, 1.0);
    assert_eq!(ua.position, CssPosition::Static);
    let css = ".compat { flex-shrink: 0; position: relative; min-width: 0; min-height: 0; align-content: flex-start }";
    let compat = style(css, n("bake-container").cls("compat"));
    assert_eq!(compat.flex_shrink, 0.0);
    assert_eq!(compat.position, CssPosition::Relative);
    assert_eq!(compat.min_width, px(0.0));
    assert_eq!(compat.min_height, px(0.0));
    assert_eq!(compat.align_content, CssAlign::FlexStart);
}

#[test]
fn class_and_id_rules_win_over_view_defaults_and_unset_properties_keep_them() {
    let app = "
        .pin { position: absolute; left: 10px; top: 10px; width: 20px; height: 20px; border: 2px solid red }
        .row { display: none; flex-direction: row; min-width: 40px; box-sizing: content-box }
        #hero { flex-direction: row-reverse }
        .loud { flex-direction: row !important }
    ";
    let tree = n("div").kids(vec![
        n("bake-container").cls("pin").key("pin"),
        n("bake-container").cls("row").key("class"),
        n("bake-container").id("hero").key("id"),
        n("bake-container").cls("loud").style(vec![("flexDirection", s("column"))]).key("important"),
        n("bake-container").cls("row").style(vec![("flexDirection", s("column")), ("minWidth", num(12.0)), ("borderWidth", num(1.0))]).key("inline"),
        // A property the app does not set keeps the default.
        n("bake-container").cls("gap").key("free"),
    ]);
    let r = Rendered::new(&[DEFAULTS, &[app, ".gap { gap: 6px; flex-wrap: wrap }"].concat()], env_test(), tree);
    // The issue's repro: the class's position and border, as on a div with the same class.
    let pin = r.key("pin");
    assert_eq!(pin.position, CssPosition::Absolute);
    assert_eq!(pin.border_width, edges(2.0, 2.0, 2.0, 2.0));
    assert_eq!(pin.border_style.top, "solid");
    assert_eq!(pin.box_sizing, CssBoxSizing::BorderBox, "box-sizing the class does not set stays the View's");
    let class = r.key("class");
    assert_eq!(class.display, CssDisplay::None);
    assert_eq!(class.flex_direction, CssFlexDirection::Row);
    assert_eq!(class.min_width, px(40.0));
    assert_eq!(class.box_sizing, CssBoxSizing::ContentBox);
    assert_eq!(class.position, CssPosition::Static, "position the class does not set stays the View's");
    assert_eq!(r.key("id").flex_direction, CssFlexDirection::RowReverse);
    assert_eq!(r.key("id").display, CssDisplay::Flex);
    assert_eq!(r.key("important").flex_direction, CssFlexDirection::Row);
    assert_eq!(r.key("inline").flex_direction, CssFlexDirection::Column);
    assert_eq!(r.key("inline").min_width, px(12.0));
    // A width alone leaves the initial border style in effect.
    assert_eq!(r.key("inline").border_style.top, "none");
    assert_eq!(r.key("inline").border_width, edges(0.0, 0.0, 0.0, 0.0));
    assert_eq!(r.key("free").flex_wrap, keyword(CssFlexWrap::from_keyword, "wrap"));
    assert_eq!(r.key("free").flex_direction, CssFlexDirection::Column);
    assert_eq!(r.key("free").position, CssPosition::Static);
}

#[test]
fn a_text_has_its_defaults_and_a_text_inside_a_text_has_none() {
    let app = ".title { display: flex; font-size: 30px; white-space: nowrap; position: static } .quiet { font-size: 30px !important }";
    let tree = n("bake-container").kids(vec![
        n("bake-text").cls("title").key("block").kids(vec![
            n("bake-text").key("nested"),
            // Through a View too: the React adapter's Text context reaches every Text below a Text.
            n("bake-container").kids(vec![n("bake-text").cls("title").key("deep")]),
        ]),
        n("bake-text").cls("title quiet").key("important"),
        n("bake-text").style(vec![("fontSize", s("1.25rem")), ("whiteSpace", s("normal"))]).key("inline"),
    ]);
    let r = Rendered::new(&[DEFAULTS, app], env_test(), tree);
    // The class wins where it sets a property; the rest are the Text's defaults.
    let block = r.key("block");
    assert_eq!(block.display, CssDisplay::Flex);
    assert_eq!(block.font_size, 30.0);
    assert_eq!(block.white_space, CssWhiteSpace::Nowrap);
    assert_eq!(block.position, CssPosition::Static);
    assert_eq!(block.box_sizing, CssBoxSizing::BorderBox);
    assert_eq!(block.flex_shrink, 1.0);
    assert_eq!(block.min_width, Length::Auto);
    assert_eq!(block.font_family.as_slice(), ["system-ui".to_owned()]);
    // An inline run: it inherits the block's text and takes the app's rules as any element does.
    let nested = r.key("nested");
    assert_eq!(nested.font_size, 30.0);
    assert_eq!(nested.white_space, CssWhiteSpace::Nowrap);
    assert_eq!(nested.position, CssPosition::Static);
    assert_eq!(nested.box_sizing, CssBoxSizing::ContentBox);
    let deep = r.key("deep");
    assert_eq!(deep.font_size, 30.0);
    assert_eq!(deep.white_space, CssWhiteSpace::Nowrap);
    assert_eq!(deep.position, CssPosition::Static);
    assert_eq!(r.key("important").font_size, 30.0);
    assert_eq!(r.key("inline").font_size, 20.0);
    assert_eq!(r.key("inline").white_space, CssWhiteSpace::Normal);
}
