//! Motion resolution: `transform`, individual transforms, transitions, and `@keyframes`.

use std::collections::HashMap;

use crate::colors;
use crate::computed::ComputedStyle;
use crate::lengths::{self, LenCtx};
use crate::motion::{self, AnimationSpec, KeyframeValues, KeyframesRule, TimingFunction, TransitionSpec};
use crate::properties::Prop;
use crate::text::{self, parse_double, smax, smin};
use crate::types::{Length, Rgba};

use super::StyleResolver;

impl StyleResolver {
    /// The winning rule's declarations, before synthetic compositor endpoints
    /// or transform composition add values for other properties.
    pub fn keyframe_properties<'a>(&'a self, name: &str) -> impl Iterator<Item = &'a str> {
        self.keyframes.get(name).into_iter()
            .flat_map(|rule| &rule.blocks)
            .flat_map(|(_, declarations)| declarations)
            .map(|(property, _)| property.as_str())
    }

    /// Turns the declared motion longhands into `transform`, `transitions` and `animations`
    /// (lists repeat cyclically, as CSS does; keyframes resolve against this element).
    pub(super) fn resolve_motion(&self, s: &mut ComputedStyle, c: &LenCtx, custom: &HashMap<String, String>) {
        let raw: Vec<(usize, String)> = std::mem::take(&mut s.motion_raw);
        let get = |p: Prop| raw.iter().find(|(k, _)| *k == p.idx()).map(|(_, v)| v.as_str());
        let len = |t: &str| lengths::parse_math_len(t).map(|e| c.length_expr(&e));
        if let Some(t) = get(Prop::Transform) {
            s.set_own_transform(motion::transform(t, &len).unwrap_or_default());
        }
        if [Prop::Translate, Prop::Rotate, Prop::Scale].iter().any(|&p| get(p).is_some()) {
            let mut ind = s.motion.individual_transforms;
            if let Some(t) = get(Prop::Translate) {
                ind.translate = motion::translate_property(t, &len).flatten();
            }
            if let Some(t) = get(Prop::Rotate) {
                ind.rotate = motion::rotate_property(t).flatten();
            }
            if let Some(t) = get(Prop::Scale) {
                ind.scale = motion::scale_property(t).flatten();
            }
            s.set_individual_transforms(ind);
        }
        let items = |p: Prop, fallback: &str| -> Vec<String> {
            get(p).map(motion::list).unwrap_or_else(|| vec![fallback.to_owned()])
        };
        if raw.iter().any(|(k, _)| *k >= Prop::TransitionProperty.idx() && *k <= Prop::TransitionDelay.idx()) {
            let props = items(Prop::TransitionProperty, "all");
            let durs = items(Prop::TransitionDuration, "0s");
            let tims = items(Prop::TransitionTimingFunction, "ease");
            let dels = items(Prop::TransitionDelay, "0s");
            let mut resolved_transitions: Vec<TransitionSpec> = Vec::with_capacity(props.len());
            for i in 0..props.len() {
                let p = text::lower(&props[i]);
                if p == "none" {
                    continue;
                }
                let Some(d) = motion::at(&durs, i).and_then(|x| motion::time(x)) else {
                    continue;
                };
                let del = motion::at(&dels, i).and_then(|x| motion::time(x)).unwrap_or(0.0);
                // Preserve a 0s override when an earlier entry (e.g. `all 200ms`, or a later `all 0s`)
                // would otherwise match.
                let overrides_earlier = (p == "all" && !resolved_transitions.is_empty())
                    || resolved_transitions.iter().any(|prev| prev.matches(&p))
                    || (p == "border-color" && resolved_transitions.iter().any(|prev| prev.property.starts_with("border-")));
                if !(d > 0.0 || del > 0.0) && !overrides_earlier {
                    continue;
                }
                resolved_transitions.push(TransitionSpec {
                    property: p,
                    duration: d,
                    delay: del,
                    timing: motion::at(&tims, i)
                        .and_then(|x| TimingFunction::parse(x))
                        .unwrap_or(TimingFunction::EASE),
                });
            }
            s.motion.write().transitions = resolved_transitions;
        }
        if let Some(names) = get(Prop::AnimationName).map(motion::list) {
            let durs = items(Prop::AnimationDuration, "0s");
            let tims = items(Prop::AnimationTimingFunction, "ease");
            let dels = items(Prop::AnimationDelay, "0s");
            let counts = items(Prop::AnimationIterationCount, "1");
            let dirs = items(Prop::AnimationDirection, "normal");
            let fills = items(Prop::AnimationFillMode, "none");
            let snapshot = s.clone();
            s.motion.write().animations = (0..names.len())
                .filter_map(|i| {
                    let name = &names[i];
                    if name == "none" {
                        return None;
                    }
                    let rule = self.keyframes.get(name)?;
                    let d = motion::at(&durs, i).and_then(|x| motion::time(x))?;
                    if !(d > 0.0) {
                        return None;
                    }
                    let count = motion::at(&counts, i)
                        .map(|x| if x == "infinite" { -1.0 } else { parse_double(x).unwrap_or(1.0) })
                        .unwrap_or(1.0);
                    Some(AnimationSpec {
                        name: name.clone(),
                        duration: d,
                        delay: motion::at(&dels, i).and_then(|x| motion::time(x)).unwrap_or(0.0),
                        timing: motion::at(&tims, i).and_then(|x| TimingFunction::parse(x)).unwrap_or(TimingFunction::EASE),
                        iterations: count,
                        direction: text::lower(motion::at(&dirs, i).map(|x| x.as_str()).unwrap_or("normal")),
                        fill: text::lower(motion::at(&fills, i).map(|x| x.as_str()).unwrap_or("none")),
                        frames: frames(rule, &snapshot, c, custom, self),
                    })
                })
                .collect();
        }
    }
}

/// Keyframe blocks -> values per offset (missing 0% / 100% take the element's own values).
fn frames(
    rule: &KeyframesRule,
    s: &ComputedStyle,
    c: &LenCtx,
    custom: &HashMap<String, String>,
    resolver: &StyleResolver,
) -> Vec<KeyframeValues> {
    let mut out: Vec<KeyframeValues> = Vec::new();
    // The transform channels each frame sets (`transform`, `translate`, `rotate`, `scale`),
    // parallel to `out` until the sort.
    let mut channels: Vec<FrameTransforms> = Vec::new();
    for (offsets, declarations) in &rule.blocks {
        let mut v = KeyframeValues::default();
        let mut ch = FrameTransforms::default();
        for (name, value0) in declarations {
            let Some(value) = resolver.substitute_value(value0, custom) else { continue };
            match text::lower(name).as_str() {
                "opacity" => v.opacity = motion::number(&value).map(|x| smin(1.0, smax(0.0, x))),
                "transform" | "-webkit-transform" => {
                    ch.own = motion::transform(&value, &|t| lengths::parse_math_len(t).map(|e| c.length_expr(&e)))
                }
                "height" => {
                    v.height = if text::lower(text::trim(&value)) == "auto" {
                        Some(Length::Auto)
                    } else {
                        lengths::parse_math_len(&value).map(|e| c.length_expr(&e))
                    }
                }
                "translate" => ch.translate = motion::translate_property(&value, &|t| lengths::parse_math_len(t).map(|e| c.length_expr(&e))),
                "rotate" => ch.rotate = motion::rotate_property(&value),
                "scale" => ch.scale = motion::scale_property(&value),
                "background-color" | "background" => {
                    v.background_color = colors::parse(&value).map(|cs| cs.resolve(s.color, s.color_scheme))
                }
                "color" => v.color = colors::parse(&value).map(|cs| cs.resolve(s.color, s.color_scheme)),
                "border-color" => {
                    let sides: Vec<String> = text::components(&value);
                    let cols: Vec<Option<Rgba>> =
                        sides.iter().map(|t| colors::parse(t).map(|cs| cs.resolve(s.color, s.color_scheme))).collect();
                    if (1..=4).contains(&cols.len()) && cols.iter().all(Option::is_some) {
                        let c = |i: usize| cols[i];
                        v.border_color = Some(match cols.len() {
                            1 => [c(0), c(0), c(0), c(0)],
                            2 => [c(0), c(1), c(0), c(1)],
                            3 => [c(0), c(1), c(2), c(1)],
                            _ => [c(0), c(1), c(2), c(3)],
                        });
                    }
                }
                side @ ("border-top-color" | "border-right-color" | "border-bottom-color" | "border-left-color") => {
                    let i = ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color"]
                        .iter()
                        .position(|n| *n == side)
                        .unwrap_or(0);
                    let mut sides = v.border_color.unwrap_or([None; 4]);
                    sides[i] = colors::parse(&value).map(|cs| cs.resolve(s.color, s.color_scheme));
                    v.border_color = Some(sides);
                }
                "outline-color" => v.outline_color = colors::parse(&value).map(|cs| cs.resolve(s.color, s.color_scheme)),
                p @ ("box-shadow" | "filter") => {
                    let current = s.color;
                    let scheme = s.color_scheme;
                    let len = |t: &str| {
                        lengths::parse_math_len(t).filter(|e| !e.has_pct()).map(|e| c.length_expr(&e).resolve(Some(0.0)).unwrap_or(0.0))
                    };
                    let col = |t: &str| colors::parse(t).map(|cs| cs.resolve(current, scheme));
                    if p == "filter" {
                        v.filter = crate::effects::filters(&value, &len, &col, current);
                    } else {
                        v.box_shadow = crate::effects::shadows(&value, true, &len, &col, current);
                    }
                }
                "animation-timing-function" => v.timing = TimingFunction::parse(&value),
                _ => {}
            }
        }
        for &o in offsets {
            let mut f = v.clone();
            f.offset = o;
            out.push(f);
            channels.push(ch.clone());
        }
    }
    // Swift `sort` (introsort) vs a stable sort only differ for equal offsets.
    let mut order: Vec<usize> = (0..out.len()).collect();
    order.sort_by(|&a, &b| out[a].offset.partial_cmp(&out[b].offset).unwrap_or(std::cmp::Ordering::Equal));
    let mut sorted: Vec<KeyframeValues> = order.iter().map(|&i| out[i].clone()).collect();
    let channels: Vec<FrameTransforms> = order.iter().map(|&i| channels[i].clone()).collect();
    compose_frame_transforms(&mut sorted, &channels, s);
    let mut out = sorted;
    // The core samples its paint properties against the element's own values where a frame
    // does not set them; the compositor ones get the element's values at 0% / 100% here. No
    // background is transparent when a frame animates it (the missing end would otherwise leave
    // one frame, a constant color instead of the fade Chromium shows).
    let animates_background = out.iter().any(|f| f.background_color.is_some());
    let own = KeyframeValues {
        offset: 0.0,
        opacity: Some(s.opacity),
        transform: Some(if channels_individual(&channels, s) {
            motion::compose(&s.motion.individual_transforms, s.own_transform(), true)
        } else {
            s.transform.clone()
        }),
        background_color: s.background_color.or(animates_background.then_some(Rgba::TRANSPARENT)),
        ..Default::default()
    };
    if out.first().map(|f| f.offset) != Some(0.0) {
        let mut f = own.clone();
        f.offset = 0.0;
        out.insert(0, f);
    }
    if out.last().map(|f| f.offset) != Some(1.0) {
        let mut f = own;
        f.offset = 1.0;
        out.push(f);
    }
    out
}

/// The transform channels one keyframe sets.
#[derive(Clone, Default)]
struct FrameTransforms {
    own: Option<Vec<motion::TransformOp>>,
    /// Outer `Some`: the frame sets the property (inner `None`: `none`).
    translate: Option<Option<(Length, Length)>>,
    rotate: Option<Option<f64>>,
    scale: Option<Option<(f64, f64)>>,
}

impl FrameTransforms {
    fn any(&self) -> bool {
        self.own.is_some() || self.translate.is_some() || self.rotate.is_some() || self.scale.is_some()
    }
}

/// Some frame sets `translate` / `rotate` / `scale`, or the element has one.
fn channels_individual(channels: &[FrameTransforms], s: &ComputedStyle) -> bool {
    !s.motion.individual_transforms.is_none()
        || channels.iter().any(|c| c.translate.is_some() || c.rotate.is_some() || c.scale.is_some())
}

/// Each frame's composed `transform` list ([`motion::compose`]). Without individual transform
/// properties (in the frames or on the element) a frame's list is its `transform`, as before.
/// Otherwise every frame that sets any transform channel gets all four, so the host's one
/// `transform` animation runs each as Chromium runs each property: a channel the frame does not
/// set is that property's value at the frame's offset, interpolated linearly between the
/// neighbouring frames that set it (the element's own value at 0% / 100% when none does);
/// `transform` itself takes the last frame's value before it (the element's at the start).
fn compose_frame_transforms(out: &mut [KeyframeValues], channels: &[FrameTransforms], s: &ComputedStyle) {
    if !channels_individual(channels, s) {
        for (f, c) in out.iter_mut().zip(channels) {
            f.transform = c.own.clone();
        }
        return;
    }
    let own_ind = s.motion.individual_transforms;
    // One channel's value at offset `o`: from the frames that set it, linear between them.
    fn at<T: Copy>(o: f64, pts: &[(f64, T)], mix: &dyn Fn(T, T, f64) -> T) -> T {
        let next = pts.iter().position(|p| p.0 >= o).unwrap_or(pts.len() - 1);
        if next == 0 || pts[next].0 <= o {
            return pts[next].1;
        }
        let (a, b) = (pts[next - 1], pts[next]);
        let u = if b.0 > a.0 { (o - a.0) / (b.0 - a.0) } else { 1.0 };
        mix(a.1, b.1, u)
    }
    fn points<T: Copy>(out: &[KeyframeValues], channels: &[FrameTransforms], get: &dyn Fn(&FrameTransforms) -> Option<T>, own: T) -> Vec<(f64, T)> {
        let mut pts: Vec<(f64, T)> = out.iter().zip(channels).filter_map(|(f, c)| get(c).map(|v| (f.offset, v))).collect();
        if pts.first().map(|p| p.0) != Some(0.0) {
            pts.insert(0, (0.0, own));
        }
        if pts.last().map(|p| p.0) != Some(1.0) {
            pts.push((1.0, own));
        }
        pts
    }
    let lerp = |a: f64, b: f64, u: f64| a + (b - a) * u;
    let to_math_expr = |l: Length| match l {
        Length::Px(v) => crate::math_expr::MathExpr::linear(v, 0.0),
        Length::Percent(p) => crate::math_expr::MathExpr::linear(0.0, p),
        Length::Calc { px, percent } => crate::math_expr::MathExpr::linear(px, percent),
        Length::Math(id) => id.expr(),
        Length::Auto | Length::None => crate::math_expr::MathExpr::linear(0.0, 0.0),
    };
    let len_parts = |l: Length| match l {
        Length::Px(v) => (v, 0.0),
        Length::Percent(p) => (0.0, p),
        Length::Calc { px, percent } => (px, percent),
        _ => (0.0, 0.0),
    };
    let mix_len = move |a: Length, b: Length, u: f64| {
        if matches!(a, Length::Math(_)) || matches!(b, Length::Math(_)) {
            let expr = crate::math_expr::MathExpr::Add(
                Box::new(crate::math_expr::MathExpr::Scale(1.0 - u, Box::new(to_math_expr(a)))),
                Box::new(crate::math_expr::MathExpr::Scale(u, Box::new(to_math_expr(b)))),
            )
            .simplify();
            return match expr {
                crate::math_expr::MathExpr::Linear { px, percent } => {
                    if percent == 0.0 {
                        Length::Px(px)
                    } else if px == 0.0 {
                        Length::Percent(percent)
                    } else {
                        Length::Calc { px, percent }
                    }
                }
                other => Length::Math(crate::math_expr::MathId::intern(other)),
            };
        }
        let ((ap, aq), (bp, bq)) = (len_parts(a), len_parts(b));
        let (px, pc) = (lerp(ap, bp, u), lerp(aq, bq, u));
        if pc == 0.0 { Length::Px(px) } else if px == 0.0 { Length::Percent(pc) } else { Length::Calc { px, percent: pc } }
    };
    let z = Length::Px(0.0);
    let tr = points(out, channels, &|c| c.translate.map(|t| t.unwrap_or((z, z))), own_ind.translate.unwrap_or((z, z)));
    let ro = points(out, channels, &|c| c.rotate.map(|r| r.unwrap_or(0.0)), own_ind.rotate.unwrap_or(0.0));
    let sc = points(out, channels, &|c| c.scale.map(|v| v.unwrap_or((1.0, 1.0))), own_ind.scale.unwrap_or((1.0, 1.0)));
    let mut own = s.own_transform().to_vec();
    for (f, c) in out.iter_mut().zip(channels) {
        if let Some(o) = &c.own {
            own = o.clone();
        }
        if !c.any() {
            f.transform = None;
            continue;
        }
        let ind = motion::IndividualTransforms {
            translate: Some(at(f.offset, &tr, &|a: (Length, Length), b: (Length, Length), u| (mix_len(a.0, b.0, u), mix_len(a.1, b.1, u)))),
            rotate: Some(at(f.offset, &ro, &|a: f64, b: f64, u| lerp(a, b, u))),
            scale: Some(at(f.offset, &sc, &|a: (f64, f64), b: (f64, f64), u| (lerp(a.0, b.0, u), lerp(a.1, b.1, u)))),
        };
        f.transform = Some(motion::compose(&ind, &own, true));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::motion::TransformOp;

    #[test]
    fn compose_frame_transforms_interpolates_missing_individual_channels() {
        let base = ComputedStyle::default();
        let mut out = vec![
            KeyframeValues { offset: 0.0, ..Default::default() },
            KeyframeValues { offset: 0.5, ..Default::default() },
            KeyframeValues { offset: 1.0, ..Default::default() },
        ];
        let channels = vec![
            FrameTransforms { translate: Some(Some((Length::Px(0.0), Length::Px(0.0)))), ..Default::default() },
            FrameTransforms { rotate: Some(Some(90.0)), ..Default::default() },
            FrameTransforms { translate: Some(Some((Length::Percent(100.0), Length::Px(20.0)))), ..Default::default() },
        ];
        compose_frame_transforms(&mut out, &channels, &base);
        // At offset 0.5, translate is midway between (0px, 0px) and (100%, 20px), rotate is 90deg.
        assert_eq!(
            out[1].transform,
            Some(vec![
                TransformOp::Translate(Length::Percent(50.0), Length::Px(10.0)),
                TransformOp::Rotate(90.0),
                TransformOp::Scale(1.0, 1.0),
            ])
        );
    }

    #[test]
    fn compose_frame_transforms_keeps_plain_transform_when_no_individual_channels() {
        let base = ComputedStyle::default();
        let mut out = vec![KeyframeValues { offset: 0.0, ..Default::default() }];
        let channels = vec![FrameTransforms { own: Some(vec![TransformOp::Rotate(45.0)]), ..Default::default() }];
        compose_frame_transforms(&mut out, &channels, &base);
        assert_eq!(out[0].transform, Some(vec![TransformOp::Rotate(45.0)]));
    }

    #[test]
    fn compose_frame_transforms_interpolates_math_translate() {
        let base = ComputedStyle::default();
        let math_x = crate::math_expr::MathId::intern(crate::math_expr::MathExpr::Min(vec![
            crate::math_expr::MathExpr::linear(100.0, 0.0),
            crate::math_expr::MathExpr::linear(0.0, 50.0),
        ]));
        let mut out = vec![
            KeyframeValues { offset: 0.0, ..Default::default() },
            KeyframeValues { offset: 0.5, ..Default::default() },
            KeyframeValues { offset: 1.0, ..Default::default() },
        ];
        let channels = vec![
            FrameTransforms { translate: Some(Some((Length::Px(0.0), Length::Px(0.0)))), ..Default::default() },
            FrameTransforms { rotate: Some(Some(0.0)), ..Default::default() },
            FrameTransforms { translate: Some(Some((Length::Math(math_x), Length::Px(20.0)))), ..Default::default() },
        ];
        compose_frame_transforms(&mut out, &channels, &base);
        let Some(ops) = &out[1].transform else { panic!("missing interpolated transform") };
        let TransformOp::Translate(tx, ty) = ops[0] else { panic!("expected Translate") };
        assert_eq!(ty, Length::Px(10.0));
        // At basis 400: 0.5 * min(100, 200) = 50; at basis 100: 0.5 * min(100, 50) = 25.
        assert_eq!(tx.resolve(Some(400.0)), Some(50.0));
        assert_eq!(tx.resolve(Some(100.0)), Some(25.0));
    }
}
