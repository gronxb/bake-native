//! `font-size: calc()` with a fixed part is no share of `medium`, so a monospace child keeps the whole size.
//! The sizes are `getComputedStyle(element).fontSize` in Chromium 159.0.8154.6, at scale 1 and 3.

#[path = "support/mod.rs"]
mod support;

use support::*;

#[test]
fn a_fixed_part_ends_the_relation_to_medium() {
    let css = "section { font-size: calc(1em + 5px) } code { font-family: monospace }";
    let tree = n("section").key("outer").kids(vec![n("code").key("mono")]);
    let r = Rendered::new(&[css], env_test(), tree);
    assert_eq!((r.key("outer").font_size, r.key("mono").font_size), (21.0, 21.0));
}
