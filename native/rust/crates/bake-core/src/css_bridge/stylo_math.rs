//! Pure length, size, inset, margin, and CSS math expression conversion from Stylo
//! computed values into `bake_css::Length` / `MathExpr`.

use std::collections::HashMap;

use bake_css::{Length, MathExpr, MathId};
use style::values::computed::length_percentage::{CalcLengthPercentage, Unpacked};
use style::values::computed::{
    Inset, Length as StyloLength, LengthPercentage, Margin, MaxSize, Size,
};
use style::values::generics::Optional as StyloOptional;
use style::values::generics::length::{GenericMargin, GenericMaxSize, GenericSize};
use style::values::generics::position::GenericInset;
use style_traits::ToCss;

pub(crate) fn lp_to_length(lp: &LengthPercentage) -> Length {
    match lp.unpack() {
        Unpacked::Length(l) => Length::Px(l.px() as f64),
        Unpacked::Percentage(p) => Length::Percent((p.0 as f64) * 100.0),
        Unpacked::Calc(c) => calc_to_length(c),
    }
}

fn calc_to_length(c: &CalcLengthPercentage) -> Length {
    let r0 = c.resolve(StyloLength::new(0.0)).px() as f64;
    let r50 = c.resolve(StyloLength::new(50.0)).px() as f64;
    let r100 = c.resolve(StyloLength::new(100.0)).px() as f64;
    let r1000 = c.resolve(StyloLength::new(1000.0)).px() as f64;
    let slope = r100 - r0;
    let pred50 = r0 + 0.5 * slope;
    let pred1000 = r0 + 10.0 * slope;
    if (r50 - pred50).abs() < 1e-3 && (r1000 - pred1000).abs() < 1e-2 {
        if slope.abs() < 1e-9 {
            return Length::Px(r0);
        }
        return Length::Calc { px: r0, percent: slope };
    }
    let css = c.to_css_string();
    if let Some(expr) = parse_math_expr(&css) {
        return Length::Math(MathId::intern(expr));
    }
    Length::Calc { px: r0, percent: slope }
}

/// Parses Stylo's serialized CSS math expression (`min(...)`, `max(...)`, `clamp(...)`, `calc(...)`)
/// whose units have already been absolutized to `px` and `%` into `bake_css::MathExpr`.
pub(crate) fn parse_math_expr(raw: &str) -> Option<MathExpr> {
    let s = raw.trim();
    if let Some(inner) = strip_fn(s, "min") {
        let args: Option<Vec<MathExpr>> =
            split_top_comma(inner).into_iter().map(parse_math_expr).collect();
        return Some(MathExpr::Min(args?));
    }
    if let Some(inner) = strip_fn(s, "max") {
        let args: Option<Vec<MathExpr>> =
            split_top_comma(inner).into_iter().map(parse_math_expr).collect();
        return Some(MathExpr::Max(args?));
    }
    if let Some(inner) = strip_fn(s, "clamp") {
        let parts = split_top_comma(inner);
        if parts.len() == 3 {
            let min = parse_math_expr(parts[0])?;
            let mid = parse_math_expr(parts[1])?;
            let max = parse_math_expr(parts[2])?;
            return Some(MathExpr::Max(vec![min, MathExpr::Min(vec![mid, max])]));
        }
    }
    if let Some(inner) = strip_fn(s, "calc") {
        return parse_sum_expr(inner);
    }
    if s.starts_with('(') && s.ends_with(')') && matching_outer_parens(s) {
        return parse_sum_expr(&s[1..s.len() - 1]);
    }
    parse_sum_expr(s)
}

fn parse_sum_expr(raw: &str) -> Option<MathExpr> {
    let terms = split_top_sum(raw.trim());
    let mut iter = terms.into_iter();
    let (sign0, piece0) = iter.next()?;
    let base0 = parse_atom_expr(piece0)?;
    let mut acc = if sign0 < 0.0 { negate_math(base0) } else { base0 };
    for (sign, piece) in iter {
        let atom = parse_atom_expr(piece)?;
        let rhs = if sign < 0.0 { negate_math(atom) } else { atom };
        acc = MathExpr::Add(Box::new(acc), Box::new(rhs));
    }
    Some(acc)
}

fn negate_math(expr: MathExpr) -> MathExpr {
    match expr {
        MathExpr::Linear { px, percent } => MathExpr::Linear { px: -px, percent: -percent },
        other => MathExpr::Scale(-1.0, Box::new(other)),
    }
}

fn parse_atom_expr(raw: &str) -> Option<MathExpr> {
    let s = raw.trim();
    if s.starts_with("min(")
        || s.starts_with("max(")
        || s.starts_with("clamp(")
        || s.starts_with("calc(")
        || (s.starts_with('(') && s.ends_with(')') && matching_outer_parens(s))
    {
        return parse_math_expr(s);
    }
    if let Some(v) = s.strip_suffix("px") {
        return Some(MathExpr::linear(v.trim().parse::<f64>().ok()?, 0.0));
    }
    if let Some(v) = s.strip_suffix('%') {
        return Some(MathExpr::linear(0.0, v.trim().parse::<f64>().ok()?));
    }
    if let Ok(v) = s.parse::<f64>() {
        return Some(MathExpr::linear(v, 0.0));
    }
    None
}

fn strip_fn<'a>(s: &'a str, name: &str) -> Option<&'a str> {
    let rest = s.strip_prefix(name)?;
    if rest.starts_with('(') && rest.ends_with(')') && matching_outer_parens(rest) {
        Some(&rest[1..rest.len() - 1])
    } else {
        None
    }
}

fn matching_outer_parens(s: &str) -> bool {
    let mut depth = 0i32;
    for (i, b) in s.bytes().enumerate() {
        match b {
            b'(' => depth += 1,
            b')' => {
                depth -= 1;
                if depth == 0 && i + 1 != s.len() {
                    return false;
                }
            }
            _ => {}
        }
    }
    depth == 0
}

fn split_top_comma(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut start = 0usize;
    for (i, b) in s.bytes().enumerate() {
        match b {
            b'(' => depth += 1,
            b')' => depth -= 1,
            b',' if depth == 0 => {
                out.push(s[start..i].trim());
                start = i + 1;
            }
            _ => {}
        }
    }
    out.push(s[start..].trim());
    out
}

fn split_top_sum(s: &str) -> Vec<(f64, &str)> {
    let mut out = Vec::new();
    let bytes = s.as_bytes();
    let mut depth = 0i32;
    let mut start = 0usize;
    let mut sign = 1.0;
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'(' => depth += 1,
            b')' => depth -= 1,
            b'+' | b'-'
                if depth == 0
                    && i > start
                    && bytes[i - 1].is_ascii_whitespace()
                    && bytes.get(i + 1).is_some_and(u8::is_ascii_whitespace) =>
            {
                let part = s[start..i].trim();
                if !part.is_empty() {
                    out.push((sign, part));
                }
                sign = if bytes[i] == b'-' { -1.0 } else { 1.0 };
                start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    let tail = s[start..].trim();
    if !tail.is_empty() {
        out.push((sign, tail));
    }
    out
}

pub(crate) fn size_to_length(
    sz: &Size,
    declared: &mut HashMap<String, String>,
    prop: &str,
) -> Length {
    match sz {
        GenericSize::LengthPercentage(lp) => lp_to_length(&lp.0),
        GenericSize::Auto => Length::Auto,
        GenericSize::MinContent => {
            declared.insert(prop.to_owned(), "min-content".to_owned());
            Length::Auto
        }
        GenericSize::MaxContent => {
            declared.insert(prop.to_owned(), "max-content".to_owned());
            Length::Auto
        }
        GenericSize::FitContent | GenericSize::FitContentFunction(_) => {
            declared.insert(prop.to_owned(), "fit-content".to_owned());
            Length::Auto
        }
        GenericSize::WebkitFillAvailable | GenericSize::Stretch => Length::Percent(100.0),
        GenericSize::AnchorSizeFunction(_) | GenericSize::AnchorContainingCalcFunction(_) => {
            Length::Auto
        }
    }
}

pub(crate) fn max_size_to_length(
    sz: &MaxSize,
    declared: &mut HashMap<String, String>,
    prop: &str,
) -> Length {
    match sz {
        GenericMaxSize::LengthPercentage(lp) => lp_to_length(&lp.0),
        GenericMaxSize::None => Length::None,
        GenericMaxSize::MinContent => {
            declared.insert(prop.to_owned(), "min-content".to_owned());
            Length::None
        }
        GenericMaxSize::MaxContent => {
            declared.insert(prop.to_owned(), "max-content".to_owned());
            Length::None
        }
        GenericMaxSize::FitContent | GenericMaxSize::FitContentFunction(_) => {
            declared.insert(prop.to_owned(), "fit-content".to_owned());
            Length::None
        }
        GenericMaxSize::WebkitFillAvailable | GenericMaxSize::Stretch => Length::Percent(100.0),
        GenericMaxSize::AnchorSizeFunction(_) | GenericMaxSize::AnchorContainingCalcFunction(_) => {
            Length::None
        }
    }
}

pub(crate) fn inset_to_length(ins: &Inset) -> Length {
    match ins {
        GenericInset::LengthPercentage(lp) => lp_to_length(lp),
        GenericInset::Auto => Length::Auto,
        GenericInset::AnchorFunction(af) => match &af.fallback {
            StyloOptional::Some(fb) => inset_to_length(fb),
            StyloOptional::None => Length::Auto,
        },
        GenericInset::AnchorSizeFunction(af) => match &af.fallback {
            StyloOptional::Some(fb) => inset_to_length(fb),
            StyloOptional::None => Length::Auto,
        },
        GenericInset::AnchorContainingCalcFunction(_) => Length::Auto,
    }
}

pub(crate) fn margin_to_length(m: &Margin) -> Length {
    match m {
        GenericMargin::LengthPercentage(lp) => lp_to_length(lp),
        GenericMargin::Auto => Length::Auto,
        GenericMargin::AnchorSizeFunction(af) => match &af.fallback {
            StyloOptional::Some(fb) => margin_to_length(fb),
            StyloOptional::None => Length::Auto,
        },
        GenericMargin::AnchorContainingCalcFunction(_) => Length::Auto,
    }
}

#[cfg(test)]
mod tests {
    use super::parse_math_expr;

    #[test]
    fn parses_nested_min_max_clamp_and_calc() {
        let e = parse_math_expr("calc(100% - min(40px, 20%))").expect("parsed");
        assert!((e.eval(100.0) - 80.0).abs() < 1e-6);
        assert!((e.eval(300.0) - 260.0).abs() < 1e-6);

        let c = parse_math_expr("clamp(140px, 50%, 100px)").expect("clamp");
        assert!((c.eval(400.0) - 140.0).abs() < 1e-6);
    }
}
