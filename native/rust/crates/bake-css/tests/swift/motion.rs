//! Port of `MotionTests.swift` (4 tests).

use crate::support::*;
use bake_css::*;

#[test]
fn transforms() {
    let st = style("div { font-size: 10px; transform: translate(10px, 50%) scale(1.5) rotate(90deg) }", n("div"));
    assert_eq!(
        st.transform,
        vec![TransformOp::Translate(px(10.0), pct(50.0)), TransformOp::Scale(1.5, 1.5), TransformOp::Rotate(90.0)]
    );
    assert_eq!(
        style("div { transform: translateY(2em) }", n("div").style(vec![("fontSize", s("8px"))])).transform,
        vec![TransformOp::Translate(px(0.0), px(16.0))]
    );
    assert_eq!(style("div { transform: skew(10deg) }", n("div")).transform, vec![]);
    assert!(!lint(".a { transform: skew(10deg) }").is_empty());
}

#[test]
fn transitions() {
    let st = style("div { transition: opacity 200ms ease-out, transform 0.3s 50ms }", n("div"));
    assert_eq!(
        st.motion.transitions,
        vec![
            TransitionSpec {
                property: "opacity".into(),
                duration: 200.0,
                delay: 0.0,
                timing: TimingFunction::Cubic(0.0, 0.0, 0.58, 1.0)
            },
            TransitionSpec { property: "transform".into(), duration: 300.0, delay: 50.0, timing: TimingFunction::EASE },
        ]
    );
    let l = style("div { transition-property: background-color, opacity; transition-duration: 1s }", n("div"));
    assert!(
        l.motion.transitions.iter().map(|t| t.property.as_str()).collect::<Vec<_>>() == ["background-color", "opacity"]
            && l.motion.transitions.iter().all(|t| t.duration == 1000.0)
    );
    assert!(lint(".a { transition: opacity 200ms, transform 1s ease-in-out }").is_empty());
    // Paint properties the core interpolates.
    assert!(lint(".a { transition: color 200ms, border-color 1s, outline-color 1s, box-shadow 1s, filter 1s }").is_empty());
    // Tailwind's lists: names Chromium does not animate either are accepted as no-ops.
    assert!(lint(".a { transition-property: color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, --tw-gradient-from, --tw-gradient-via, --tw-gradient-to }").is_empty());
    assert!(lint(".a { transition-property: display, content-visibility, overlay, pointer-events }").is_empty());
    // `height` relays out per frame (the core's layout motion); other layout properties stay
    // build errors.
    assert!(lint(".a { transition-property: height }").is_empty());
    assert!(!lint(".a { transition: width 200ms }").is_empty());
    assert!(!lint(".a { transition: margin 1s }").is_empty());
    // Later `0s` overrides (including `all 0s`) stay in `transitions` so cascade lookup sees them.
    let zero_all = style("div { transition: height 200ms linear, all 0s }", n("div"));
    assert_eq!(zero_all.motion.transitions.len(), 2);
    assert_eq!(zero_all.motion.transitions[0].property, "height");
    assert_eq!(zero_all.motion.transitions[0].duration, 200.0);
    assert_eq!(zero_all.motion.transitions[1].property, "all");
    assert_eq!(zero_all.motion.transitions[1].duration, 0.0);
}

#[test]
fn flat_3d_transforms() {
    // tw-animate's enter / exit: z parts change nothing visually on a flat box without perspective,
    // yet any non-`none` transform (including pure-Z `translateZ` / `scaleZ`) must remain non-empty
    // so downstream layout establishes a containing block for `position: fixed` descendants.
    let st = style("div { transform: translate3d(10px, 20px, 0) scale3d(0.95, 0.95, 0.95) rotate(0) }", n("div"));
    assert_eq!(
        st.transform,
        vec![TransformOp::Translate(px(10.0), px(20.0)), TransformOp::Scale(0.95, 0.95), TransformOp::Rotate(0.0)]
    );
    let tz = style("div { transform: translateZ(0) }", n("div"));
    assert_eq!(tz.transform, vec![TransformOp::Translate(px(0.0), px(0.0))]);
    assert_eq!(ComputedStyle::from_binary(&tz.to_binary()).unwrap().transform, tz.transform);

    let sz = style("div { transform: scaleZ(1) }", n("div"));
    assert_eq!(sz.transform, vec![TransformOp::Scale(1.0, 1.0)]);
    assert_eq!(ComputedStyle::from_binary(&sz.to_binary()).unwrap().transform, sz.transform);

    let both = style("div { transform: translateZ(5px) scaleZ(2) }", n("div"));
    assert_eq!(both.transform, vec![TransformOp::Translate(px(0.0), px(0.0)), TransformOp::Scale(1.0, 1.0)]);

    let t3d = style("div { transform: translate3d(0, 0, 0) }", n("div"));
    assert_eq!(t3d.transform, vec![TransformOp::Translate(px(0.0), px(0.0))]);

    let s3d = style("div { transform: scale3d(1, 1, 1) }", n("div"));
    assert_eq!(s3d.transform, vec![TransformOp::Scale(1.0, 1.0)]);

    assert_eq!(style("div { transform: none }", n("div")).transform, vec![]);
}

#[test]
fn easing_curves() {
    let ease = TimingFunction::EASE;
    assert_eq!(ease.at(0.0), 0.0);
    assert_eq!(ease.at(1.0), 1.0);
    // Chromium's gfx::CubicBezier(0.25, 0.1, 0.25, 1) at 0.5.
    assert!((ease.at(0.5) - 0.8024033877399112).abs() < 1e-6, "{}", ease.at(0.5));
    assert_eq!(TimingFunction::Steps { count: 4, start: false }.at(0.3), 0.25);
    assert_eq!(TimingFunction::Steps { count: 4, start: true }.at(0.3), 0.5);
    assert_eq!(TimingFunction::Linear.at(0.25), 0.25);
}

#[test]
fn keyframe_animations() {
    let css = "@keyframes pulse { from { opacity: 0.5; transform: scale(1) } to { opacity: 0; transform: scale(3) } }
@keyframes fade { 50% { opacity: 0.2 } }
.a { opacity: 0.9; animation: pulse 1.2s ease-out infinite, fade 2s 100ms alternate both }";
    let st = style(css, n("div").cls("a"));
    assert_eq!(st.motion.animations.len(), 2);
    let pulse = &st.motion.animations[0];
    assert!(
        pulse.name == "pulse"
            && pulse.duration == 1200.0
            && pulse.iterations == -1.0
            && pulse.timing == TimingFunction::Cubic(0.0, 0.0, 0.58, 1.0)
    );
    assert!(
        pulse.frames.iter().map(|f| f.offset).collect::<Vec<_>>() == [0.0, 1.0]
            && pulse.frames[1].transform == Some(vec![TransformOp::Scale(3.0, 3.0)])
    );
    let fade = &st.motion.animations[1];
    // Missing 0% / 100% take the element's own values.
    assert!(
        fade.frames.iter().map(|f| f.offset).collect::<Vec<_>>() == [0.0, 0.5, 1.0]
            && fade.frames[0].opacity == Some(0.9)
            && fade.frames[1].opacity == Some(0.2)
    );
    assert!(fade.delay == 100.0 && fade.direction == "alternate" && fade.fill == "both");
    assert!(lint(css).is_empty());
    assert!(!lint("@keyframes x { to { width: 10px } }").is_empty());
    assert!(lint("@keyframes x { to { height: var(--h) } }").is_empty());
    assert!(!lint("@keyframes x { to { min-height: 10px } }").is_empty());
    assert!(!lint("@keyframes x { to { filter: sepia(1) } }").is_empty());
    assert!(!lint("@keyframes x { to { filter: blur(2px) } }").is_empty());
    assert!(lint("@keyframes x { to { filter: blur(0) } }").is_empty());
    // Keyframed shadows are supported on every native target (including Android 9).
    let shadow = "@keyframes x { to { box-shadow: 0 0 4px red } }";
    for target in ["ios", "mac", "windows", "android"] {
        assert!(lint_with(shadow, Some(target), &Vars::default()).is_empty(), "{target}");
    }
}

#[test]
fn keyframe_paint_properties() {
    let css = "@keyframes k { from { color: red; border-color: blue; outline-color: lime; box-shadow: 0 0 4px red; filter: blur(var(--b, 2px)) } }
.a { color: black; --b: 3px; animation: k 1s }";
    // The build refuses the filter only. The engine reads it, and no host draws it.
    assert_eq!(lint(css).iter().map(|d| d.id).collect::<Vec<_>>(), ["css-filter-function"]);
    let st = style(css, n("div").cls("a"));
    let f = &st.motion.animations[0].frames[0];
    assert_eq!(f.color, Some(Rgba::rgb(1.0, 0.0, 0.0)));
    assert_eq!(f.border_color.map(|b| b[2]), Some(Some(Rgba::rgb(0.0, 0.0, 1.0))));
    assert!(f.outline_color.is_some() && f.box_shadow.as_ref().is_some_and(|v| v.len() == 1));
    assert!(f.filter.as_ref().is_some_and(|v| v.len() == 1));
    // The core samples the paint properties against the element's own values: the added 100%
    // frame carries the compositor ones only.
    let last = st.motion.animations[0].frames.last().unwrap();
    assert!(last.offset == 1.0 && last.color.is_none() && last.opacity.is_some());
}

#[test]
fn survives_the_codec() {
    let st = style(
        "@keyframes k { to { opacity: 0; color: red; border-top-color: blue; box-shadow: inset 0 1px 2px 3px green; filter: brightness(2) drop-shadow(1px 2px 3px red) } } div { transform: rotate(45deg); transition: opacity 1s; animation: k 1s infinite }",
        n("div"),
    );
    let back = ComputedStyle::from_binary(&st.to_binary()).unwrap();
    assert!(back.transform == st.transform && back.motion.transitions == st.motion.transitions && back.motion.animations == st.motion.animations);
}

/// `translate`, `rotate` and `scale` compose before `transform` (CSS Transforms 2:
/// translate · rotate · scale · transform, about the same origin).
#[test]
fn individual_transform_properties() {
    use TransformOp::*;
    let st = style("div { font-size: 10px; transform: translateX(5px); rotate: 45deg; scale: 150% 2; translate: 1em 50% }", n("div"));
    assert_eq!(
        st.transform,
        vec![Translate(Length::Px(10.0), Length::Percent(50.0)), Rotate(45.0), Scale(1.5, 2.0), Translate(Length::Px(5.0), Length::Px(0.0))]
    );
    assert_eq!(st.own_transform(), &[Translate(Length::Px(5.0), Length::Px(0.0))]);
    // One property alone fills the other slots with identities.
    assert_eq!(style("div { rotate: z 90deg }", n("div")).transform, vec![Translate(Length::Px(0.0), Length::Px(0.0)), Rotate(90.0), Scale(1.0, 1.0)]);
    assert_eq!(style("div { scale: 2 }", n("div")).motion.individual_transforms.scale, Some((2.0, 2.0)));
    assert_eq!(style("div { rotate: 0 0 1 30deg }", n("div")).motion.individual_transforms.rotate, Some(30.0));
    // `none` everywhere: just `transform`.
    assert_eq!(style("div { rotate: none; transform: scale(2) }", n("div")).transform, vec![Scale(2.0, 2.0)]);
    // Tailwind v4's forms.
    let tw = style(
        "div { --tw-translate-x: calc(1/2 * 100%); --tw-translate-y: 4px; translate: var(--tw-translate-x) var(--tw-translate-y); --tw-scale-x: 95%; --tw-scale-y: 95%; scale: var(--tw-scale-x) var(--tw-scale-y); rotate: 180deg }",
        n("div"),
    );
    assert_eq!(tw.motion.individual_transforms.scale, Some((0.95, 0.95)));
    assert_eq!(tw.motion.individual_transforms.rotate, Some(180.0));
    assert!(tw.motion.individual_transforms.translate.is_some());
    assert!(lint(".a { rotate: 45deg; scale: 1.1; translate: 2px 3px; transition: rotate 200ms, scale 1s, translate 1s }").is_empty());
    // A 3D rotation axis is not drawn natively: a value error.
    assert!(!lint(".a { rotate: x 45deg }").is_empty());
    assert!(!lint(".a { rotate: 1 1 0 45deg }").is_empty());
    assert!(lint("@keyframes k { to { rotate: 90deg; scale: 2 } }").is_empty());
}

#[test]
fn individual_transforms_in_keyframes() {
    use TransformOp::*;
    let z = Length::Px(0.0);
    // The element's `rotate` sits under the animated `transform`.
    let st = style("@keyframes spin { to { transform: rotate(360deg) } } div { rotate: 45deg; animation: spin 1s }", n("div"));
    let f = &st.motion.animations[0].frames;
    assert_eq!(f[0].transform, Some(vec![Translate(z, z), Rotate(45.0), Scale(1.0, 1.0)]));
    assert_eq!(f[1].transform, Some(vec![Translate(z, z), Rotate(45.0), Scale(1.0, 1.0), Rotate(360.0)]));
    // A frame without a channel takes it interpolated between the frames that set it.
    let st = style("@keyframes k { 0% { rotate: 0deg } 50% { scale: 2 } 100% { rotate: 90deg } } div { animation: k 1s; transform: translateX(3px) }", n("div"));
    let f = &st.motion.animations[0].frames;
    assert_eq!(f[1].transform, Some(vec![Translate(z, z), Rotate(45.0), Scale(2.0, 2.0), Translate(Length::Px(3.0), z)]));
    assert_eq!(f[2].transform, Some(vec![Translate(z, z), Rotate(90.0), Scale(1.0, 1.0), Translate(Length::Px(3.0), z)]));
    let back = ComputedStyle::from_binary(&style("div { rotate: 10deg; scale: 2 }", n("div")).to_binary()).unwrap();
    assert_eq!(back.motion.individual_transforms, style("div { rotate: 10deg; scale: 2 }", n("div")).motion.individual_transforms);
    assert_eq!(back.transform.len(), 3);
}

#[test]
fn keyframe_height_takes_custom_properties() {
    let css = "@keyframes up { from { height: var(--h) } to { height: 0 } } @keyframes down { from { height: 0 } to { height: var(--h) } } .u { animation: up 1s } .d { animation: down 1s }";
    let u = style(css, n("div").cls("u").style(vec![("--h", s("100px"))]));
    let d = style(css, n("div").cls("d").style(vec![("--h", s("100px"))]));
    assert_eq!(u.motion.animations[0].frames.iter().map(|f| f.height).collect::<Vec<_>>(), vec![Some(Length::Px(100.0)), Some(Length::Px(0.0))]);
    assert_eq!(d.motion.animations[0].frames.iter().map(|f| f.height).collect::<Vec<_>>(), vec![Some(Length::Px(0.0)), Some(Length::Px(100.0))]);
}
