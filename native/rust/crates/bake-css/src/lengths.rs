//! Specified lengths, `calc()`, `min()`, `max()`, `clamp()` and nested math expressions.

use std::cell::Cell;

use crate::math_expr::{MAX_MATH_DEPTH, MathExpr, MathId};
use crate::text::{self, array_max, array_min, is_ws, smax, smin};
use crate::types::Length;

/// A specified length as a linear combination of units (the result of parsing linear `calc()` too).
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub(crate) struct Lin {
    pub px: f64,
    pub pct: f64,
    pub em: f64,
    pub rem: f64,
    pub vw: f64,
    pub vh: f64,
    pub vmin: f64,
    pub vmax: f64,
    pub has_pct: bool,
}

impl Lin {
    pub fn px(v: f64) -> Lin {
        Lin { px: v, ..Lin::default() }
    }

    pub fn is_zero(&self) -> bool {
        self.px == 0.0
            && self.pct == 0.0
            && self.em == 0.0
            && self.rem == 0.0
            && self.vw == 0.0
            && self.vh == 0.0
            && self.vmin == 0.0
            && self.vmax == 0.0
    }

    fn add(a: &Lin, b: &Lin) -> Lin {
        Lin {
            px: a.px + b.px,
            pct: a.pct + b.pct,
            em: a.em + b.em,
            rem: a.rem + b.rem,
            vw: a.vw + b.vw,
            vh: a.vh + b.vh,
            vmin: a.vmin + b.vmin,
            vmax: a.vmax + b.vmax,
            has_pct: a.has_pct || b.has_pct,
        }
    }

    fn scaled(&self, k: f64) -> Lin {
        Lin {
            px: self.px * k,
            pct: self.pct * k,
            em: self.em * k,
            rem: self.rem * k,
            vw: self.vw * k,
            vh: self.vh * k,
            vmin: self.vmin * k,
            vmax: self.vmax * k,
            has_pct: self.has_pct,
        }
    }

    pub fn is_finite(&self) -> bool {
        self.px.is_finite()
            && self.pct.is_finite()
            && self.em.is_finite()
            && self.rem.is_finite()
            && self.vw.is_finite()
            && self.vh.is_finite()
            && self.vmin.is_finite()
            && self.vmax.is_finite()
    }

    pub fn is_negative(&self) -> bool {
        self.px < 0.0
            || self.pct < 0.0
            || self.em < 0.0
            || self.rem < 0.0
            || self.vw < 0.0
            || self.vh < 0.0
            || self.vmin < 0.0
            || self.vmax < 0.0
    }

    /// True when the only non-zero term is em/percent (font-size keyword factor carries through).
    pub fn is_pure_relative_font(&self) -> bool {
        self.px == 0.0 && self.rem == 0.0 && self.vw == 0.0 && self.vh == 0.0 && self.vmin == 0.0 && self.vmax == 0.0
    }

    pub fn unit(v: f64, unit: &str) -> Option<Lin> {
        let mut l = Lin::default();
        match unit {
            "px" => l.px = v,
            "" => return if v == 0.0 { Some(l) } else { None },
            "%" => {
                l.pct = v;
                l.has_pct = true;
            }
            "em" => l.em = v,
            "rem" => l.rem = v,
            "ex" | "ch" => l.em = v * 0.5,
            "cap" => l.em = v * 0.7,
            "ic" => l.em = v,
            "lh" => l.em = v * 1.2,
            "rlh" => l.rem = v * 1.2,
            "vw" | "svw" | "lvw" | "dvw" | "vi" | "svi" | "lvi" | "dvi" | "cqw" | "cqi" => l.vw = v,
            "vh" | "svh" | "lvh" | "dvh" | "vb" | "svb" | "lvb" | "dvb" | "cqh" | "cqb" => l.vh = v,
            "vmin" | "svmin" | "lvmin" | "dvmin" | "cqmin" => l.vmin = v,
            "vmax" | "svmax" | "lvmax" | "dvmax" | "cqmax" => l.vmax = v,
            "pt" => l.px = v * 4.0 / 3.0,
            "pc" => l.px = v * 16.0,
            "in" => l.px = v * 96.0,
            "cm" => l.px = v * 96.0 / 2.54,
            "mm" => l.px = v * 96.0 / 25.4,
            "q" => l.px = v * 96.0 / 101.6,
            _ => return None,
        }
        Some(l)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum MathFn {
    Min,
    Max,
    Clamp,
}

/// Context-free recursive CSS math expression AST (before `em`/`rem`/`vw`/`vh` resolution).
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum SpecExpr {
    Lin(Lin),
    Add(Box<SpecExpr>, Box<SpecExpr>),
    Scale(f64, Box<SpecExpr>),
    Fn(MathFn, Vec<SpecExpr>),
}

impl SpecExpr {
    pub fn has_pct(&self) -> bool {
        match self {
            SpecExpr::Lin(l) => l.has_pct,
            SpecExpr::Add(a, b) => a.has_pct() || b.has_pct(),
            SpecExpr::Scale(_, x) => x.has_pct(),
            SpecExpr::Fn(_, args) => args.iter().any(SpecExpr::has_pct),
        }
    }

    /// Non-interning probe for parse-time validation on properties whose host ABI only represents
    /// linear `(px, percent)` values (e.g. `background-position`, `object-position`, `background-size`).
    /// Returns `Some(Length::Px | Percent | Calc)` preserving exact values/signs when linear or
    /// pure-px/pure-percent, and `None` for non-linear percentage-dependent math (without interning).
    pub fn probe_linear(&self) -> Option<Length> {
        let probe = LenCtx::new(16.0, 16.0, 800.0, 600.0);
        match probe.eval_spec(self).simplify() {
            MathExpr::Linear { px, percent } => {
                if !self.has_pct() {
                    Some(Length::Px(px))
                } else if px == 0.0 {
                    Some(Length::Percent(percent))
                } else if percent == 0.0 {
                    Some(Length::Px(px))
                } else {
                    Some(Length::Calc { px, percent })
                }
            }
            _ => None,
        }
    }

    fn depth(&self) -> usize {
        match self {
            SpecExpr::Lin(_) => 0,
            SpecExpr::Add(a, b) => 1 + a.depth().max(b.depth()),
            SpecExpr::Scale(_, x) => 1 + x.depth(),
            SpecExpr::Fn(_, args) => 1 + args.iter().map(SpecExpr::depth).max().unwrap_or(0),
        }
    }

    fn as_lin(&self) -> Option<Lin> {
        match self {
            SpecExpr::Lin(l) => Some(*l),
            _ => None,
        }
    }
}

/// Specified (context-free) length-ish value.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum LenSpec {
    Auto,
    None,
    Normal,
    Content,
    MinContent,
    MaxContent,
    FitContent,
    Lin(Lin),
    Expr(SpecExpr),
}

impl LenSpec {
    pub fn has_pct(&self) -> bool {
        match self {
            LenSpec::Lin(l) => l.has_pct,
            LenSpec::Expr(e) => e.has_pct(),
            _ => false,
        }
    }
}

/// What em/rem/viewport units resolve against.
#[derive(Debug)]
pub(crate) struct LenCtx {
    em: f64,
    pub rem: f64,
    pub vw: f64,
    pub vh: f64,
    em_read: Cell<bool>,
}

impl LenCtx {
    pub fn new(em: f64, rem: f64, vw: f64, vh: f64) -> LenCtx {
        LenCtx { em, rem, vw, vh, em_read: Cell::new(false) }
    }

    fn em(&self) -> f64 {
        self.em_read.set(true);
        self.em
    }

    /// Some length so far needed the element's font size. This is the one definition of it: `em` is read nowhere else.
    pub fn em_was_read(&self) -> bool {
        self.em_read.get()
    }

    /// A length whose percentages are of the element's own font size (`line-height`, `letter-spacing`).
    pub fn of_font_size(&self, s: &LenSpec) -> Option<f64> {
        let length = self.length(s);
        if s.has_pct() { length.resolve(Some(self.em())) } else { length.resolve(None) }
    }

    pub fn px(&self, l: &Lin) -> f64 {
        let em = if l.em == 0.0 { 0.0 } else { l.em * self.em() };
        l.px + em + l.rem * self.rem + l.vw * self.vw / 100.0 + l.vh * self.vh / 100.0
            + l.vmin * smin(self.vw, self.vh) / 100.0
            + l.vmax * smax(self.vw, self.vh) / 100.0
    }

    pub fn length_lin(&self, l: &Lin) -> Length {
        let p = self.px(l);
        if !l.has_pct {
            return Length::Px(p);
        }
        if p == 0.0 {
            return Length::Percent(l.pct);
        }
        if l.pct == 0.0 {
            return Length::Px(p);
        }
        Length::Calc { px: p, percent: l.pct }
    }

    fn eval_spec(&self, e: &SpecExpr) -> MathExpr {
        match e {
            SpecExpr::Lin(l) => MathExpr::linear(self.px(l), if l.has_pct { l.pct } else { 0.0 }),
            SpecExpr::Add(a, b) => MathExpr::Add(Box::new(self.eval_spec(a)), Box::new(self.eval_spec(b))),
            SpecExpr::Scale(k, x) => MathExpr::Scale(*k, Box::new(self.eval_spec(x))),
            SpecExpr::Fn(MathFn::Min, args) => MathExpr::Min(args.iter().map(|a| self.eval_spec(a)).collect()),
            SpecExpr::Fn(MathFn::Max, args) => MathExpr::Max(args.iter().map(|a| self.eval_spec(a)).collect()),
            SpecExpr::Fn(MathFn::Clamp, args) if args.len() == 3 => MathExpr::Clamp(
                Box::new(self.eval_spec(&args[0])),
                Box::new(self.eval_spec(&args[1])),
                Box::new(self.eval_spec(&args[2])),
            ),
            SpecExpr::Fn(MathFn::Clamp, args) => {
                args.first().map(|a| self.eval_spec(a)).unwrap_or_else(|| MathExpr::linear(0.0, 0.0))
            }
        }
    }

    pub fn length_expr(&self, e: &SpecExpr) -> Length {
        if let SpecExpr::Lin(l) = e {
            return self.length_lin(l);
        }
        let simplified = self.eval_spec(e).simplify();
        match simplified {
            MathExpr::Linear { px, percent } => {
                if !e.has_pct() {
                    Length::Px(px)
                } else if px == 0.0 {
                    Length::Percent(percent)
                } else if percent == 0.0 {
                    Length::Px(px)
                } else {
                    Length::Calc { px, percent }
                }
            }
            other => Length::Math(MathId::intern(other)),
        }
    }

    pub fn length(&self, s: &LenSpec) -> Length {
        match s {
            LenSpec::Auto | LenSpec::Content | LenSpec::MinContent | LenSpec::MaxContent | LenSpec::FitContent => {
                Length::Auto
            }
            LenSpec::None => Length::None,
            LenSpec::Normal => Length::Px(0.0),
            LenSpec::Lin(l) => self.length_lin(l),
            LenSpec::Expr(e) => self.length_expr(e),
        }
    }
}

fn apply_scalar(f: MathFn, n: &[f64]) -> f64 {
    match f {
        MathFn::Min => array_min(n).unwrap_or(0.0),
        MathFn::Max => array_max(n).unwrap_or(0.0),
        MathFn::Clamp => {
            if n.len() == 3 {
                smax(n[0], smin(n[1], n[2]))
            } else {
                n.first().copied().unwrap_or(0.0)
            }
        }
    }
}

// MARK: - Parsing

/// Parses a single length/percentage token, including nested `calc()`, `min()`, `max()`, `clamp()`.
pub(crate) fn parse_math_len(token: &str) -> Option<SpecExpr> {
    parse_math_len_with_kind(token).map(|(expr, _)| expr)
}

fn parse_math_len_with_kind(token: &str) -> Option<(SpecExpr, bool)> {
    if let Some((v, u)) = text::dimension(token) {
        return Lin::unit(v, &u).map(|l| (SpecExpr::Lin(l), false));
    }
    let (name, args) = text::function(token)?;
    let val = match name.as_str() {
        "calc" | "-webkit-calc" => Calc::parse_expr(args)?,
        "min" => Calc::parse_fn_call(MathFn::Min, args)?,
        "max" => Calc::parse_fn_call(MathFn::Max, args)?,
        "clamp" => Calc::parse_fn_call(MathFn::Clamp, args)?,
        _ => return None,
    };
    match val {
        ParsedVal::Expr(e) => (e.depth() <= MAX_MATH_DEPTH).then_some((e, true)),
        ParsedVal::Num(n) if n == 0.0 => Some((SpecExpr::Lin(Lin::default()), true)),
        ParsedVal::Num(_) => None,
    }
}

/// Parses a single linear length/percentage token (bare dimension or linear `calc()`).
pub(crate) fn lin(token: &str) -> Option<Lin> {
    parse_math_len(token)?.as_lin()
}

/// Which keyword forms a length-ish value accepts.
#[derive(Clone, Copy, Default)]
pub(crate) struct LenOpts {
    pub no_negative: bool,
    pub auto: bool,
    pub none: bool,
    pub normal: bool,
    pub intrinsic: bool,
}

/// Length-ish spec (`LengthParser.spec`).
pub(crate) fn spec(raw: &str, o: LenOpts) -> Option<LenSpec> {
    let t = text::lower(raw);
    match t.as_str() {
        "auto" => return if o.auto { Some(LenSpec::Auto) } else { None },
        "none" => return if o.none { Some(LenSpec::None) } else { None },
        "normal" => return if o.normal { Some(LenSpec::Normal) } else { None },
        "min-content" | "-webkit-min-content" => return if o.intrinsic { Some(LenSpec::MinContent) } else { None },
        "max-content" | "-webkit-max-content" => return if o.intrinsic { Some(LenSpec::MaxContent) } else { None },
        "fit-content" | "-webkit-fit-content" | "stretch" | "-webkit-fill-available" => {
            return if o.intrinsic { Some(LenSpec::FitContent) } else { None };
        }
        _ => {}
    }
    let (expr, is_math_fn) = parse_math_len_with_kind(raw)?;
    match expr {
        SpecExpr::Lin(l) => {
            if o.no_negative && !is_math_fn && l.is_negative() {
                return None;
            }
            Some(LenSpec::Lin(l))
        }
        other => Some(LenSpec::Expr(other)),
    }
}

pub(crate) const ANY: LenOpts = LenOpts { no_negative: false, auto: false, none: false, normal: false, intrinsic: false };
pub(crate) const NON_NEG: LenOpts = LenOpts { no_negative: true, ..ANY };

#[derive(Clone, Debug)]
enum ParsedVal {
    Num(f64),
    Expr(SpecExpr),
}

struct Calc<'a> {
    b: &'a [u8],
    i: usize,
}

impl<'a> Calc<'a> {
    fn parse_expr(s: &str) -> Option<ParsedVal> {
        let mut p = Calc { b: s.as_bytes(), i: 0 };
        let v = p.sum(0)?;
        p.ws();
        if p.i == p.b.len() { Some(v) } else { None }
    }

    fn parse_fn_call(f: MathFn, args: &str) -> Option<ParsedVal> {
        let mut p = Calc { b: args.as_bytes(), i: 0 };
        let vals = p.comma_list(0, false)?;
        p.ws();
        if p.i != p.b.len() {
            return None;
        }
        build_fn_val(f, vals)
    }

    fn ws(&mut self) {
        while self.i < self.b.len() && is_ws(self.b[self.i]) {
            self.i += 1;
        }
    }

    fn starts_with_ci(&self, prefix: &[u8]) -> bool {
        self.i + prefix.len() <= self.b.len()
            && self.b[self.i..self.i + prefix.len()]
                .iter()
                .zip(prefix)
                .all(|(a, b)| a.to_ascii_lowercase() == *b)
    }

    fn comma_list(&mut self, depth: usize, expect_rparen: bool) -> Option<Vec<ParsedVal>> {
        let mut out = Vec::new();
        loop {
            out.push(self.sum(depth)?);
            self.ws();
            if self.i < self.b.len() && self.b[self.i] == b',' {
                self.i += 1;
                continue;
            }
            if expect_rparen {
                if self.i < self.b.len() && self.b[self.i] == b')' {
                    self.i += 1;
                } else {
                    return None;
                }
            }
            return Some(out);
        }
    }

    fn sum(&mut self, depth: usize) -> Option<ParsedVal> {
        if depth > MAX_MATH_DEPTH {
            return None;
        }
        let mut l = self.product(depth)?;
        loop {
            self.ws();
            if !(self.i < self.b.len() && (self.b[self.i] == b'+' || self.b[self.i] == b'-')) {
                return Some(l);
            }
            let neg = self.b[self.i] == b'-';
            self.i += 1;
            let r = self.product(depth)?;
            let rhs = if neg { scale_val(r, -1.0)? } else { r };
            l = add_val(l, rhs)?;
        }
    }

    fn product(&mut self, depth: usize) -> Option<ParsedVal> {
        let mut l = self.unary(depth)?;
        loop {
            self.ws();
            if !(self.i < self.b.len() && (self.b[self.i] == b'*' || self.b[self.i] == b'/')) {
                return Some(l);
            }
            let div = self.b[self.i] == b'/';
            self.i += 1;
            let r = self.unary(depth)?;
            l = if div {
                match r {
                    ParsedVal::Num(n) if n != 0.0 && n.is_finite() => scale_val(l, 1.0 / n)?,
                    _ => return None,
                }
            } else {
                match (l, r) {
                    (ParsedVal::Num(a), ParsedVal::Num(b)) => {
                        let prod = a * b;
                        prod.is_finite().then_some(ParsedVal::Num(prod))?
                    }
                    (expr, ParsedVal::Num(k)) | (ParsedVal::Num(k), expr) => scale_val(expr, k)?,
                    _ => return None,
                }
            };
        }
    }

    fn unary(&mut self, depth: usize) -> Option<ParsedVal> {
        if depth > MAX_MATH_DEPTH {
            return None;
        }
        self.ws();
        if self.i >= self.b.len() {
            return None;
        }
        // Check `-webkit-calc(` before treating leading `-` as unary negation.
        if !self.starts_with_ci(b"-webkit-calc(")
            && (self.b[self.i] == b'-' || self.b[self.i] == b'+')
            && self.b.get(self.i + 1).is_some_and(|&c| c == b'(' || c.is_ascii_alphabetic())
        {
            let neg = self.b[self.i] == b'-';
            self.i += 1;
            let v = self.atom(depth + 1)?;
            return if neg { scale_val(v, -1.0) } else { Some(v) };
        }
        self.atom(depth)
    }

    fn atom(&mut self, depth: usize) -> Option<ParsedVal> {
        if depth > MAX_MATH_DEPTH {
            return None;
        }
        self.ws();
        if self.i >= self.b.len() {
            return None;
        }
        if self.b[self.i] == b'(' {
            self.i += 1;
            let v = self.sum(depth + 1)?;
            self.ws();
            if !(self.i < self.b.len() && self.b[self.i] == b')') {
                return None;
            }
            self.i += 1;
            return Some(v);
        }
        for prefix in [&b"calc("[..], &b"-webkit-calc("[..]] {
            if self.starts_with_ci(prefix) {
                self.i += prefix.len() - 1;
                return self.atom(depth + 1);
            }
        }
        for (prefix, f) in [
            (&b"min("[..], MathFn::Min),
            (&b"max("[..], MathFn::Max),
            (&b"clamp("[..], MathFn::Clamp),
        ] {
            if self.starts_with_ci(prefix) {
                self.i += prefix.len();
                let vals = self.comma_list(depth + 1, true)?;
                return build_fn_val(f, vals);
            }
        }
        let v = text::scan_number(self.b, &mut self.i)?;
        if !v.is_finite() {
            return None;
        }
        let mut j = self.i;
        if j < self.b.len() && self.b[j] == b'%' {
            j += 1;
        } else {
            while j < self.b.len() && (self.b[j] | 0x20) >= 97 && (self.b[j] | 0x20) <= 122 {
                j += 1;
            }
        }
        let u = text::lower(&text::decode(&self.b[self.i..j]));
        self.i = j;
        if u.is_empty() {
            return Some(ParsedVal::Num(v));
        }
        let l = Lin::unit(v, &u)?;
        Some(ParsedVal::Expr(SpecExpr::Lin(l)))
    }
}

fn build_fn_val(f: MathFn, vals: Vec<ParsedVal>) -> Option<ParsedVal> {
    if vals.is_empty() || (f == MathFn::Clamp && vals.len() != 3) {
        return None;
    }
    if vals.iter().all(|v| matches!(v, ParsedVal::Num(_))) {
        let nums: Vec<f64> = vals
            .into_iter()
            .map(|v| match v {
                ParsedVal::Num(n) => n,
                _ => unreachable!(),
            })
            .collect();
        let res = apply_scalar(f, &nums);
        return res.is_finite().then_some(ParsedVal::Num(res));
    }
    let mut exprs = Vec::with_capacity(vals.len());
    for v in vals {
        match v {
            ParsedVal::Expr(e) => exprs.push(e),
            ParsedVal::Num(n) if n == 0.0 => exprs.push(SpecExpr::Lin(Lin::default())),
            ParsedVal::Num(_) => return None,
        }
    }
    Some(ParsedVal::Expr(SpecExpr::Fn(f, exprs)))
}

fn scale_spec(e: SpecExpr, k: f64) -> Option<SpecExpr> {
    if !k.is_finite() {
        return None;
    }
    if k == 1.0 {
        return Some(e);
    }
    Some(match e {
        SpecExpr::Lin(l) => {
            let scaled = l.scaled(k);
            if !scaled.is_finite() {
                return None;
            }
            SpecExpr::Lin(scaled)
        }
        SpecExpr::Scale(k2, inner) => {
            let prod = k * k2;
            if !prod.is_finite() {
                return None;
            }
            if prod == 1.0 { *inner } else { SpecExpr::Scale(prod, inner) }
        }
        other => SpecExpr::Scale(k, Box::new(other)),
    })
}

fn add_spec(a: SpecExpr, b: SpecExpr) -> Option<SpecExpr> {
    match (a, b) {
        (SpecExpr::Lin(l1), SpecExpr::Lin(l2)) => {
            let sum = Lin::add(&l1, &l2);
            sum.is_finite().then_some(SpecExpr::Lin(sum))
        }
        (a, b) => Some(SpecExpr::Add(Box::new(a), Box::new(b))),
    }
}

fn scale_val(v: ParsedVal, k: f64) -> Option<ParsedVal> {
    if !k.is_finite() {
        return None;
    }
    match v {
        ParsedVal::Num(n) => {
            let res = n * k;
            res.is_finite().then_some(ParsedVal::Num(res))
        }
        ParsedVal::Expr(e) => scale_spec(e, k).map(ParsedVal::Expr),
    }
}

fn add_val(a: ParsedVal, b: ParsedVal) -> Option<ParsedVal> {
    match (a, b) {
        (ParsedVal::Num(x), ParsedVal::Num(y)) => {
            let s = x + y;
            s.is_finite().then_some(ParsedVal::Num(s))
        }
        (ParsedVal::Num(x), ParsedVal::Expr(e)) | (ParsedVal::Expr(e), ParsedVal::Num(x)) => {
            if x == 0.0 { Some(ParsedVal::Expr(e)) } else { None }
        }
        (ParsedVal::Expr(x), ParsedVal::Expr(y)) => add_spec(x, y).map(ParsedVal::Expr),
    }
}

/// Parses a plain number, also accepting `calc()`, `min()`, `max()`, `clamp()` of numbers.
pub(crate) fn parse_number(raw: &str) -> Option<f64> {
    if let Some(n) = text::number(raw) {
        return Some(n);
    }
    let (name, args) = text::function(raw)?;
    let val = match name.as_str() {
        "calc" | "-webkit-calc" => Calc::parse_expr(args)?,
        "min" => Calc::parse_fn_call(MathFn::Min, args)?,
        "max" => Calc::parse_fn_call(MathFn::Max, args)?,
        "clamp" => Calc::parse_fn_call(MathFn::Clamp, args)?,
        _ => return None,
    };
    match val {
        ParsedVal::Num(n) => Some(n),
        ParsedVal::Expr(_) => None,
    }
}
