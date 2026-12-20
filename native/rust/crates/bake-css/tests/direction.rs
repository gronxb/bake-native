//! `direction`, the `dir` attribute, `:dir()` and inline-logical properties (css-logical-1,
//! css-writing-modes-4 `direction`, HTML directionality), with Chromium's computed values.

#[path = "support/mod.rs"]
mod support;

use std::sync::Arc;

use bake_css::*;
use support::*;

#[test]
fn direction_inherits_and_dir_attribute_sets_it() {
    let tree = n("div").attr("dir", "rtl").key("a").kids(vec![
        n("p").key("b").kids(vec![n("span").attr("dir", "ltr").key("c").kids(vec![n("b").key("d")])]),
    ]);
    let r = Rendered::new(&[""], env_test(), tree);
    assert_eq!(r.key("a").direction, CssDirection::Rtl);
    assert_eq!(r.key("b").direction, CssDirection::Rtl);
    assert_eq!(r.key("c").direction, CssDirection::Ltr);
    assert_eq!(r.key("d").direction, CssDirection::Ltr);
    // `[dir]` isolates; other elements keep `normal`.
    assert_eq!(r.key("a").unicode_bidi, CssUnicodeBidi::Isolate);
    assert_eq!(r.key("b").unicode_bidi, CssUnicodeBidi::Normal);
    // The CSS property beats the attribute's UA rule; `dir="RTL"` is case-insensitive.
    assert_eq!(style(".x { direction: ltr }", n("div").cls("x").attr("dir", "rtl")).direction, CssDirection::Ltr);
    assert_eq!(style("", n("div").attr("dir", "RTL")).direction, CssDirection::Rtl);
    assert_eq!(style("", n("div").attr("dir", "bogus")).direction, CssDirection::Ltr);
}

#[test]
fn dir_pseudo_class_follows_the_attribute_chain() {
    let css = ":dir(rtl) { color: red } :dir(ltr) { color: blue } .s:dir(rtl) { direction: rtl }";
    let tree = n("div").attr("dir", "rtl").key("a").kids(vec![
        n("div").key("b").kids(vec![n("div").attr("dir", "ltr").key("c")]),
        n("div").cls("s").key("s"),
    ]);
    let r = Rendered::new(&[css], env_test(), tree);
    assert_eq!(r.key("a").color, rgb(255.0, 0.0, 0.0));
    assert_eq!(r.key("b").color, rgb(255.0, 0.0, 0.0));
    assert_eq!(r.key("c").color, rgb(0.0, 0.0, 255.0));
    assert_eq!(r.key("s").direction, CssDirection::Rtl);
    // `direction` alone does not change directionality (HTML, not CSS).
    let r = Rendered::new(&[css], env_test(), n("div").cls("x").style(vec![("direction", s("rtl"))]));
    assert_eq!(r.app().color, rgb(0.0, 0.0, 255.0));
    assert_eq!(r.app().direction, CssDirection::Rtl);
}

#[test]
fn html_dir_from_the_page() {
    let sheet = StyleSheet::new(":dir(rtl) { color: red } .m { margin-inline-start: 7px }");
    let resolver = StyleResolver::with_user_agent(crate::support::html_user_agent(), &[&sheet], env_test());
    resolver.set_page(Some(Arc::new(Page {
        html: PageElement { attributes: vec![("dir".into(), "rtl".into())], ..Default::default() },
        ..Default::default()
    })));
    let (html, body, root) = resolver.page_styles();
    assert_eq!(html.direction, CssDirection::Rtl);
    assert_eq!(body.direction, CssDirection::Rtl);
    assert_eq!(root.direction, CssDirection::Rtl);
    let tree = Tree::new(n("div").cls("m"));
    let st = resolver.resolve::<_, &str>(&tree.node(0), None, Some(&root));
    assert_eq!(st.direction, CssDirection::Rtl);
    assert_eq!(st.color, rgb(255.0, 0.0, 0.0));
    assert_eq!(st.margin.right, px(7.0));
    assert_eq!(st.margin.left, px(0.0));
}

#[test]
fn inline_logical_properties_map_by_the_elements_own_direction() {
    let css = ".l { margin-inline-start: 1px; margin-inline-end: 2px; padding-inline: 3px 4px; inset-inline-start: 5px;
        border-inline-start: 6px solid red; border-start-end-radius: 8px }";
    let ltr = style(css, n("div").cls("l"));
    assert_eq!((ltr.margin.left, ltr.margin.right), (px(1.0), px(2.0)));
    assert_eq!((ltr.padding.left, ltr.padding.right), (px(3.0), px(4.0)));
    assert_eq!(ltr.left, px(5.0));
    assert_eq!(ltr.border_width.left, 6.0);
    assert_eq!(ltr.border_radius.top_right, px(8.0));

    let rtl = style(css, n("div").cls("l").attr("dir", "rtl"));
    assert_eq!((rtl.margin.left, rtl.margin.right), (px(2.0), px(1.0)));
    assert_eq!((rtl.padding.left, rtl.padding.right), (px(4.0), px(3.0)));
    assert_eq!(rtl.right, px(5.0));
    assert_eq!(rtl.border_width.right, 6.0);
    assert_eq!(rtl.border_width.left, 0.0);
    assert_eq!(rtl.border_radius.top_left, px(8.0));
    assert_eq!(rtl.border_radius.top_right, px(0.0));

    // The element's own direction, not its parent's.
    let tree = n("div").attr("dir", "rtl").kids(vec![n("div").cls("l").style(vec![("direction", s("ltr"))]).key("k")]);
    let st = style_in(css, tree, "k");
    assert_eq!(st.margin.left, px(1.0));
}

#[test]
fn logical_and_physical_declarations_cascade_in_order() {
    // Later declaration of the same physical side wins, whichever name it used.
    let rtl = |css: &str| style(css, n("div").cls("a").attr("dir", "rtl"));
    assert_eq!(rtl(".a { margin-right: 1px; margin-inline-start: 2px }").margin.right, px(2.0));
    assert_eq!(rtl(".a { margin-inline-start: 2px; margin-right: 1px }").margin.right, px(1.0));
    // A physical left after inline-start does not override it in rtl (another side).
    let st = rtl(".a { margin-inline-start: 2px; margin-left: 1px }");
    assert_eq!((st.margin.left, st.margin.right), (px(1.0), px(2.0)));
    // Inline style and var() take the same path.
    let st = style(
        ".a { --s: 9px }",
        n("div").cls("a").attr("dir", "rtl").style(vec![("paddingInlineStart", s("var(--s)"))]),
    );
    assert_eq!((st.padding.left, st.padding.right), (px(0.0), px(9.0)));
    let st = style(".a { --p: 1px 2px; padding-inline: var(--p) }", n("div").cls("a").attr("dir", "rtl"));
    assert_eq!((st.padding.left, st.padding.right), (px(2.0), px(1.0)));
}

#[test]
fn user_agent_lists_indent_at_the_inline_start() {
    let st = style("", n("ul").attr("dir", "rtl"));
    assert_eq!((st.padding.left, st.padding.right), (px(0.0), px(40.0)));
    let st = style("", n("ul"));
    assert_eq!((st.padding.left, st.padding.right), (px(40.0), px(0.0)));
}

#[test]
fn match_parent_uses_the_parents_direction() {
    let tree = n("div").attr("dir", "rtl").kids(vec![n("li").key("li")]);
    assert_eq!(style_in("", tree, "li").text_align, CssTextAlign::Right);
}

#[test]
fn direction_round_trips_through_the_binary_form() {
    let st = style("", n("div").attr("dir", "rtl"));
    let bytes = st.to_binary();
    let back = ComputedStyle::decode_binary(&mut StyleBinaryReader::new(&bytes)).unwrap();
    assert_eq!(back.direction, CssDirection::Rtl);
    assert_eq!(back.unicode_bidi, CssUnicodeBidi::Isolate);
}

/// The two-value logical border shorthands (css-logical-1 §6.3): `border-block-width / -style /
/// -color` set top then bottom, `border-inline-*` set inline-start then inline-end. Tailwind v4's
/// `border-y` / `border-x` write them (shadcn InputOTP's slots: `border-y`).
#[test]
fn two_value_logical_border_shorthands() {
    let css = ".b { border-block-width: 1px 3px; border-block-style: solid; border-block-color: red blue }
        .i { border-inline-width: 2px 4px; border-inline-style: dashed solid; border-inline-color: red }";
    let b = style(css, n("div").cls("b"));
    assert_eq!((b.border_width.top, b.border_width.bottom, b.border_width.left), (1.0, 3.0, 0.0));
    assert_eq!((b.border_style.top.as_str(), b.border_style.bottom.as_str()), ("solid", "solid"));
    assert_eq!(b.border_style.left, "none");
    assert_eq!((b.border_color.top, b.border_color.bottom), (rgb(255.0, 0.0, 0.0), rgb(0.0, 0.0, 255.0)));

    let i = style(css, n("div").cls("i"));
    assert_eq!((i.border_width.left, i.border_width.right, i.border_width.top), (2.0, 4.0, 0.0));
    assert_eq!((i.border_style.left.as_str(), i.border_style.right.as_str()), ("dashed", "solid"));
    let i = style(css, n("div").cls("i").attr("dir", "rtl"));
    assert_eq!((i.border_width.left, i.border_width.right), (4.0, 2.0));
    assert_eq!((i.border_style.left.as_str(), i.border_style.right.as_str()), ("solid", "dashed"));

    // Tailwind v4 `border-y`: the style through a variable.
    let tw = style(
        ".y { --tw-border-style: solid; border-block-style: var(--tw-border-style); border-block-width: 1px }",
        n("div").cls("y"),
    );
    assert_eq!((tw.border_width.top, tw.border_width.bottom), (1.0, 1.0));
    assert_eq!(tw.border_style.bottom, "solid");
}
