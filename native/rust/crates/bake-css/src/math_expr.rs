//! Interned, basis-dependent CSS math expression AST (`calc()`, `min()`, `max()`, `clamp()`).
//!
//! Pure-px and pure-percentage expressions are folded during cascade into `Length::Px` /
//! `Length::Percent`, and pure linear `px + pct%` expressions fold into `Length::Calc`. Only
//! genuinely non-linear percentage-dependent expressions (such as `min(200px, 100%)` or
//! `calc(100% - min(40px, 20%))`) are interned here as a compact, `Copy` [`MathId`].

use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::num::NonZeroU32;
use std::sync::{LazyLock, RwLock};

use crate::text::swift_double_description;

/// Maximum nesting depth accepted when parsing or decoding a [`MathExpr`].
pub(crate) const MAX_MATH_DEPTH: usize = 64;

/// Maximum raw ID encodable into a 29-bit Taffy `CalcHandle` slot (`1..=MAX_MATH_ID`).
const MAX_MATH_ID: u32 = (1 << 29) - 1;

#[inline]
fn norm(v: f64) -> f64 {
    if v == 0.0 { 0.0 } else { v }
}

/// Symmetric NaN-propagating minimum (CSS Values 4: `min(NaN, x)` is `NaN`).
#[inline]
fn math_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else if b < a { b } else { a }
}

/// Symmetric NaN-propagating maximum (CSS Values 4: `max(NaN, x)` is `NaN`).
#[inline]
fn math_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else if b > a { b } else { a }
}

/// A resolved CSS length math expression whose context-dependent units (`em`, `rem`, `vw`, `vh`,
/// `env(...)`) have already been absolutized to `px`, leaving only a percentage `basis`.
#[derive(Clone, Debug)]
pub enum MathExpr {
    /// `px + (percent / 100) * basis`.
    Linear { px: f64, percent: f64 },
    /// `lhs + rhs`.
    Add(Box<MathExpr>, Box<MathExpr>),
    /// `factor * inner`.
    Scale(f64, Box<MathExpr>),
    /// `min(args...)` (non-empty).
    Min(Vec<MathExpr>),
    /// `max(args...)` (non-empty).
    Max(Vec<MathExpr>),
    /// `clamp(min, val, max)` = `max(min, min(val, max))`.
    Clamp(Box<MathExpr>, Box<MathExpr>, Box<MathExpr>),
}

impl PartialEq for MathExpr {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (
                Self::Linear { px: p1, percent: q1 },
                Self::Linear { px: p2, percent: q2 },
            ) => norm(*p1).to_bits() == norm(*p2).to_bits() && norm(*q1).to_bits() == norm(*q2).to_bits(),
            (Self::Add(a1, b1), Self::Add(a2, b2)) => a1 == a2 && b1 == b2,
            (Self::Scale(k1, x1), Self::Scale(k2, x2)) => norm(*k1).to_bits() == norm(*k2).to_bits() && x1 == x2,
            (Self::Min(a), Self::Min(b)) | (Self::Max(a), Self::Max(b)) => a == b,
            (Self::Clamp(a1, b1, c1), Self::Clamp(a2, b2, c2)) => a1 == a2 && b1 == b2 && c1 == c2,
            _ => false,
        }
    }
}

impl Eq for MathExpr {}

impl Hash for MathExpr {
    fn hash<H: Hasher>(&self, state: &mut H) {
        std::mem::discriminant(self).hash(state);
        match self {
            Self::Linear { px, percent } => {
                norm(*px).to_bits().hash(state);
                norm(*percent).to_bits().hash(state);
            }
            Self::Add(a, b) => {
                a.hash(state);
                b.hash(state);
            }
            Self::Scale(k, x) => {
                norm(*k).to_bits().hash(state);
                x.hash(state);
            }
            Self::Min(args) | Self::Max(args) => args.hash(state),
            Self::Clamp(a, b, c) => {
                a.hash(state);
                b.hash(state);
                c.hash(state);
            }
        }
    }
}

impl MathExpr {
    pub fn linear(px: f64, percent: f64) -> Self {
        Self::Linear { px: norm(px), percent: norm(percent) }
    }

    fn scale_lengths(&mut self, scale: f64) {
        match self {
            Self::Linear { px, .. } => *px *= scale,
            Self::Add(a, b) => {
                a.scale_lengths(scale);
                b.scale_lengths(scale);
            }
            Self::Scale(_, x) => x.scale_lengths(scale),
            Self::Min(args) | Self::Max(args) => {
                for arg in args {
                    arg.scale_lengths(scale);
                }
            }
            Self::Clamp(a, b, c) => {
                a.scale_lengths(scale);
                b.scale_lengths(scale);
                c.scale_lengths(scale);
            }
        }
    }

    /// Evaluates the expression against a percentage `basis` in CSS pixels.
    pub fn eval(&self, basis: f64) -> f64 {
        match self {
            Self::Linear { px, percent } => px + basis * (percent / 100.0),
            Self::Add(a, b) => a.eval(basis) + b.eval(basis),
            Self::Scale(k, x) => k * x.eval(basis),
            Self::Min(args) => {
                let mut it = args.iter();
                let Some(first) = it.next() else { return 0.0 };
                it.fold(first.eval(basis), |acc, a| math_min(acc, a.eval(basis)))
            }
            Self::Max(args) => {
                let mut it = args.iter();
                let Some(first) = it.next() else { return 0.0 };
                it.fold(first.eval(basis), |acc, a| math_max(acc, a.eval(basis)))
            }
            Self::Clamp(min, val, max) => math_max(min.eval(basis), math_min(val.eval(basis), max.eval(basis))),
        }
    }

    /// Simplifies constant subtrees bottom-up so pure-px, pure-percent, and linear expressions
    /// always reduce to a single [`MathExpr::Linear`].
    pub fn simplify(self) -> Self {
        match self {
            Self::Linear { px, percent } => Self::linear(px, percent),
            Self::Add(a, b) => {
                let a = a.simplify();
                let b = b.simplify();
                match (a, b) {
                    (Self::Linear { px: p1, percent: q1 }, Self::Linear { px: p2, percent: q2 }) => {
                        Self::linear(p1 + p2, q1 + q2)
                    }
                    (Self::Linear { px: 0.0, percent: 0.0 }, other)
                    | (other, Self::Linear { px: 0.0, percent: 0.0 }) => other,
                    (a, b) => Self::Add(Box::new(a), Box::new(b)),
                }
            }
            Self::Scale(k, x) => {
                let k = norm(k);
                let x = x.simplify();
                if k == 0.0 {
                    return Self::linear(0.0, 0.0);
                }
                if k == 1.0 {
                    return x;
                }
                match x {
                    Self::Linear { px, percent } => Self::linear(px * k, percent * k),
                    Self::Scale(k2, inner) => {
                        let prod = norm(k * k2);
                        if prod == 1.0 {
                            *inner
                        } else {
                            Self::Scale(prod, inner)
                        }
                    }
                    other => Self::Scale(k, Box::new(other)),
                }
            }
            Self::Min(args) => simplify_minmax(args, true),
            Self::Max(args) => simplify_minmax(args, false),
            Self::Clamp(min, val, max) => {
                let min = min.simplify();
                let val = val.simplify();
                let max = max.simplify();
                match (&min, &val, &max) {
                    (
                        Self::Linear { px: a, percent: 0.0 },
                        Self::Linear { px: b, percent: 0.0 },
                        Self::Linear { px: c, percent: 0.0 },
                    ) => Self::linear(math_max(*a, math_min(*b, *c)), 0.0),
                    (
                        Self::Linear { px: 0.0, percent: a },
                        Self::Linear { px: 0.0, percent: b },
                        Self::Linear { px: 0.0, percent: c },
                    ) => Self::linear(0.0, math_max(*a, math_min(*b, *c))),
                    _ => Self::Clamp(Box::new(min), Box::new(val), Box::new(max)),
                }
            }
        }
    }

    /// Formats the expression in canonical CSS syntax (for `getComputedStyle` and diagnostics).
    pub fn format_css(&self) -> String {
        match self {
            Self::Linear { px, percent } => format_linear(*px, *percent, false),
            Self::Add(a, b) => format!("calc({})", format_add_inner(a, b)),
            Self::Scale(k, x) => format!("calc({} * {})", fmt_num(*k), x.format_css_term()),
            Self::Min(args) => format!("min({})", args.iter().map(|a| a.format_css_arg()).collect::<Vec<_>>().join(", ")),
            Self::Max(args) => format!("max({})", args.iter().map(|a| a.format_css_arg()).collect::<Vec<_>>().join(", ")),
            Self::Clamp(a, b, c) => format!("clamp({}, {}, {})", a.format_css_arg(), b.format_css_arg(), c.format_css_arg()),
        }
    }

    fn format_css_arg(&self) -> String {
        match self {
            Self::Linear { px, percent } => format_linear(*px, *percent, true),
            Self::Add(a, b) => format_add_inner(a, b),
            Self::Scale(k, x) => {
                if *k == -1.0 {
                    format!("-1 * {}", x.format_css_term())
                } else {
                    format!("{} * {}", fmt_num(*k), x.format_css_term())
                }
            }
            _ => self.format_css(),
        }
    }

    fn format_css_term(&self) -> String {
        match self {
            Self::Linear { px, percent } => format_linear(*px, *percent, false),
            Self::Add(a, b) => format!("({})", format_add_inner(a, b)),
            Self::Scale(_, _) => format!("({})", self.format_css_arg()),
            _ => self.format_css(),
        }
    }
}

fn simplify_minmax(args: Vec<MathExpr>, is_min: bool) -> MathExpr {
    let args: Vec<MathExpr> = args.into_iter().map(MathExpr::simplify).collect();
    if args.is_empty() {
        return MathExpr::linear(0.0, 0.0);
    }
    if args.len() == 1 {
        return args.into_iter().next().unwrap();
    }
    if args.iter().all(|a| matches!(a, MathExpr::Linear { percent, .. } if *percent == 0.0)) {
        let mut it = args.iter().map(|a| match a {
            MathExpr::Linear { px, .. } => *px,
            _ => unreachable!(),
        });
        let first = it.next().unwrap();
        let folded = if is_min { it.fold(first, math_min) } else { it.fold(first, math_max) };
        return MathExpr::linear(folded, 0.0);
    }
    if args.iter().all(|a| matches!(a, MathExpr::Linear { px, .. } if *px == 0.0)) {
        let mut it = args.iter().map(|a| match a {
            MathExpr::Linear { percent, .. } => *percent,
            _ => unreachable!(),
        });
        let first = it.next().unwrap();
        let folded = if is_min { it.fold(first, math_min) } else { it.fold(first, math_max) };
        return MathExpr::linear(0.0, folded);
    }
    if is_min { MathExpr::Min(args) } else { MathExpr::Max(args) }
}

fn fmt_num(v: f64) -> String {
    let v = norm(v);
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        swift_double_description(v)
    }
}

fn format_linear(px: f64, percent: f64, bare_sum: bool) -> String {
    let px = norm(px);
    let percent = norm(percent);
    if percent == 0.0 {
        format!("{}px", fmt_num(px))
    } else if px == 0.0 {
        format!("{}%", fmt_num(percent))
    } else {
        let inner = if px < 0.0 {
            format!("{}% - {}px", fmt_num(percent), fmt_num(-px))
        } else {
            format!("{}% + {}px", fmt_num(percent), fmt_num(px))
        };
        if bare_sum { inner } else { format!("calc({inner})") }
    }
}

fn format_add_inner(a: &MathExpr, b: &MathExpr) -> String {
    if let MathExpr::Scale(k, inner) = b
        && *k < 0.0
    {
        if *k == -1.0 {
            return format!("{} - {}", a.format_css_arg(), inner.format_css_term());
        }
        return format!("{} - {} * {}", a.format_css_arg(), fmt_num(-*k), inner.format_css_term());
    }
    format!("{} + {}", a.format_css_arg(), b.format_css_arg())
}

/// Compact, `Copy` handle to an interned [`MathExpr`].
///
/// Structural equality is O(1) because identical simplified expressions share one [`MathId`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct MathId(NonZeroU32);

#[derive(Default)]
struct MathInterner {
    entries: Vec<MathExpr>,
    index: HashMap<MathExpr, NonZeroU32>,
    // Layout-only entries have a compact key instead of a second copy of the AST.
    scaled: HashMap<(MathId, u32), MathId>,
}

impl MathInterner {
    fn push(&mut self, expr: MathExpr) -> MathId {
        let next = u32::try_from(self.entries.len() + 1).expect("MathId table overflow");
        assert!(next <= MAX_MATH_ID, "MathId table exceeded 29-bit CalcHandle capacity");
        self.entries.push(expr);
        MathId(NonZeroU32::new(next).unwrap())
    }

    fn scaled_id(&mut self, source: MathId, scale: f32) -> MathId {
        if scale == 1.0 {
            return source;
        }
        let key = (source, scale.to_bits());
        if let Some(&id) = self.scaled.get(&key) {
            return id;
        }
        let mut expr = self.entries[(source.raw() - 1) as usize].clone();
        expr.scale_lengths(f64::from(scale));
        let id = self.push(expr);
        self.scaled.insert(key, id);
        id
    }
}

static MATH_INTERNER: LazyLock<RwLock<MathInterner>> = LazyLock::new(|| RwLock::new(MathInterner::default()));

impl MathId {
    /// Interns `expr` (after simplification) and returns its canonical [`MathId`].
    pub fn intern(expr: MathExpr) -> Self {
        let expr = expr.simplify();
        if let Some(&id) = MATH_INTERNER.read().unwrap().index.get(&expr) {
            return Self(id);
        }
        let mut table = MATH_INTERNER.write().unwrap();
        if let Some(&id) = table.index.get(&expr) {
            return Self(id);
        }
        let id = table.push(expr.clone());
        table.index.insert(expr, id.0);
        id
    }

    /// Returns a layout-only handle with absolute terms in device pixels.
    /// Always call on the original CSS expression. Percentage bases are already scaled.
    pub fn for_layout_scale(self, scale: f32) -> Self {
        if scale == 1.0 {
            return self;
        }
        if let Some(&id) = MATH_INTERNER.read().unwrap().scaled.get(&(self, scale.to_bits())) {
            return id;
        }
        MATH_INTERNER.write().unwrap().scaled_id(self, scale)
    }

    /// Restores a [`MathId`] from its raw non-zero `u32` handle (e.g. from Taffy `CalcHandle`).
    pub fn from_raw(raw: u32) -> Option<Self> {
        let id = NonZeroU32::new(raw)?;
        let table = MATH_INTERNER.read().unwrap();
        let idx = (id.get() - 1) as usize;
        (idx < table.entries.len()).then_some(Self(id))
    }

    /// Raw non-zero `u32` handle (guaranteed `>= 1`).
    pub fn raw(self) -> u32 {
        self.0.get()
    }

    /// Evaluates the interned expression against `basis` without allocating.
    pub fn eval(self, basis: f64) -> f64 {
        let table = MATH_INTERNER.read().unwrap();
        table.entries[(self.0.get() - 1) as usize].eval(basis)
    }

    /// Returns a clone of the underlying [`MathExpr`].
    pub fn expr(self) -> MathExpr {
        let table = MATH_INTERNER.read().unwrap();
        table.entries[(self.0.get() - 1) as usize].clone()
    }

    /// Returns a [`MathId`] representing `self + px`.
    pub fn add_px(self, px: f64) -> Self {
        if px == 0.0 {
            return self;
        }
        Self::intern(MathExpr::Add(Box::new(self.expr()), Box::new(MathExpr::linear(px, 0.0))))
    }

    /// Returns a [`MathId`] representing `-(self + px)`.
    pub fn negate_and_sub_px(self, px: f64) -> Self {
        let sum = if px == 0.0 {
            self.expr()
        } else {
            MathExpr::Add(Box::new(self.expr()), Box::new(MathExpr::linear(px, 0.0)))
        };
        Self::intern(MathExpr::Scale(-1.0, Box::new(sum)))
    }

    /// Returns a [`MathId`] representing `pct% - self` (e.g. `100% - offset` for `right`/`bottom` edge positions).
    pub fn sub_from_percent(self, pct: f64) -> Self {
        Self::intern(MathExpr::Add(
            Box::new(MathExpr::linear(0.0, pct)),
            Box::new(MathExpr::Scale(-1.0, Box::new(self.expr()))),
        ))
    }

    /// Formats the interned expression as CSS.
    pub fn format_css(self) -> String {
        let table = MATH_INTERNER.read().unwrap();
        table.entries[(self.0.get() - 1) as usize].format_css()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scaled_math_changes_only_absolute_terms() {
        use MathExpr::*;
        let source = MathId::intern(Clamp(
            Box::new(MathExpr::linear(2.0, 0.0)),
            Box::new(Scale(0.5, Box::new(Add(
                Box::new(MathExpr::linear(3.0, 12.5)),
                Box::new(Max(vec![MathExpr::linear(5.0, 0.0), MathExpr::linear(0.0, 25.0)])),
            )))),
            Box::new(MathExpr::linear(50.0, 0.0)),
        ));
        for scale in [1.5, 2.625, 1.0, 1.5] {
            let handle = source.for_layout_scale(scale);
            let s = f64::from(scale);
            for basis in [8.0, 160.0, 400.0] {
                assert_eq!(handle.eval(basis * s), source.eval(basis) * s);
            }
        }
    }

    #[test]
    fn repeated_scale_changes_reuse_one_layout_expression() {
        let mut table = MathInterner::default();
        let source = table.push(MathExpr::Min(vec![
            MathExpr::linear(12.0, 0.0),
            MathExpr::linear(0.0, 50.0),
        ]));
        let first = table.scaled_id(source, 1.5);
        for _ in 0..10 {
            assert_eq!(table.scaled_id(source, 1.0), source);
            assert_eq!(table.scaled_id(source, 1.5), first);
            assert_eq!(table.scaled_id(source, 1.0), source);
            assert_eq!((table.entries.len(), table.scaled.len()), (2, 1));
        }
    }

    #[test]
    fn simplifies_pure_px_and_pure_percent_expressions() {
        let px_min = MathExpr::Min(vec![MathExpr::linear(200.0, 0.0), MathExpr::linear(120.0, 0.0)]).simplify();
        assert_eq!(px_min, MathExpr::linear(120.0, 0.0));

        let pct_max = MathExpr::Max(vec![MathExpr::linear(0.0, 15.0), MathExpr::linear(0.0, 40.0)]).simplify();
        assert_eq!(pct_max, MathExpr::linear(0.0, 40.0));

        let px_clamp = MathExpr::Clamp(
            Box::new(MathExpr::linear(100.0, 0.0)),
            Box::new(MathExpr::linear(50.0, 0.0)),
            Box::new(MathExpr::linear(80.0, 0.0)),
        )
        .simplify();
        // CSS clamp(min, val, max): min wins when min > max.
        assert_eq!(px_clamp, MathExpr::linear(100.0, 0.0));
    }

    #[test]
    fn evaluates_mixed_and_nested_expressions_across_bases() {
        let expr = MathExpr::Add(
            Box::new(MathExpr::linear(0.0, 100.0)),
            Box::new(MathExpr::Scale(
                -1.0,
                Box::new(MathExpr::Min(vec![MathExpr::linear(40.0, 0.0), MathExpr::linear(0.0, 20.0)])),
            )),
        );
        let id = MathId::intern(expr.clone());
        assert_eq!(id, MathId::intern(expr));
        assert_eq!(MathId::from_raw(id.raw()), Some(id));
        assert_eq!(id.eval(100.0), 80.0);
        assert_eq!(id.eval(300.0), 260.0);
        assert_eq!(id.add_px(10.0).eval(100.0), 90.0);
        assert_eq!(id.negate_and_sub_px(5.0).eval(100.0), -85.0);
        assert_eq!(id.format_css(), "calc(100% - min(40px, 20%))");
    }

    #[test]
    fn normalizes_negative_zero_for_interning() {
        let a = MathId::intern(MathExpr::Min(vec![MathExpr::linear(-0.0, 50.0), MathExpr::linear(100.0, -0.0)]));
        let b = MathId::intern(MathExpr::Min(vec![MathExpr::linear(0.0, 50.0), MathExpr::linear(100.0, 0.0)]));
        assert_eq!(a, b);
    }
}
