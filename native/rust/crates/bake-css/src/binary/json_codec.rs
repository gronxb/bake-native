//! Swift `Codable` JSON shapes for motion and linear-gradient fields in `StyleBinary`.

use crate::effects::{CssFilterOp, CssShadow};
use crate::gradients::{GradientDirection, GradientStop, LinearGradient};
use crate::json::Json;
use crate::motion::{AnimationSpec, KeyframeValues, TimingFunction, TransformOp, TransitionSpec};
use crate::types::{Length, Rgba};

fn num(v: f64) -> Json {
    Json::Num(v)
}

/// A Swift enum case with associated values: `{"case":{"_0":…,"label":…}}`.
fn case(name: &str, fields: Vec<(&str, Json)>) -> Json {
    Json::obj(vec![(name, Json::obj(fields))])
}

fn length_json(l: &Length) -> Json {
    match *l {
        Length::Px(v) => case("px", vec![("_0", num(v))]),
        Length::Percent(v) => case("percent", vec![("_0", num(v))]),
        Length::Auto => case("auto", vec![]),
        Length::None => case("none", vec![]),
        Length::Calc { px, percent } => case("calc", vec![("px", num(px)), ("percent", num(percent))]),
        Length::Math(id) => case("math", vec![("_0", Json::Str(id.format_css()))]),
    }
}

fn rgba_json(c: &Rgba) -> Json {
    Json::obj(vec![("r", num(c.r)), ("g", num(c.g)), ("b", num(c.b)), ("a", num(c.a))])
}

fn timing_json(t: &TimingFunction) -> Json {
    match *t {
        TimingFunction::Linear => case("linear", vec![]),
        TimingFunction::Cubic(a, b, c, d) => {
            case("cubic", vec![("_0", num(a)), ("_1", num(b)), ("_2", num(c)), ("_3", num(d))])
        }
        TimingFunction::Steps { count, start } => case("steps", vec![("_0", Json::Int(count)), ("start", Json::Bool(start))]),
    }
}

pub(super) fn transform_json(t: &TransformOp) -> Json {
    match t {
        TransformOp::Translate(x, y) => case("translate", vec![("_0", length_json(x)), ("_1", length_json(y))]),
        TransformOp::Scale(x, y) => case("scale", vec![("_0", num(*x)), ("_1", num(*y))]),
        TransformOp::Rotate(d) => case("rotate", vec![("_0", num(*d))]),
    }
}

pub(super) fn transition_json(t: &TransitionSpec) -> Json {
    Json::obj(vec![
        ("property", Json::Str(t.property.clone())),
        ("duration", num(t.duration)),
        ("delay", num(t.delay)),
        ("timing", timing_json(&t.timing)),
    ])
}

fn keyframe_json(k: &KeyframeValues) -> Json {
    let mut f = vec![("offset", num(k.offset))];
    if let Some(o) = k.opacity {
        f.push(("opacity", num(o)));
    }
    if let Some(t) = &k.transform {
        f.push(("transform", Json::Arr(t.iter().map(transform_json).collect())));
    }
    if let Some(c) = &k.background_color {
        f.push(("backgroundColor", rgba_json(c)));
    }
    if let Some(c) = &k.color {
        f.push(("color", rgba_json(c)));
    }
    if let Some(sides) = &k.border_color {
        f.push(("borderColor", Json::Arr(sides.iter().map(|c| c.as_ref().map_or(Json::Null, rgba_json)).collect())));
    }
    if let Some(c) = &k.outline_color {
        f.push(("outlineColor", rgba_json(c)));
    }
    if let Some(v) = &k.box_shadow {
        f.push(("boxShadow", Json::Arr(v.iter().map(shadow_json).collect())));
    }
    if let Some(v) = &k.filter {
        f.push(("filter", Json::Arr(v.iter().map(filter_json).collect())));
    }
    if let Some(h) = &k.height {
        f.push(("height", length_json(h)));
    }
    if let Some(t) = &k.timing {
        f.push(("timing", timing_json(t)));
    }
    Json::obj(f)
}

fn shadow_json(s: &CssShadow) -> Json {
    Json::obj(vec![
        ("x", num(s.x)),
        ("y", num(s.y)),
        ("blur", num(s.blur)),
        ("spread", num(s.spread)),
        ("color", rgba_json(&s.color)),
        ("inset", Json::Bool(s.inset)),
    ])
}

fn shadow_from(j: &Json) -> Option<CssShadow> {
    Some(CssShadow {
        x: f(j, "x")?,
        y: f(j, "y")?,
        blur: f(j, "blur")?,
        spread: f(j, "spread")?,
        color: rgba_from(j.get("color")?)?,
        inset: matches!(j.get("inset")?, Json::Bool(true)),
    })
}

fn filter_json(o: &CssFilterOp) -> Json {
    match *o {
        CssFilterOp::Blur(v) => case("blur", vec![("_0", num(v))]),
        CssFilterOp::Brightness(v) => case("brightness", vec![("_0", num(v))]),
        CssFilterOp::Contrast(v) => case("contrast", vec![("_0", num(v))]),
        CssFilterOp::Grayscale(v) => case("grayscale", vec![("_0", num(v))]),
        CssFilterOp::Opacity(v) => case("opacity", vec![("_0", num(v))]),
        CssFilterOp::Saturate(v) => case("saturate", vec![("_0", num(v))]),
        CssFilterOp::DropShadow(s) => case("dropShadow", vec![("_0", shadow_json(&s))]),
        CssFilterOp::Unsupported => case("unsupported", vec![]),
    }
}

fn filter_from(j: &Json) -> Option<CssFilterOp> {
    let (c, b) = j.single_case()?;
    Some(match c {
        "blur" => CssFilterOp::Blur(f(b, "_0")?),
        "brightness" => CssFilterOp::Brightness(f(b, "_0")?),
        "contrast" => CssFilterOp::Contrast(f(b, "_0")?),
        "grayscale" => CssFilterOp::Grayscale(f(b, "_0")?),
        "opacity" => CssFilterOp::Opacity(f(b, "_0")?),
        "saturate" => CssFilterOp::Saturate(f(b, "_0")?),
        "dropShadow" => CssFilterOp::DropShadow(shadow_from(b.get("_0")?)?),
        "unsupported" => CssFilterOp::Unsupported,
        _ => return None,
    })
}

pub(super) fn animation_json(a: &AnimationSpec) -> Json {
    Json::obj(vec![
        ("name", Json::Str(a.name.clone())),
        ("duration", num(a.duration)),
        ("delay", num(a.delay)),
        ("timing", timing_json(&a.timing)),
        ("iterations", num(a.iterations)),
        ("direction", Json::Str(a.direction.clone())),
        ("fill", Json::Str(a.fill.clone())),
        ("frames", Json::Arr(a.frames.iter().map(keyframe_json).collect())),
    ])
}

pub(super) fn gradient_json(g: &LinearGradient) -> Json {
    let direction = match g.direction {
        GradientDirection::Angle(a) => case("angle", vec![("_0", num(a))]),
        GradientDirection::Corner { x, y } => case("corner", vec![("x", Json::Int(x)), ("y", Json::Int(y))]),
    };
    let stops = g
        .stops
        .iter()
        .map(|s| {
            let mut f = vec![("color", rgba_json(&s.color))];
            if let Some(p) = &s.position {
                f.push(("position", length_json(p)));
            }
            Json::obj(f)
        })
        .collect();
    Json::obj(vec![("direction", direction), ("stops", Json::Arr(stops))])
}

fn f(j: &Json, k: &str) -> Option<f64> {
    j.get(k)?.as_f64()
}

fn length_from(j: &Json) -> Option<Length> {
    let (c, b) = j.single_case()?;
    Some(match c {
        "px" => Length::Px(f(b, "_0")?),
        "percent" => Length::Percent(f(b, "_0")?),
        "auto" => Length::Auto,
        "none" => Length::None,
        "calc" => Length::Calc { px: f(b, "px")?, percent: f(b, "percent")? },
        "math" => {
            let raw = b.get("_0")?.as_str()?;
            let expr = crate::lengths::parse_math_len(raw)?;
            let c = crate::lengths::LenCtx { em: 0.0, rem: 0.0, vw: 0.0, vh: 0.0 };
            c.length_expr(&expr)
        }
        _ => return None,
    })
}

fn rgba_from(j: &Json) -> Option<Rgba> {
    Some(Rgba { r: f(j, "r")?, g: f(j, "g")?, b: f(j, "b")?, a: f(j, "a")? })
}

fn timing_from(j: &Json) -> Option<TimingFunction> {
    let (c, b) = j.single_case()?;
    Some(match c {
        "linear" => TimingFunction::Linear,
        "cubic" => TimingFunction::Cubic(f(b, "_0")?, f(b, "_1")?, f(b, "_2")?, f(b, "_3")?),
        "steps" => TimingFunction::Steps {
            count: b.get("_0")?.as_i64()?,
            start: matches!(b.get("start")?, Json::Bool(true)),
        },
        _ => return None,
    })
}

pub(super) fn transform_from(j: &Json) -> Option<TransformOp> {
    let (c, b) = j.single_case()?;
    Some(match c {
        "translate" => TransformOp::Translate(length_from(b.get("_0")?)?, length_from(b.get("_1")?)?),
        "scale" => TransformOp::Scale(f(b, "_0")?, f(b, "_1")?),
        "rotate" => TransformOp::Rotate(f(b, "_0")?),
        _ => return None,
    })
}

pub(super) fn transition_from(j: &Json) -> Option<TransitionSpec> {
    Some(TransitionSpec {
        property: j.get("property")?.as_str()?.to_owned(),
        duration: f(j, "duration")?,
        delay: f(j, "delay")?,
        timing: timing_from(j.get("timing")?)?,
    })
}

fn keyframe_from(j: &Json) -> Option<KeyframeValues> {
    let opt = |k: &str| j.get(k).filter(|v| **v != Json::Null);
    Some(KeyframeValues {
        offset: f(j, "offset")?,
        opacity: match opt("opacity") {
            Some(v) => Some(v.as_f64()?),
            None => None,
        },
        transform: match opt("transform") {
            Some(v) => Some(v.as_array()?.iter().map(transform_from).collect::<Option<Vec<_>>>()?),
            None => None,
        },
        background_color: match opt("backgroundColor") {
            Some(v) => Some(rgba_from(v)?),
            None => None,
        },
        color: match opt("color") {
            Some(v) => Some(rgba_from(v)?),
            None => None,
        },
        border_color: match opt("borderColor") {
            Some(v) => {
                let a = v.as_array()?;
                if a.len() != 4 {
                    return None;
                }
                let side = |x: &Json| if *x == Json::Null { Some(None) } else { rgba_from(x).map(Some) };
                Some([side(&a[0])?, side(&a[1])?, side(&a[2])?, side(&a[3])?])
            }
            None => None,
        },
        outline_color: match opt("outlineColor") {
            Some(v) => Some(rgba_from(v)?),
            None => None,
        },
        box_shadow: match opt("boxShadow") {
            Some(v) => Some(v.as_array()?.iter().map(shadow_from).collect::<Option<Vec<_>>>()?),
            None => None,
        },
        height: match opt("height") {
            Some(v) => Some(length_from(v)?),
            None => None,
        },
        filter: match opt("filter") {
            Some(v) => Some(v.as_array()?.iter().map(filter_from).collect::<Option<Vec<_>>>()?),
            None => None,
        },
        timing: match opt("timing") {
            Some(v) => Some(timing_from(v)?),
            None => None,
        },
    })
}

pub(super) fn animation_from(j: &Json) -> Option<AnimationSpec> {
    Some(AnimationSpec {
        name: j.get("name")?.as_str()?.to_owned(),
        duration: f(j, "duration")?,
        delay: f(j, "delay")?,
        timing: timing_from(j.get("timing")?)?,
        iterations: f(j, "iterations")?,
        direction: j.get("direction")?.as_str()?.to_owned(),
        fill: j.get("fill")?.as_str()?.to_owned(),
        frames: j.get("frames")?.as_array()?.iter().map(keyframe_from).collect::<Option<Vec<_>>>()?,
    })
}

pub(super) fn gradient_from(j: &Json) -> Option<LinearGradient> {
    let (c, b) = j.get("direction")?.single_case()?;
    let direction = match c {
        "angle" => GradientDirection::Angle(f(b, "_0")?),
        "corner" => GradientDirection::Corner { x: b.get("x")?.as_i64()?, y: b.get("y")?.as_i64()? },
        _ => return None,
    };
    let stops = j
        .get("stops")?
        .as_array()?
        .iter()
        .map(|s| {
            Some(GradientStop {
                color: rgba_from(s.get("color")?)?,
                position: match s.get("position").filter(|v| **v != Json::Null) {
                    Some(p) => Some(length_from(p)?),
                    None => None,
                },
            })
        })
        .collect::<Option<Vec<_>>>()?;
    Some(LinearGradient { direction, stops })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json;

    #[test]
    fn animation_and_keyframes_json_round_trip() {
        let anim = AnimationSpec {
            name: "fade".into(),
            duration: 0.3,
            delay: 0.1,
            timing: TimingFunction::Steps { count: 4, start: true },
            iterations: -1.0,
            direction: "alternate".into(),
            fill: "forwards".into(),
            frames: vec![KeyframeValues {
                offset: 0.5,
                opacity: Some(0.5),
                transform: Some(vec![
                    TransformOp::Translate(Length::Calc { px: 4.0, percent: 50.0 }, Length::Auto),
                    TransformOp::Rotate(45.0),
                    TransformOp::Scale(1.5, 2.0),
                ]),
                background_color: Some(Rgba::rgb(1.0, 0.0, 0.0)),
                color: Some(Rgba::BLACK),
                border_color: Some([Some(Rgba::WHITE), None, Some(Rgba::BLACK), None]),
                outline_color: Some(Rgba::rgb(0.0, 0.5, 1.0)),
                box_shadow: Some(vec![CssShadow {
                    x: 1.0,
                    y: 2.0,
                    blur: 3.0,
                    spread: 4.0,
                    color: Rgba::BLACK,
                    inset: true,
                }]),
                filter: Some(vec![CssFilterOp::Blur(2.0), CssFilterOp::Unsupported]),
                height: Some(Length::Percent(100.0)),
                timing: Some(TimingFunction::Cubic(0.1, 0.2, 0.3, 0.4)),
            }],
        };
        let encoded = animation_json(&anim).encode_sorted().ok().unwrap();
        let parsed = json::parse(&encoded).unwrap();
        assert_eq!(animation_from(&parsed), Some(anim));
    }

    #[test]
    fn gradient_and_transition_json_round_trip_and_invalid_rejected() {
        let grad = LinearGradient {
            direction: GradientDirection::Corner { x: 1, y: -1 },
            stops: vec![
                GradientStop { color: Rgba::BLACK, position: None },
                GradientStop { color: Rgba::WHITE, position: Some(Length::Percent(100.0)) },
            ],
        };
        let g_parsed = json::parse(&gradient_json(&grad).encode_sorted().ok().unwrap()).unwrap();
        assert_eq!(gradient_from(&g_parsed), Some(grad));

        let tr = TransitionSpec {
            property: "opacity".into(),
            duration: 0.2,
            delay: 0.0,
            timing: TimingFunction::Linear,
        };
        let t_parsed = json::parse(&transition_json(&tr).encode_sorted().ok().unwrap()).unwrap();
        assert_eq!(transition_from(&t_parsed), Some(tr));

        // Reject malformed borderColor length != 4 and unknown transform case.
        let bad_kf = json::parse(r#"{"offset":0,"borderColor":[null,null]}"#).unwrap();
        assert_eq!(keyframe_from(&bad_kf), None);
        let bad_tr = json::parse(r#"{"skew":{"_0":10}}"#).unwrap();
        assert_eq!(transform_from(&bad_tr), None);

        // Length::Math round-trip through TransformOp JSON.
        let math_id = crate::math_expr::MathId::intern(crate::math_expr::MathExpr::Min(vec![
            crate::math_expr::MathExpr::linear(120.0, 0.0),
            crate::math_expr::MathExpr::linear(0.0, 50.0),
        ]));
        let tr_math = TransformOp::Translate(Length::Math(math_id), Length::Px(8.0));
        let tr_json = json::parse(&transform_json(&tr_math).encode_sorted().ok().unwrap()).unwrap();
        assert_eq!(transform_from(&tr_json), Some(tr_math));
    }
}
