//! Low-level binary reader and writer primitives for `ComputedStyle` snapshots.

use std::collections::HashMap;

use crate::effects::{CssFilterOp, CssShadow};
use crate::gradients::GradientStop;
use crate::json::{self, Json};
use crate::math_expr::{MAX_MATH_DEPTH, MathExpr, MathId};
use crate::types::*;

use super::StyleBinaryError;

#[derive(Default, Clone, Debug)]
pub struct StyleBinaryWriter {
    pub bytes: Vec<u8>,
}

impl StyleBinaryWriter {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn u8(&mut self, v: u8) {
        self.bytes.push(v);
    }
    pub fn u32(&mut self, v: u32) {
        self.bytes.extend_from_slice(&v.to_le_bytes());
    }
    pub fn f64(&mut self, v: f64) {
        self.bytes.extend_from_slice(&v.to_bits().to_le_bytes());
    }
    pub fn int(&mut self, v: i64) {
        self.bytes.extend_from_slice(&v.to_le_bytes());
    }
    pub fn bool(&mut self, v: bool) {
        self.u8(if v { 1 } else { 0 });
    }
    pub fn string(&mut self, s: &str) {
        self.u32(s.len() as u32);
        self.bytes.extend_from_slice(s.as_bytes());
    }
    pub fn rgba(&mut self, c: &Rgba) {
        self.f64(c.r);
        self.f64(c.g);
        self.f64(c.b);
        self.f64(c.a);
    }
    pub(super) fn optional<T>(&mut self, v: &Option<T>, write: impl FnOnce(&mut Self, &T)) {
        match v {
            Some(v) => {
                self.u8(1);
                write(self, v);
            }
            None => self.u8(0),
        }
    }
    pub(super) fn length(&mut self, l: &Length) {
        match *l {
            Length::Px(v) => {
                self.u8(0);
                self.f64(v);
            }
            Length::Percent(v) => {
                self.u8(1);
                self.f64(v);
            }
            Length::Auto => self.u8(2),
            Length::None => self.u8(3),
            Length::Calc { px, percent } => {
                self.u8(4);
                self.f64(px);
                self.f64(percent);
            }
            Length::Math(id) => {
                self.u8(5);
                self.math_expr(&id.expr());
            }
        }
    }
    fn math_expr(&mut self, expr: &MathExpr) {
        match expr {
            MathExpr::Linear { px, percent } => {
                self.u8(0);
                self.f64(*px);
                self.f64(*percent);
            }
            MathExpr::Add(a, b) => {
                self.u8(1);
                self.math_expr(a);
                self.math_expr(b);
            }
            MathExpr::Scale(k, x) => {
                self.u8(2);
                self.f64(*k);
                self.math_expr(x);
            }
            MathExpr::Min(args) => {
                self.u8(3);
                self.u32(args.len() as u32);
                for a in args {
                    self.math_expr(a);
                }
            }
            MathExpr::Max(args) => {
                self.u8(4);
                self.u32(args.len() as u32);
                for a in args {
                    self.math_expr(a);
                }
            }
            MathExpr::Clamp(a, b, c) => {
                self.u8(5);
                self.math_expr(a);
                self.math_expr(b);
                self.math_expr(c);
            }
        }
    }
    pub(super) fn edges<T>(&mut self, e: &Edges<T>, write: impl Fn(&mut Self, &T)) {
        write(self, &e.top);
        write(self, &e.right);
        write(self, &e.bottom);
        write(self, &e.left);
    }
    pub(super) fn shadow(&mut self, s: &CssShadow) {
        self.f64(s.x);
        self.f64(s.y);
        self.f64(s.blur);
        self.f64(s.spread);
        self.rgba(&s.color);
        self.bool(s.inset);
    }
    pub(super) fn shadows(&mut self, v: &[CssShadow]) {
        self.u32(v.len() as u32);
        for s in v {
            self.shadow(s);
        }
    }
    pub(super) fn filters(&mut self, v: &[CssFilterOp]) {
        self.u32(v.len() as u32);
        for f in v {
            match f {
                CssFilterOp::Blur(x) => (self.u8(0), self.f64(*x)).1,
                CssFilterOp::Brightness(x) => (self.u8(1), self.f64(*x)).1,
                CssFilterOp::Contrast(x) => (self.u8(2), self.f64(*x)).1,
                CssFilterOp::Grayscale(x) => (self.u8(3), self.f64(*x)).1,
                CssFilterOp::Opacity(x) => (self.u8(4), self.f64(*x)).1,
                CssFilterOp::Saturate(x) => (self.u8(5), self.f64(*x)).1,
                CssFilterOp::DropShadow(s) => (self.u8(6), self.shadow(s)).1,
                CssFilterOp::Unsupported => self.u8(7),
            }
        }
    }
    pub(super) fn stops(&mut self, v: &[GradientStop]) {
        self.u32(v.len() as u32);
        for s in v {
            self.rgba(&s.color);
            self.optional(&s.position, |w, p| w.length(p));
        }
    }
    pub(super) fn radial(&mut self, g: &RadialGradient) {
        self.u8(if g.shape == RadialShape::Circle { 0 } else { 1 });
        match g.size {
            RadialSize::ClosestSide => self.u8(0),
            RadialSize::FarthestSide => self.u8(1),
            RadialSize::ClosestCorner => self.u8(2),
            RadialSize::FarthestCorner => self.u8(3),
            RadialSize::Explicit(x, y) => {
                self.u8(4);
                self.length(&x);
                self.length(&y);
            }
        }
        self.length(&g.center.0);
        self.length(&g.center.1);
        self.stops(&g.stops);
    }
    pub(super) fn corners<T>(&mut self, c: &Corners<T>, write: impl Fn(&mut Self, &T)) {
        write(self, &c.top_left);
        write(self, &c.top_right);
        write(self, &c.bottom_right);
        write(self, &c.bottom_left);
    }
    pub(super) fn grid_line(&mut self, l: &CssGridLine) {
        match l {
            CssGridLine::Auto => self.u8(0),
            CssGridLine::Line(n) => {
                self.u8(1);
                self.int(*n);
            }
            CssGridLine::Span(n) => {
                self.u8(2);
                self.int(*n);
            }
            CssGridLine::Named(name, n) => {
                self.u8(3);
                self.string(name);
                self.int(*n);
            }
            CssGridLine::NamedSpan(name, n) => {
                self.u8(4);
                self.string(name);
                self.int(*n);
            }
        }
    }
    pub(super) fn tracks(&mut self, ts: &[GridTrack]) {
        self.u32(ts.len() as u32);
        for t in ts {
            self.track(t);
        }
    }
    fn track(&mut self, t: &GridTrack) {
        match t {
            GridTrack::Length(l) => {
                self.u8(0);
                self.length(l);
            }
            GridTrack::Fr(v) => {
                self.u8(1);
                self.f64(*v);
            }
            GridTrack::Auto => self.u8(2),
            GridTrack::MinContent => self.u8(3),
            GridTrack::MaxContent => self.u8(4),
            GridTrack::Minmax(a, b) => {
                self.u8(5);
                self.track(a);
                self.track(b);
            }
            GridTrack::FitContent(l) => {
                self.u8(6);
                self.length(l);
            }
            GridTrack::RepeatCount(n, ts) => {
                self.u8(7);
                self.int(*n);
                self.tracks(ts);
            }
            GridTrack::RepeatAutoFill(ts) => {
                self.u8(8);
                self.tracks(ts);
            }
            GridTrack::RepeatAutoFit(ts) => {
                self.u8(9);
                self.tracks(ts);
            }
            GridTrack::LineNames(names) => {
                self.u8(10);
                self.strings(names);
            }
        }
    }
    pub(super) fn strings(&mut self, v: &[String]) {
        self.u32(v.len() as u32);
        for s in v {
            self.string(s);
        }
    }
    pub(super) fn areas(&mut self, a: &CssGridAreas) {
        self.u32(u32::from(a.rows));
        self.u32(u32::from(a.columns));
        self.u32(a.areas.len() as u32);
        for x in &a.areas {
            self.string(&x.name);
            for v in [x.row_start, x.row_end, x.column_start, x.column_end] {
                self.u32(u32::from(v));
            }
        }
    }
    pub(super) fn dictionary(&mut self, d: &HashMap<String, String>) {
        self.u32(d.len() as u32);
        let mut keys: Vec<&String> = d.keys().collect();
        keys.sort();
        for k in keys {
            self.string(k);
            self.string(&d[k]);
        }
    }
    /// Swift writes `(try? encoder.encode(v)) ?? Data()`: a failed encode is an empty string.
    pub(super) fn json(&mut self, v: &Json) {
        let s = v.encode_sorted().unwrap_or_default();
        self.string(&s);
    }
}

pub struct StyleBinaryReader<'a> {
    bytes: &'a [u8],
    pub offset: usize,
}

impl<'a> StyleBinaryReader<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        StyleBinaryReader { bytes, offset: 0 }
    }
    pub fn with_offset(bytes: &'a [u8], offset: usize) -> Self {
        StyleBinaryReader { bytes, offset }
    }
    pub(super) fn remaining(&self) -> usize {
        self.bytes.len().saturating_sub(self.offset)
    }
    #[inline]
    fn take(&mut self, n: usize) -> Result<&'a [u8], StyleBinaryError> {
        if self.offset.checked_add(n).is_none_or(|e| e > self.bytes.len()) {
            return Err(StyleBinaryError::Truncated);
        }
        let s = &self.bytes[self.offset..self.offset + n];
        self.offset += n;
        Ok(s)
    }
    pub fn u8(&mut self) -> Result<u8, StyleBinaryError> {
        Ok(self.take(1)?[0])
    }
    pub fn u32(&mut self) -> Result<u32, StyleBinaryError> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    pub fn f64(&mut self) -> Result<f64, StyleBinaryError> {
        Ok(f64::from_bits(u64::from_le_bytes(self.take(8)?.try_into().unwrap())))
    }
    pub fn int(&mut self) -> Result<i64, StyleBinaryError> {
        Ok(i64::from_le_bytes(self.take(8)?.try_into().unwrap()))
    }
    pub fn bool(&mut self) -> Result<bool, StyleBinaryError> {
        Ok(self.u8()? != 0)
    }
    pub fn string(&mut self) -> Result<String, StyleBinaryError> {
        let n = self.u32()? as usize;
        let b = self.take(n)?;
        Ok(crate::text::decode(b))
    }
    pub(super) fn raw<T>(&mut self, from: impl Fn(&str) -> Option<T>) -> Result<T, StyleBinaryError> {
        let s = self.string()?;
        from(&s).ok_or(StyleBinaryError::BadKeyword(s))
    }
    pub(super) fn optional<T>(
        &mut self,
        read: impl FnOnce(&mut Self) -> Result<T, StyleBinaryError>,
    ) -> Result<Option<T>, StyleBinaryError> {
        if self.u8()? == 0 { Ok(None) } else { read(self).map(Some) }
    }
    pub fn rgba(&mut self) -> Result<Rgba, StyleBinaryError> {
        Ok(Rgba { r: self.f64()?, g: self.f64()?, b: self.f64()?, a: self.f64()? })
    }
    pub(super) fn length(&mut self) -> Result<Length, StyleBinaryError> {
        match self.u8()? {
            0 => Ok(Length::Px(self.f64()?)),
            1 => Ok(Length::Percent(self.f64()?)),
            2 => Ok(Length::Auto),
            3 => Ok(Length::None),
            4 => Ok(Length::Calc { px: self.f64()?, percent: self.f64()? }),
            5 => Ok(Length::Math(MathId::intern(self.math_expr(0)?))),
            t => Err(StyleBinaryError::BadValue(t)),
        }
    }
    fn math_expr(&mut self, depth: usize) -> Result<MathExpr, StyleBinaryError> {
        if depth > MAX_MATH_DEPTH {
            return Err(StyleBinaryError::BadValue(5));
        }
        match self.u8()? {
            0 => {
                let px = self.f64()?;
                let percent = self.f64()?;
                if !px.is_finite() || !percent.is_finite() {
                    return Err(StyleBinaryError::BadValue(5));
                }
                Ok(MathExpr::linear(px, percent))
            }
            1 => Ok(MathExpr::Add(Box::new(self.math_expr(depth + 1)?), Box::new(self.math_expr(depth + 1)?))),
            2 => {
                let k = self.f64()?;
                if !k.is_finite() {
                    return Err(StyleBinaryError::BadValue(5));
                }
                Ok(MathExpr::Scale(k, Box::new(self.math_expr(depth + 1)?)))
            }
            tag @ (3 | 4) => {
                let n = self.u32()? as usize;
                if n == 0 {
                    return Err(StyleBinaryError::BadValue(tag));
                }
                if n > self.remaining() {
                    return Err(StyleBinaryError::Truncated);
                }
                let mut args = Vec::with_capacity(n);
                for _ in 0..n {
                    args.push(self.math_expr(depth + 1)?);
                }
                Ok(if tag == 3 { MathExpr::Min(args) } else { MathExpr::Max(args) })
            }
            5 => Ok(MathExpr::Clamp(
                Box::new(self.math_expr(depth + 1)?),
                Box::new(self.math_expr(depth + 1)?),
                Box::new(self.math_expr(depth + 1)?),
            )),
            t => Err(StyleBinaryError::BadValue(t)),
        }
    }
    pub(super) fn shadow(&mut self) -> Result<CssShadow, StyleBinaryError> {
        Ok(CssShadow { x: self.f64()?, y: self.f64()?, blur: self.f64()?, spread: self.f64()?, color: self.rgba()?, inset: self.bool()? })
    }
    pub(super) fn shadows(&mut self) -> Result<Vec<CssShadow>, StyleBinaryError> {
        let n = self.u32()? as usize;
        if n > self.remaining() {
            return Err(StyleBinaryError::Truncated);
        }
        (0..n).map(|_| self.shadow()).collect()
    }
    pub(super) fn filters(&mut self, field_id: u8) -> Result<Vec<CssFilterOp>, StyleBinaryError> {
        let n = self.u32()? as usize;
        let mut v = Vec::with_capacity(n.min(16));
        for _ in 0..n {
            v.push(match self.u8()? {
                0 => CssFilterOp::Blur(self.f64()?),
                1 => CssFilterOp::Brightness(self.f64()?),
                2 => CssFilterOp::Contrast(self.f64()?),
                3 => CssFilterOp::Grayscale(self.f64()?),
                4 => CssFilterOp::Opacity(self.f64()?),
                5 => CssFilterOp::Saturate(self.f64()?),
                6 => CssFilterOp::DropShadow(self.shadow()?),
                7 => CssFilterOp::Unsupported,
                _ => return Err(StyleBinaryError::BadValue(field_id)),
            });
        }
        Ok(v)
    }
    pub(super) fn stops(&mut self) -> Result<Vec<GradientStop>, StyleBinaryError> {
        let n = self.u32()? as usize;
        if n > self.remaining() {
            return Err(StyleBinaryError::Truncated);
        }
        (0..n).map(|_| Ok(GradientStop { color: self.rgba()?, position: self.optional(|r| r.length())? })).collect()
    }
    pub(super) fn radial(&mut self) -> Result<RadialGradient, StyleBinaryError> {
        let shape = match self.u8()? {
            0 => RadialShape::Circle,
            1 => RadialShape::Ellipse,
            _ => return Err(StyleBinaryError::BadValue(98)),
        };
        let size = match self.u8()? {
            0 => RadialSize::ClosestSide,
            1 => RadialSize::FarthestSide,
            2 => RadialSize::ClosestCorner,
            3 => RadialSize::FarthestCorner,
            4 => RadialSize::Explicit(self.length()?, self.length()?),
            _ => return Err(StyleBinaryError::BadValue(98)),
        };
        let center = (self.length()?, self.length()?);
        Ok(RadialGradient { shape, size, center, stops: self.stops()? })
    }
    pub(super) fn edges<T>(&mut self, read: impl Fn(&mut Self) -> Result<T, StyleBinaryError>) -> Result<Edges<T>, StyleBinaryError> {
        Ok(Edges { top: read(self)?, right: read(self)?, bottom: read(self)?, left: read(self)? })
    }
    pub(super) fn corners<T>(
        &mut self,
        read: impl Fn(&mut Self) -> Result<T, StyleBinaryError>,
    ) -> Result<Corners<T>, StyleBinaryError> {
        Ok(Corners { top_left: read(self)?, top_right: read(self)?, bottom_right: read(self)?, bottom_left: read(self)? })
    }
    pub(super) fn grid_line(&mut self) -> Result<CssGridLine, StyleBinaryError> {
        match self.u8()? {
            0 => Ok(CssGridLine::Auto),
            1 => Ok(CssGridLine::Line(self.int()?)),
            2 => Ok(CssGridLine::Span(self.int()?)),
            3 => Ok(CssGridLine::Named(self.string()?, self.int()?)),
            4 => Ok(CssGridLine::NamedSpan(self.string()?, self.int()?)),
            t => Err(StyleBinaryError::BadValue(t)),
        }
    }
    pub(super) fn tracks(&mut self) -> Result<Vec<GridTrack>, StyleBinaryError> {
        let n = self.u32()? as usize;
        if n > self.remaining() {
            return Err(StyleBinaryError::Truncated);
        }
        let mut out = Vec::with_capacity(n);
        for _ in 0..n {
            out.push(self.track()?);
        }
        Ok(out)
    }
    fn track(&mut self) -> Result<GridTrack, StyleBinaryError> {
        match self.u8()? {
            0 => Ok(GridTrack::Length(self.length()?)),
            1 => Ok(GridTrack::Fr(self.f64()?)),
            2 => Ok(GridTrack::Auto),
            3 => Ok(GridTrack::MinContent),
            4 => Ok(GridTrack::MaxContent),
            5 => Ok(GridTrack::Minmax(Box::new(self.track()?), Box::new(self.track()?))),
            6 => Ok(GridTrack::FitContent(self.length()?)),
            7 => Ok(GridTrack::RepeatCount(self.int()?, self.tracks()?)),
            8 => Ok(GridTrack::RepeatAutoFill(self.tracks()?)),
            9 => Ok(GridTrack::RepeatAutoFit(self.tracks()?)),
            10 => Ok(GridTrack::LineNames(self.strings()?)),
            t => Err(StyleBinaryError::BadValue(t)),
        }
    }
    pub(super) fn strings(&mut self) -> Result<Vec<String>, StyleBinaryError> {
        let n = self.u32()? as usize;
        if n > self.remaining() {
            return Err(StyleBinaryError::Truncated);
        }
        (0..n).map(|_| self.string()).collect()
    }
    fn u16(&mut self) -> Result<u16, StyleBinaryError> {
        u16::try_from(self.u32()?).map_err(|_| StyleBinaryError::BadValue(83))
    }
    pub(super) fn areas(&mut self) -> Result<CssGridAreas, StyleBinaryError> {
        let rows = self.u16()?;
        let columns = self.u16()?;
        let n = self.u32()? as usize;
        if n > self.remaining() {
            return Err(StyleBinaryError::Truncated);
        }
        let mut areas = Vec::with_capacity(n);
        for _ in 0..n {
            areas.push(CssGridArea {
                name: self.string()?,
                row_start: self.u16()?,
                row_end: self.u16()?,
                column_start: self.u16()?,
                column_end: self.u16()?,
            });
        }
        Ok(CssGridAreas { rows, columns, areas })
    }
    pub(super) fn dictionary(&mut self) -> Result<HashMap<String, String>, StyleBinaryError> {
        let n = self.u32()? as usize;
        if n > self.remaining() {
            return Err(StyleBinaryError::Truncated);
        }
        let mut d = HashMap::with_capacity(n);
        for _ in 0..n {
            let k = self.string()?;
            let v = self.string()?;
            d.insert(k, v);
        }
        Ok(d)
    }
    pub(super) fn json<T>(&mut self, id: u8, decode: impl FnOnce(&Json) -> Option<T>) -> Result<T, StyleBinaryError> {
        let s = self.string()?;
        json::parse(&s).as_ref().and_then(decode).ok_or(StyleBinaryError::BadJson(id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primitive_and_length_round_trips() {
        let mut w = StyleBinaryWriter::new();
        w.u8(42);
        w.u32(0xDEAD_BEEF);
        w.f64(-12.5);
        w.int(-999_999);
        w.bool(true);
        w.bool(false);
        w.string("hello");
        w.rgba(&Rgba { r: 0.1, g: 0.2, b: 0.3, a: 0.4 });
        let lengths = [
            Length::Px(12.5),
            Length::Percent(50.0),
            Length::Auto,
            Length::None,
            Length::Calc { px: 10.0, percent: 25.0 },
        ];
        for l in &lengths {
            w.length(l);
        }

        let mut r = StyleBinaryReader::new(&w.bytes);
        assert_eq!(r.u8().unwrap(), 42);
        assert_eq!(r.u32().unwrap(), 0xDEAD_BEEF);
        assert_eq!(r.f64().unwrap(), -12.5);
        assert_eq!(r.int().unwrap(), -999_999);
        assert!(r.bool().unwrap());
        assert!(!r.bool().unwrap());
        assert_eq!(r.string().unwrap(), "hello");
        assert_eq!(r.rgba().unwrap(), Rgba { r: 0.1, g: 0.2, b: 0.3, a: 0.4 });
        for expected in lengths {
            assert_eq!(r.length().unwrap(), expected);
        }
        assert_eq!(r.remaining(), 0);
        assert_eq!(r.u8(), Err(StyleBinaryError::Truncated));
    }

    #[test]
    fn tracks_lines_and_filters_round_trip() {
        let tracks = vec![
            GridTrack::LineNames(vec!["start".into()]),
            GridTrack::Minmax(Box::new(GridTrack::MinContent), Box::new(GridTrack::Fr(1.0))),
            GridTrack::RepeatAutoFill(vec![GridTrack::FitContent(Length::Px(120.0))]),
            GridTrack::RepeatCount(3, vec![GridTrack::Auto, GridTrack::MaxContent]),
            GridTrack::RepeatAutoFit(vec![GridTrack::Length(Length::Percent(25.0))]),
        ];
        let filters = vec![
            CssFilterOp::Blur(4.0),
            CssFilterOp::Brightness(1.2),
            CssFilterOp::Contrast(0.8),
            CssFilterOp::Grayscale(1.0),
            CssFilterOp::Opacity(0.5),
            CssFilterOp::Saturate(1.5),
            CssFilterOp::DropShadow(CssShadow {
                x: 1.0,
                y: 2.0,
                blur: 3.0,
                spread: 0.0,
                color: Rgba::BLACK,
                inset: false,
            }),
            CssFilterOp::Unsupported,
        ];
        let mut w = StyleBinaryWriter::new();
        w.tracks(&tracks);
        w.filters(&filters);
        w.grid_line(&CssGridLine::NamedSpan("col".into(), 2));

        let mut r = StyleBinaryReader::new(&w.bytes);
        assert_eq!(r.tracks().unwrap(), tracks);
        assert_eq!(r.filters(106).unwrap(), filters);
        assert_eq!(r.grid_line().unwrap(), CssGridLine::NamedSpan("col".into(), 2));
    }

    #[test]
    fn dictionary_is_sorted_deterministically_and_bad_tags_error() {
        let mut d1 = HashMap::new();
        d1.insert("z".into(), "1".into());
        d1.insert("a".into(), "2".into());
        let mut d2 = HashMap::new();
        d2.insert("a".into(), "2".into());
        d2.insert("z".into(), "1".into());

        let mut w1 = StyleBinaryWriter::new();
        let mut w2 = StyleBinaryWriter::new();
        w1.dictionary(&d1);
        w2.dictionary(&d2);
        assert_eq!(w1.bytes, w2.bytes);
        assert_eq!(StyleBinaryReader::new(&w1.bytes).dictionary().unwrap(), d1);

        // Oversized count rejected without OOM.
        let mut bad = StyleBinaryWriter::new();
        bad.u32(999_999);
        assert_eq!(StyleBinaryReader::new(&bad.bytes).strings(), Err(StyleBinaryError::Truncated));

        // Bad length tag.
        assert_eq!(StyleBinaryReader::new(&[99]).length(), Err(StyleBinaryError::BadValue(99)));
        // Bad filter tag carries field_id.
        let mut bad_filter = StyleBinaryWriter::new();
        bad_filter.u32(1);
        bad_filter.u8(99);
        assert_eq!(StyleBinaryReader::new(&bad_filter.bytes).filters(132), Err(StyleBinaryError::BadValue(132)));
    }
}
