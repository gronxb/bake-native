//! `StyleResolver::with_inline_transform`: the previous style with a new inline transform is
//! the style a full cascade computes, and the cases where only a cascade knows are refused.

mod support;

use bake_css::*;
use support::*;

const CSS: &str = ".cell { position: absolute; left: 0; top: 0; font-size: 20px }";

fn inline(transform: &str) -> Vec<(&'static str, InlineValue)> {
    vec![
        ("width", InlineValue::Str("7px".into())),
        ("height", InlineValue::Str("7px".into())),
        ("background", InlineValue::Str("#ef3939".into())),
        ("transform", InlineValue::Str(transform.into())),
    ]
}

/// The diff of two styles' Debug lines (empty: equal).
fn diff(a: &ComputedStyle, b: &ComputedStyle) -> String {
    let (a, b) = (format!("{a:#?}"), format!("{b:#?}"));
    a.lines().zip(b.lines()).filter(|(x, y)| x != y).map(|(x, y)| format!("{x}  !=  {y}\n")).collect()
}

fn check(css: &str, from: &str, to: &str) -> Option<ComputedStyle> {
    let r = Rendered::new(&[css], env_test(), n("div").cls("cell").style(inline(from)));
    let old = r.app().clone();
    let full = Rendered::new(&[css], env_test(), n("div").cls("cell").style(inline(to)));
    let patched = r.resolver.with_inline_transform(&old, to);
    // In place (`inline_transform_ops`, then `patch_inline_transform_ops`): the same style, and
    // refused for the same values.
    let mut in_place = old.clone();
    match r.resolver.inline_transform_ops(&old, to) {
        Some((ops, declared)) => {
            assert!(r.resolver.patch_inline_transform_ops(&mut in_place, ops, declared));
            assert_eq!(Some(&in_place), patched.as_ref(), "{from} -> {to} in place");
        }
        None => assert!(patched.is_none(), "{from} -> {to}: patched but not in place"),
    }
    let patched = patched?;
    assert_eq!(patched, *full.app(), "{from} -> {to}:\n{}", diff(&patched, full.app()));
    Some(patched)
}

#[test]
fn patched_style_is_the_cascade() {
    for (from, to) in [
        ("translate(0px, 0px)", "translate(12.5px, -3px) rotate(45deg) scale(0.6)"),
        ("translate(1px, 2px) rotate(10deg)", "translate(2em, 1rem) rotate(0.25turn)"),
        ("rotate(10deg)", "translateX(10vw) translateY(5vh) rotate(-30deg)"),
        ("scale(2)", "none"),
        ("none", "translateZ(0)"),
        ("translateZ(0)", "none"),
        ("none", "scaleZ(1)"),
        ("none", "translate3d(0, 0, 0)"),
        ("none", "translate(-4px, 4px) scale(1.5, 0.5)"),
        // Parsed once: the trimmed value is what the cascade declares; case and spacing as written.
        ("none", "  TRANSLATE(1px,2px)   Rotate(3DEG)  "),
        ("rotate(1deg)", " NONE "),
        ("rotate(1deg)", "translate(0.30000000000000004px, 1e-7px) scale(-0)"),
        // Not written the plain way (nesting, a tab): split as any other value.
        ("rotate(1deg)", "translate(calc(1px + 2em), 3px) rotate(1deg)"),
        ("rotate(1deg)", "translate(1px,\t2px)\nscale(2)"),
        // `var(` in no case is a custom property reference: only the lowercase letters match.
        ("rotate(1deg)", "translate(1px, 2px) ROTATE(2deg)"),
    ] {
        assert!(check(CSS, from, to).is_some(), "{to} took the cascade");
    }
}

#[test]
fn refused_when_only_a_cascade_knows() {
    // A rule declares transform (it may win, or set the value the inline one replaces).
    assert!(check(&format!("{CSS} .cell {{ transform: none !important }}"), "rotate(1deg)", "rotate(2deg)").is_none());
    for to in ["inherit", "initial", "unset", "revert", "", "   ", "rotate(1deg)!IMPORTANT", "var(--t)", "VAR(--t)", "translate(Env(x), 1px)", "rotate(ATTR(a deg))", "rotate(1deg) !important", "env(x)", "rotate(", "bogus(3px)"] {
        assert!(check(CSS, "rotate(1deg)", to).is_none(), "{to} was patched");
    }
}
