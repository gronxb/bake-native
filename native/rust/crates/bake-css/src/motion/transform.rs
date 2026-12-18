//! CSS `transform` and individual transform properties (`translate`, `rotate`, `scale`).

use crate::gradients;
use crate::text::{self, parse_double};
use crate::types::Length;

/// One `transform` function. Lengths stay lengths: percentages are of the element's own box.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TransformOp {
    Translate(Length, Length),
    Scale(f64, f64),
    /// Degrees, clockwise.
    Rotate(f64),
}

/// `none` → []; None when not a supported transform list.
pub(crate) fn transform(raw: &str, length: &dyn Fn(&str) -> Option<Length>) -> Option<Vec<TransformOp>> {
    let t = text::trim(raw);
    match transform_plain(t, length) {
        Some(answer) => answer,
        None => transform_split(t, length),
    }
}

/// Any trimmed value: split into components, functions and arguments as every other value is.
fn transform_split(t: &str, length: &dyn Fn(&str) -> Option<Length>) -> Option<Vec<TransformOp>> {
    if text::lower(t) == "none" {
        return Some(Vec::new());
    }
    let mut ops = Vec::new();
    for raw_comp in text::components(t) {
        // Minified CSS (e.g. LightningCSS / tw-animate-css) omits spaces between adjacent
        // transform functions: `translate3d(...)scale3d(...)rotate(...)`.
        let mut start = 0usize;
        let bytes = raw_comp.as_bytes();
        let mut depth = 0i32;
        let mut i = 0usize;
        let mut pieces: Vec<&str> = Vec::new();
        while i < bytes.len() {
            match bytes[i] {
                b'(' => depth += 1,
                b')' => {
                    depth = (depth - 1).max(0);
                    if depth == 0 {
                        pieces.push(&raw_comp[start..=i]);
                        start = i + 1;
                    }
                }
                _ => {}
            }
            i += 1;
        }
        if start < bytes.len() {
            pieces.push(&raw_comp[start..]);
        }
        for f in pieces {
            let (name, args) = text::function(f)?;
            let a: Vec<String> = text::split_top_level(args, b',').iter().map(|p| text::trim(p).to_owned()).collect();
            transform_function(&name, &a, length, &mut ops)?;
        }
    }
    Some(ops)
}

/// [`transform_split`] for a list written the plain way, read in place: functions `name(args)`
/// with single spaces or more between them, and inside the parentheses nothing but letters,
/// digits, `.`, `+`, `-`, `%`, `_`, `,` and spaces, at most three arguments. A view moved by its
/// inline transform gets such a value on every frame, and splitting it into strings cost more
/// than the rest of its restyle. The outer `None`: not written that way (nesting such as
/// `calc()`, quotes, escapes, comments, other white space, `none`); [`transform_split`] answers.
/// The pieces are the ones it would cut: a component ends at a space outside parentheses, its
/// name runs to the first `(`, its arguments are the text between the commas, trimmed.
fn transform_plain(t: &str, length: &dyn Fn(&str) -> Option<Length>) -> Option<Option<Vec<TransformOp>>> {
    const NAME_MAX: usize = 16;
    let b = t.as_bytes();
    let mut ops = Vec::new();
    let mut i = 0;
    loop {
        let start = i;
        while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'-' || b[i] == b'_') {
            i += 1;
        }
        if i == start || i - start > NAME_MAX || i == b.len() || b[i] != b'(' {
            return None;
        }
        let mut lowered = [0u8; NAME_MAX];
        for (to, from) in lowered.iter_mut().zip(&b[start..i]) {
            *to = from.to_ascii_lowercase();
        }
        let name = std::str::from_utf8(&lowered[..i - start]).ok()?;
        i += 1;
        let mut a = [""; 3];
        let mut n = 0;
        let mut piece = i;
        loop {
            match b.get(i)? {
                b')' => break,
                b',' => {
                    if n == 2 {
                        return None;
                    }
                    a[n] = text::trim(&t[piece..i]);
                    n += 1;
                    piece = i + 1;
                }
                c if c.is_ascii_alphanumeric() || matches!(c, b'.' | b'+' | b'-' | b'%' | b'_' | b' ') => {}
                _ => return None,
            }
            i += 1;
        }
        a[n] = text::trim(&t[piece..i]);
        n += 1;
        i += 1;
        // The component ends here: at the end of the value or at a space.
        if i < b.len() && b[i] != b' ' {
            return None;
        }
        if transform_function(name, &a[..n], length, &mut ops).is_none() {
            return Some(None);
        }
        while i < b.len() && b[i] == b' ' {
            i += 1;
        }
        if i == b.len() {
            return Some(Some(ops));
        }
    }
}

/// One function of a transform list, by its lowercased name and trimmed arguments.
fn transform_function<S: AsRef<str>>(name: &str, a: &[S], length: &dyn Fn(&str) -> Option<Length>, ops: &mut Vec<TransformOp>) -> Option<()> {
    match name {
        "translate" => {
            if !(1..=2).contains(&a.len()) {
                return None;
            }
            let x = length(a[0].as_ref())?;
            let y = if a.len() == 2 { length(a[1].as_ref()) } else { Some(Length::Px(0.0)) };
            ops.push(TransformOp::Translate(x, y?));
        }
        "translatex" => {
            if a.len() != 1 {
                return None;
            }
            ops.push(TransformOp::Translate(length(a[0].as_ref())?, Length::Px(0.0)));
        }
        "translatey" => {
            if a.len() != 1 {
                return None;
            }
            ops.push(TransformOp::Translate(Length::Px(0.0), length(a[0].as_ref())?));
        }
        "scale" => {
            if !(1..=2).contains(&a.len()) {
                return None;
            }
            let x = super::number(a[0].as_ref())?;
            let y = if a.len() == 2 { super::number(a[1].as_ref()) } else { Some(x) };
            ops.push(TransformOp::Scale(x, y?));
        }
        "scalex" => {
            if a.len() != 1 {
                return None;
            }
            ops.push(TransformOp::Scale(super::number(a[0].as_ref())?, 1.0));
        }
        "scaley" => {
            if a.len() != 1 {
                return None;
            }
            ops.push(TransformOp::Scale(1.0, super::number(a[0].as_ref())?));
        }
        // Without `perspective` a translation along z and a z scale do not change what a
        // flat box shows (Chromium flattens it): the 3D forms keep their x / y parts, and
        // pure-Z forms emit a 2D identity op so `css.transform` stays non-empty (CSS
        // Transforms: any `transform` other than `none` establishes a `position: fixed`
        // containing block and stacking context).
        "translate3d" => {
            if a.len() != 3 {
                return None;
            }
            length(a[2].as_ref())?;
            ops.push(TransformOp::Translate(length(a[0].as_ref())?, length(a[1].as_ref())?));
        }
        "translatez" => {
            if a.len() != 1 {
                return None;
            }
            length(a[0].as_ref())?;
            ops.push(TransformOp::Translate(Length::Px(0.0), Length::Px(0.0)));
        }
        "scale3d" => {
            if a.len() != 3 {
                return None;
            }
            super::number(a[2].as_ref())?;
            ops.push(TransformOp::Scale(super::number(a[0].as_ref())?, super::number(a[1].as_ref())?));
        }
        "scalez" => {
            if a.len() != 1 {
                return None;
            }
            super::number(a[0].as_ref())?;
            ops.push(TransformOp::Scale(1.0, 1.0));
        }
        "rotate" | "rotatez" => {
            if a.len() != 1 {
                return None;
            }
            ops.push(TransformOp::Rotate(gradients::angle(&text::lower(a[0].as_ref()))?));
        }
        _ => return None,
    }
    Some(())
}

/// The individual transform properties `translate`, `rotate` and `scale` (CSS Transforms 2).
/// `None` is `none`. They apply before `transform`, about the same origin (the box center):
/// M = translate · rotate · scale · transform.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct IndividualTransforms {
    pub translate: Option<(Length, Length)>,
    /// Degrees, clockwise (about z: native boxes are flat).
    pub rotate: Option<f64>,
    pub scale: Option<(f64, f64)>,
}

impl IndividualTransforms {
    pub fn is_none(&self) -> bool {
        self.translate.is_none() && self.rotate.is_none() && self.scale.is_none()
    }

    /// The three functions they put before the `transform` list. Every slot is present (the
    /// identity where the property is `none`), so two composed lists interpolate slot by slot
    /// as Chromium interpolates each property on its own.
    pub fn prefix(&self) -> [TransformOp; 3] {
        [
            {
                let (x, y) = self.translate.unwrap_or((Length::Px(0.0), Length::Px(0.0)));
                TransformOp::Translate(x, y)
            },
            TransformOp::Rotate(self.rotate.unwrap_or(0.0)),
            {
                let (x, y) = self.scale.unwrap_or((1.0, 1.0));
                TransformOp::Scale(x, y)
            },
        ]
    }
}

/// The function list the hosts draw for `own` (the `transform` property) and the individual
/// properties: `own` alone when they are all `none` and `force` is false, else the three slots
/// ([`IndividualTransforms::prefix`]) then `own`.
pub fn compose(ind: &IndividualTransforms, own: &[TransformOp], force: bool) -> Vec<TransformOp> {
    if ind.is_none() && !force {
        return own.to_vec();
    }
    let mut out = ind.prefix().to_vec();
    out.extend_from_slice(own);
    out
}

/// The `transform` part of a composed list (what [`compose`] put after the slots).
pub fn own_part<'a>(ind: &IndividualTransforms, composed: &'a [TransformOp]) -> &'a [TransformOp] {
    if ind.is_none() { composed } else { composed.get(3..).unwrap_or(&[]) }
}

/// `translate: none | <length-percentage> [<length-percentage> <length>?]?`. Outer `None`:
/// invalid. A z length is accepted and dropped (without `perspective` it does not show).
pub(crate) fn translate_property(raw: &str, length: &dyn Fn(&str) -> Option<Length>) -> Option<Option<(Length, Length)>> {
    let t = text::trim(raw);
    if text::lower(t) == "none" {
        return Some(None);
    }
    let parts = text::components(t);
    if !(1..=3).contains(&parts.len()) {
        return None;
    }
    let x = length(&parts[0])?;
    let y = if parts.len() >= 2 { length(&parts[1])? } else { Length::Px(0.0) };
    if parts.len() == 3 {
        // The z component takes no percentage.
        if parts[2].contains('%') {
            return None;
        }
        length(&parts[2])?;
    }
    Some(Some((x, y)))
}

/// `rotate: none | <angle> | z <angle> | 0 0 <n> <angle>` (n > 0). Outer `None`: invalid, or
/// an axis other than z (a 3D rotation native does not draw).
pub(crate) fn rotate_property(raw: &str) -> Option<Option<f64>> {
    let t = text::lower(text::trim(raw));
    if t == "none" {
        return Some(None);
    }
    let parts = text::components(&t);
    let angle = |s: &str| gradients::angle(s);
    match parts.len() {
        1 => angle(&parts[0]).map(Some),
        2 => {
            // `z <angle>` or `<angle> z`.
            let (a, b) = (parts[0].as_str(), parts[1].as_str());
            if a == "z" {
                angle(b).map(Some)
            } else if b == "z" {
                angle(a).map(Some)
            } else {
                None
            }
        }
        4 => {
            let v: Vec<f64> = parts[..3].iter().filter_map(|p| parse_double(p)).collect();
            if v.len() == 3 && v[0] == 0.0 && v[1] == 0.0 && v[2] > 0.0 { angle(&parts[3]).map(Some) } else { None }
        }
        _ => None,
    }
}

/// `scale: none | [<number> | <percentage>]{1,3}`. Outer `None`: invalid. A z factor is
/// accepted and dropped (a flat box shows no z scale).
pub(crate) fn scale_property(raw: &str) -> Option<Option<(f64, f64)>> {
    let t = text::lower(text::trim(raw));
    if t == "none" {
        return Some(None);
    }
    let parts = text::components(&t);
    if !(1..=3).contains(&parts.len()) {
        return None;
    }
    let v: Vec<f64> = parts.iter().filter_map(|p| super::number(p)).collect();
    if v.len() != parts.len() {
        return None;
    }
    Some(Some((v[0], if v.len() >= 2 { v[1] } else { v[0] })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lengths::{self, LenCtx};

    fn length(t: &str) -> Option<Length> {
        let ctx = LenCtx { em: 20.0, rem: 16.0, vw: 390.0, vh: 844.0 };
        lengths::lin(t).map(|l| ctx.length_lin(&l))
    }

    #[test]
    fn pure_z_and_3d_identity_transforms_emit_non_empty_ops() {
        assert_eq!(transform("translateZ(0)", &length), Some(vec![TransformOp::Translate(Length::Px(0.0), Length::Px(0.0))]));
        assert_eq!(transform("translateZ(12px)", &length), Some(vec![TransformOp::Translate(Length::Px(0.0), Length::Px(0.0))]));
        assert_eq!(transform("scaleZ(1)", &length), Some(vec![TransformOp::Scale(1.0, 1.0)]));
        assert_eq!(transform("scaleZ(2)", &length), Some(vec![TransformOp::Scale(1.0, 1.0)]));
        assert_eq!(transform("translate3d(0, 0, 0)", &length), Some(vec![TransformOp::Translate(Length::Px(0.0), Length::Px(0.0))]));
        assert_eq!(transform("scale3d(1, 1, 1)", &length), Some(vec![TransformOp::Scale(1.0, 1.0)]));
        assert_eq!(transform("none", &length), Some(vec![]));
    }

    /// What a frame loop writes is read in place, and gives what splitting it gives.
    #[test]
    fn a_plain_list_is_read_in_place() {
        for t in [
            "translate(12.5px, -3px)",
            "translate(0px, 0px)",
            "translate(101.30000000000001px, 1e-7px) rotate(45deg) scale(0.6)",
            "TRANSLATE(1px,2px)   Rotate(3DEG)",
            "translate( 2em , 1rem ) rotate(0.25turn)",
            "translateX(10vw) translateY(5vh) rotate(-30deg)",
            "translate3d(1px, 2px, 3px) scale3d(2, 3, 1) translateZ(4px) scaleZ(2)",
            "scale(1.5, 0.5) scaleX(-0) scaleY(+2) scale(50%)",
            "translate(10%, 5PX) rotateZ(1rad) rotate(100grad) rotate(0)",
            "translate(5px)",
            // Not a transform list, and still plain: the answer (None) without splitting.
            "translate()",
            "translate(1px, 2px, 3px)",
            "translate(1px 2px)",
            "translate(,1px)",
            "translate(1px,)",
            "translate(1, 2)",
            "scale(1px)",
            "rotate(45)",
            "skew(3deg)",
            "bogus(3px) rotate(1deg)",
            "rotate(1deg) bogus(3px)",
            "translate(1px, 2px) rotate(",
        ] {
            let plain = transform_plain(t, &length);
            let split = transform_split(t, &length);
            if t.ends_with('(') {
                assert_eq!(plain, None, "{t}");
            } else {
                assert_eq!(plain, Some(split.clone()), "{t}");
            }
            assert_eq!(transform(t, &length), split, "{t}");
        }
    }

    /// Anything else is left to the splitter, whose answer `transform` gives.
    #[test]
    fn other_values_are_split() {
        for t in [
            "none",
            "NONE",
            "",
            "translate(calc(1px + 2px), 3px)",
            "translate(1px, 2px)rotate(3deg)",
            "translate(1px, 2px) ,rotate(3deg)",
            "translate(1px, 2px), rotate(3deg)",
            "translate(1px,\t2px)",
            "translate(1px, 2px)\nrotate(3deg)",
            "translate (1px, 2px)",
            "translate(1px, 2px) / rotate(3deg)",
            "translate(1px, 2px) rotate(3deg) x",
            "translate(1px, 2px))",
            "translate((1px), 2px)",
            "translate(1px, 2px) rotate[3deg]",
            "translate(\"1px\", 2px)",
            "translate(1px\\, 2px)",
            "translate(1px, 2px) /* later */ rotate(3deg)",
            "tränslate(1px, 2px)",
            "translate(1px, 2px) rotate(3°)",
            "matrix(1, 0, 0, 1, 10, 20)",
            "averyveryverylongfunctionname(1px)",
            "translate(1px, 2px",
            "rotate(1deg) translate",
        ] {
            assert_eq!(transform_plain(t, &length), None, "{t:?} was read in place");
            assert_eq!(transform(t, &length), transform_split(text::trim(t), &length), "{t:?}");
        }
    }

    /// Every arrangement of a few functions, arguments, spacings and letter cases: the same
    /// answer either way, whichever reads it.
    #[test]
    fn both_readers_agree() {
        let names = ["translate", "translateX", "TRANSLATEY", "translateZ", "scale", "scaleX", "scaleZ", "rotate", "RotateZ", "translate3d", "skewX", ""];
        let args = ["1px", "-2.5px", "+3e1px", ".5em", "45deg", "0.25turn", "2", "50%", "0", "", "x", "1px 2px", "calc(1px)", "1 px"];
        let seps = [",", ", ", " , ", " "];
        let gaps = [" ", "  ", "", ", ", "\t"];
        let mut checked = 0;
        let mut in_place = 0;
        for (i, name) in names.iter().enumerate() {
            for (j, a) in args.iter().enumerate() {
                for (k, b) in args.iter().enumerate() {
                    let sep = seps[(i + j + k) % seps.len()];
                    let one = format!("{name}({a})");
                    let two = format!("{name}({a}{sep}{b})");
                    let three = format!("{name}({a}{sep}{b}{sep}{a})");
                    let gap = gaps[(i * 3 + j + k) % gaps.len()];
                    let list = format!("{two}{gap}{}({b})", names[(i + k) % names.len()]);
                    for t in [one, two, three, list] {
                        let t = text::trim(&t);
                        let split = transform_split(t, &length);
                        if let Some(plain) = transform_plain(t, &length) {
                            assert_eq!(plain, split, "{t:?}");
                            in_place += 1;
                        }
                        assert_eq!(transform(t, &length), split, "{t:?}");
                        checked += 1;
                    }
                }
            }
        }
        assert!(checked > 7000 && in_place > checked / 3, "{in_place} of {checked} read in place");
    }
}
