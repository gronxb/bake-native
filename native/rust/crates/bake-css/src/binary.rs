//! Compact binary form of `ComputedStyle` (port of `Model/StyleBinary.swift`).
//!
//! Only the fields that differ from `ComputedStyle::default()` are written, each as
//! `field id u8` + value, ended by 0xFF. Byte-identical to the Swift encoder (the motion and
//! gradient fields are JSON strings in Swift `JSONEncoder` `.sortedKeys` form).
//!
//! Field ids are stable: append new fields with new ids, never renumber. Changing how an existing
//! field is encoded requires bumping [`BINARY_VERSION`] (snapshots record it).

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, OnceLock};

use crate::computed::ComputedStyle;
use crate::effects::{CssFilterOp, CssShadow};
use crate::gradients::{GradientDirection, GradientStop, LinearGradient};
use crate::json::{self, Json};
use crate::motion::{AnimationSpec, KeyframeValues, TimingFunction, TransformOp, TransitionSpec};
use crate::types::*;

/// 2: `appearance` (72) and `nativeAppearance` (73).
/// (Grid layout added grid line names, track tag 10 and grid line tags 3 / 4, and
/// `grid-template-areas`, field 83; `font_smoothing` is 84; then `grid-auto-rows` /
/// `-columns` / `-flow`, fields 85-87; the CSS c1 fields 88-97 and the paint effects 98-106; image
/// fields 107-111; `touch-action` 112; `translate` / `rotate` / `scale` 113; `isolation` 114;
/// anchor positioning 115-118; `direction` 119, `unicode-bidi` 120, `background-clip` 121,
/// `border-collapse` 122, `caption-side` 123, `field-sizing` 124, `container-type` 125, `container-name` 126:
/// new tags only, existing encodings unchanged.)
pub const BINARY_VERSION: u16 = 2;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StyleBinaryError {
    Truncated,
    UnknownField(u8),
    BadValue(u8),
    BadKeyword(String),
    /// A JSON-encoded field (transform, transitions, animations, gradient) did not decode.
    BadJson(u8),
}

impl fmt::Display for StyleBinaryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StyleBinaryError::Truncated => write!(f, "style table truncated"),
            StyleBinaryError::UnknownField(id) => write!(f, "unknown style field {id}"),
            StyleBinaryError::BadValue(id) => write!(f, "bad value for style field {id}"),
            StyleBinaryError::BadKeyword(s) => write!(f, "unknown CSS keyword {s}"),
            StyleBinaryError::BadJson(id) => write!(f, "bad JSON for style field {id}"),
        }
    }
}

impl std::error::Error for StyleBinaryError {}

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
    fn optional<T>(&mut self, v: &Option<T>, write: impl FnOnce(&mut Self, &T)) {
        match v {
            Some(v) => {
                self.u8(1);
                write(self, v);
            }
            None => self.u8(0),
        }
    }
    fn length(&mut self, l: &Length) {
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
        }
    }
    fn edges<T>(&mut self, e: &Edges<T>, write: impl Fn(&mut Self, &T)) {
        write(self, &e.top);
        write(self, &e.right);
        write(self, &e.bottom);
        write(self, &e.left);
    }
    fn shadow(&mut self, s: &CssShadow) {
        self.f64(s.x);
        self.f64(s.y);
        self.f64(s.blur);
        self.f64(s.spread);
        self.rgba(&s.color);
        self.bool(s.inset);
    }
    fn shadows(&mut self, v: &[CssShadow]) {
        self.u32(v.len() as u32);
        for s in v {
            self.shadow(s);
        }
    }
    fn stops(&mut self, v: &[GradientStop]) {
        self.u32(v.len() as u32);
        for s in v {
            self.rgba(&s.color);
            self.optional(&s.position, |w, p| w.length(p));
        }
    }
    fn radial(&mut self, g: &RadialGradient) {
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
    fn corners<T>(&mut self, c: &Corners<T>, write: impl Fn(&mut Self, &T)) {
        write(self, &c.top_left);
        write(self, &c.top_right);
        write(self, &c.bottom_right);
        write(self, &c.bottom_left);
    }
    fn grid_line(&mut self, l: &CssGridLine) {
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
    fn tracks(&mut self, ts: &[GridTrack]) {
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
    fn strings(&mut self, v: &[String]) {
        self.u32(v.len() as u32);
        for s in v {
            self.string(s);
        }
    }
    fn areas(&mut self, a: &CssGridAreas) {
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
    fn dictionary(&mut self, d: &HashMap<String, String>) {
        self.u32(d.len() as u32);
        let mut keys: Vec<&String> = d.keys().collect();
        keys.sort();
        for k in keys {
            self.string(k);
            self.string(&d[k]);
        }
    }
    /// Swift writes `(try? encoder.encode(v)) ?? Data()`: a failed encode is an empty string.
    fn json(&mut self, v: &Json) {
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
    fn remaining(&self) -> usize {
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
    fn raw<T>(&mut self, from: impl Fn(&str) -> Option<T>) -> Result<T, StyleBinaryError> {
        let s = self.string()?;
        from(&s).ok_or(StyleBinaryError::BadKeyword(s))
    }
    fn optional<T>(
        &mut self,
        read: impl FnOnce(&mut Self) -> Result<T, StyleBinaryError>,
    ) -> Result<Option<T>, StyleBinaryError> {
        if self.u8()? == 0 { Ok(None) } else { read(self).map(Some) }
    }
    pub fn rgba(&mut self) -> Result<Rgba, StyleBinaryError> {
        Ok(Rgba { r: self.f64()?, g: self.f64()?, b: self.f64()?, a: self.f64()? })
    }
    fn length(&mut self) -> Result<Length, StyleBinaryError> {
        match self.u8()? {
            0 => Ok(Length::Px(self.f64()?)),
            1 => Ok(Length::Percent(self.f64()?)),
            2 => Ok(Length::Auto),
            3 => Ok(Length::None),
            4 => Ok(Length::Calc { px: self.f64()?, percent: self.f64()? }),
            t => Err(StyleBinaryError::BadValue(t)),
        }
    }
    fn shadow(&mut self) -> Result<CssShadow, StyleBinaryError> {
        Ok(CssShadow { x: self.f64()?, y: self.f64()?, blur: self.f64()?, spread: self.f64()?, color: self.rgba()?, inset: self.bool()? })
    }
    fn shadows(&mut self) -> Result<Vec<CssShadow>, StyleBinaryError> {
        let n = self.u32()? as usize;
        if n > self.remaining() {
            return Err(StyleBinaryError::Truncated);
        }
        (0..n).map(|_| self.shadow()).collect()
    }
    fn stops(&mut self) -> Result<Vec<GradientStop>, StyleBinaryError> {
        let n = self.u32()? as usize;
        if n > self.remaining() {
            return Err(StyleBinaryError::Truncated);
        }
        (0..n).map(|_| Ok(GradientStop { color: self.rgba()?, position: self.optional(|r| r.length())? })).collect()
    }
    fn radial(&mut self) -> Result<RadialGradient, StyleBinaryError> {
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
    fn edges<T>(&mut self, read: impl Fn(&mut Self) -> Result<T, StyleBinaryError>) -> Result<Edges<T>, StyleBinaryError> {
        Ok(Edges { top: read(self)?, right: read(self)?, bottom: read(self)?, left: read(self)? })
    }
    fn corners<T>(
        &mut self,
        read: impl Fn(&mut Self) -> Result<T, StyleBinaryError>,
    ) -> Result<Corners<T>, StyleBinaryError> {
        Ok(Corners { top_left: read(self)?, top_right: read(self)?, bottom_right: read(self)?, bottom_left: read(self)? })
    }
    fn grid_line(&mut self) -> Result<CssGridLine, StyleBinaryError> {
        match self.u8()? {
            0 => Ok(CssGridLine::Auto),
            1 => Ok(CssGridLine::Line(self.int()?)),
            2 => Ok(CssGridLine::Span(self.int()?)),
            3 => Ok(CssGridLine::Named(self.string()?, self.int()?)),
            4 => Ok(CssGridLine::NamedSpan(self.string()?, self.int()?)),
            t => Err(StyleBinaryError::BadValue(t)),
        }
    }
    fn tracks(&mut self) -> Result<Vec<GridTrack>, StyleBinaryError> {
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
    fn strings(&mut self) -> Result<Vec<String>, StyleBinaryError> {
        let n = self.u32()? as usize;
        if n > self.remaining() {
            return Err(StyleBinaryError::Truncated);
        }
        (0..n).map(|_| self.string()).collect()
    }
    fn u16(&mut self) -> Result<u16, StyleBinaryError> {
        u16::try_from(self.u32()?).map_err(|_| StyleBinaryError::BadValue(83))
    }
    fn areas(&mut self) -> Result<CssGridAreas, StyleBinaryError> {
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
    fn dictionary(&mut self) -> Result<HashMap<String, String>, StyleBinaryError> {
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
    fn json<T>(&mut self, id: u8, decode: impl FnOnce(&Json) -> Option<T>) -> Result<T, StyleBinaryError> {
        let s = self.string()?;
        json::parse(&s).as_ref().and_then(decode).ok_or(StyleBinaryError::BadJson(id))
    }
}

fn initial() -> &'static ComputedStyle {
    static INITIAL: OnceLock<ComputedStyle> = OnceLock::new();
    INITIAL.get_or_init(ComputedStyle::default)
}

impl ComputedStyle {
    pub const BINARY_VERSION: u16 = BINARY_VERSION;

    pub fn encode_binary(&self, w: &mut StyleBinaryWriter) {
        let d = initial();
        macro_rules! put {
            ($id:expr, $($field:ident).+, |$w:ident, $v:ident| $body:expr) => {
                if self.$($field).+ != d.$($field).+ {
                    w.u8($id);
                    let $w = &mut *w;
                    let $v = &self.$($field).+;
                    $body;
                }
            };
        }
        put!(1, display, |w, v| w.string(v.as_str()));
        put!(2, position, |w, v| w.string(v.as_str()));
        put!(3, top, |w, v| w.length(v));
        put!(4, right, |w, v| w.length(v));
        put!(5, bottom, |w, v| w.length(v));
        put!(6, left, |w, v| w.length(v));
        put!(7, z_index, |w, v| w.optional(v, |w, x| w.int(*x)));
        put!(8, box_sizing, |w, v| w.string(v.as_str()));
        put!(9, width, |w, v| w.length(v));
        put!(10, height, |w, v| w.length(v));
        put!(11, min_width, |w, v| w.length(v));
        put!(12, min_height, |w, v| w.length(v));
        put!(13, max_width, |w, v| w.length(v));
        put!(14, max_height, |w, v| w.length(v));
        put!(15, margin, |w, v| w.edges(v, |w, x| w.length(x)));
        put!(16, padding, |w, v| w.edges(v, |w, x| w.length(x)));
        put!(17, border_width, |w, v| w.edges(v, |w, x| w.f64(*x)));
        put!(18, border_color, |w, v| w.edges(v, |w, x| w.rgba(x)));
        put!(19, border_style, |w, v| w.edges(v, |w, x| w.string(x)));
        put!(20, border_radius, |w, v| w.corners(v, |w, x| w.length(x)));
        put!(21, border_radius_vertical, |w, v| w.corners(v, |w, x| w.length(x)));
        put!(22, overflow_x, |w, v| w.string(v.as_str()));
        put!(23, overflow_y, |w, v| w.string(v.as_str()));
        put!(24, background_color, |w, v| w.optional(v, |w, x| w.rgba(x)));
        put!(25, bg.background_image, |w, v| w.optional(v, |w, x| w.string(x)));
        put!(26, color, |w, v| w.rgba(v));
        put!(27, opacity, |w, v| w.f64(*v));
        put!(28, visibility, |w, v| w.string(v.as_str()));
        put!(29, color_scheme, |w, v| w.u8(if *v == ColorScheme::Dark { 1 } else { 0 }));
        put!(30, font_family, |w, v| {
            w.u32(v.len() as u32);
            for s in v.iter() {
                w.string(s);
            }
        });
        put!(31, font_size, |w, v| w.f64(*v));
        put!(32, font_weight, |w, v| w.int(*v));
        put!(33, italic, |w, v| w.bool(*v));
        put!(34, line_height, |w, v| match *v {
            CssLineHeight::Normal => w.u8(0),
            CssLineHeight::Px(x) => {
                w.u8(1);
                w.f64(x);
            }
            CssLineHeight::Factor(x) => {
                w.u8(2);
                w.f64(x);
            }
        });
        put!(35, letter_spacing, |w, v| w.f64(*v));
        put!(36, text_align, |w, v| w.string(v.as_str()));
        put!(37, text_decoration_underline, |w, v| w.bool(*v));
        put!(38, text_decoration_line_through, |w, v| w.bool(*v));
        put!(39, text_decoration_overline, |w, v| w.bool(*v));
        put!(40, underline_in_effect, |w, v| w.bool(*v));
        put!(41, line_through_in_effect, |w, v| w.bool(*v));
        put!(42, text_transform, |w, v| w.string(v.as_str()));
        put!(43, white_space, |w, v| w.string(v.as_str()));
        put!(44, list_style_type, |w, v| w.string(v));
        put!(45, cursor, |w, v| w.string(v));
        put!(46, flex_direction, |w, v| w.string(v.as_str()));
        put!(47, flex_wrap, |w, v| w.string(v.as_str()));
        put!(48, justify_content, |w, v| w.string(v.as_str()));
        put!(49, align_items, |w, v| w.string(v.as_str()));
        put!(50, align_self, |w, v| w.string(v.as_str()));
        put!(51, align_content, |w, v| w.string(v.as_str()));
        put!(52, justify_items, |w, v| w.string(v.as_str()));
        put!(53, justify_self, |w, v| w.string(v.as_str()));
        put!(54, flex_grow, |w, v| w.f64(*v));
        put!(55, flex_shrink, |w, v| w.f64(*v));
        put!(56, flex_basis, |w, v| match v {
            CssFlexBasis::Content => w.u8(0),
            CssFlexBasis::Length(l) => {
                w.u8(1);
                w.length(l);
            }
        });
        put!(57, order, |w, v| w.int(*v));
        put!(58, row_gap, |w, v| w.length(v));
        put!(59, column_gap, |w, v| w.length(v));
        put!(60, grid.grid_template_columns, |w, v| w.tracks(v));
        put!(61, grid.grid_template_rows, |w, v| w.tracks(v));
        put!(62, grid.grid_column, |w, v| {
            w.grid_line(&v.start);
            w.grid_line(&v.end);
        });
        put!(63, grid.grid_row, |w, v| {
            w.grid_line(&v.start);
            w.grid_line(&v.end);
        });
        put!(64, svg.fill, |w, v| w.optional(v, |w, x| w.rgba(x)));
        put!(65, svg.stroke, |w, v| w.optional(v, |w, x| w.rgba(x)));
        put!(66, svg.stroke_width, |w, v| w.f64(*v));
        put!(67, svg.fill_opacity, |w, v| w.f64(*v));
        put!(68, svg.stroke_opacity, |w, v| w.f64(*v));
        put!(69, custom_properties, |w, v| w.dictionary(v));
        put!(70, declared, |w, v| w.dictionary(&v.to_map()));
        put!(71, font_size_keyword_factor, |w, v| w.optional(v, |w, x| w.f64(*x)));
        put!(72, appearance, |w, v| w.string(v.as_str()));
        put!(73, native_appearance, |w, v| w.bool(*v));
        // Sorted keys: equal gradients must encode to equal bytes (styles are compared and
        // deduplicated by their encoding).
        put!(74, bg.background_gradient, |w, v| w.optional(v, |w, g| w.json(&gradient_json(g))));
        put!(75, transform, |w, v| w.json(&Json::Arr(v.iter().map(transform_json).collect())));
        put!(76, motion.transitions, |w, v| w.json(&Json::Arr(v.iter().map(transition_json).collect())));
        put!(77, motion.animations, |w, v| w.json(&Json::Arr(v.iter().map(animation_json).collect())));
        put!(78, fx.accent_color, |w, v| w.optional(v, |w, x| w.rgba(x)));
        put!(79, font_synthesis_weight, |w, v| w.bool(*v));
        put!(80, font_synthesis_style, |w, v| w.bool(*v));
        put!(81, vertical_align, |w, v| w.string(v.as_str()));
        put!(82, vertical_align_length, |w, v| w.length(v));
        put!(83, grid.grid_template_areas, |w, v| w.optional(v, |w, x| w.areas(x)));
        put!(84, font_smoothing, |w, v| w.string(v.as_str()));
        put!(85, grid.grid_auto_rows, |w, v| w.tracks(v));
        put!(86, grid.grid_auto_columns, |w, v| w.tracks(v));
        put!(87, grid.grid_auto_flow, |w, v| w.string(v.as_str()));
        put!(88, c1.aspect_ratio, |w, v| w.optional(v, |w, x| {
            w.f64(x.ratio);
            w.bool(x.auto);
        }));
        put!(89, c1.text_overflow, |w, v| w.string(v.as_str()));
        put!(90, c1.line_clamp, |w, v| w.optional(v, |w, x| w.u32(*x)));
        put!(91, c1.box_orient_vertical, |w, v| w.bool(*v));
        put!(92, c1.legacy_box, |w, v| w.bool(*v));
        put!(93, c1.word_break, |w, v| w.string(v.as_str()));
        put!(94, c1.overflow_wrap, |w, v| w.string(v.as_str()));
        put!(95, c1.pointer_events, |w, v| w.string(v.as_str()));
        put!(96, c1.user_select, |w, v| w.string(v.as_str()));
        put!(97, c1.content, |w, v| w.optional(v, |w, items| {
            w.u32(items.len() as u32);
            for i in items.iter() {
                match i {
                    ContentItem::Text(t) => {
                        w.u8(0);
                        w.string(t);
                    }
                    ContentItem::Attr(a) => {
                        w.u8(1);
                        w.string(a);
                    }
                }
            }
        }));
        // Paint effects (98-106).
        put!(98, bg.background_radial, |w, v| w.optional(v, |w, g| w.radial(g)));
        put!(99, bg.background_conic, |w, v| w.optional(v, |w, g| {
            w.f64(g.from);
            w.length(&g.center.0);
            w.length(&g.center.1);
            w.stops(&g.stops);
        }));
        put!(100, fx.box_shadow, |w, v| w.shadows(v));
        put!(101, fx.text_shadow, |w, v| w.shadows(v));
        put!(102, fx.outline_style, |w, v| w.string(v.as_str()));
        put!(103, fx.outline_width, |w, v| w.f64(*v));
        put!(104, fx.outline_color, |w, v| w.optional(v, |w, x| w.rgba(x)));
        put!(105, fx.outline_offset, |w, v| w.f64(*v));
        put!(106, fx.filter, |w, v| {
            w.u32(v.len() as u32);
            for f in v {
                match f {
                    CssFilterOp::Blur(x) => (w.u8(0), w.f64(*x)).1,
                    CssFilterOp::Brightness(x) => (w.u8(1), w.f64(*x)).1,
                    CssFilterOp::Contrast(x) => (w.u8(2), w.f64(*x)).1,
                    CssFilterOp::Grayscale(x) => (w.u8(3), w.f64(*x)).1,
                    CssFilterOp::Opacity(x) => (w.u8(4), w.f64(*x)).1,
                    CssFilterOp::Saturate(x) => (w.u8(5), w.f64(*x)).1,
                    CssFilterOp::DropShadow(s) => (w.u8(6), w.shadow(s)).1,
                    CssFilterOp::Unsupported => w.u8(7),
                }
            }
        });
        // Images (fields 107-111).
        put!(107, bg.object_fit, |w, v| w.string(v.as_str()));
        put!(108, bg.object_position, |w, v| {
            w.length(&v.x);
            w.length(&v.y);
        });
        put!(109, bg.background_size, |w, v| match v {
            crate::images::CssBackgroundSize::Cover => w.u8(0),
            crate::images::CssBackgroundSize::Contain => w.u8(1),
            crate::images::CssBackgroundSize::Explicit(a, b) => {
                w.u8(2);
                w.length(a);
                w.length(b);
            }
        });
        put!(110, bg.background_position, |w, v| {
            w.length(&v.x);
            w.length(&v.y);
        });
        put!(111, bg.background_repeat, |w, v| w.u8(u8::from(v.x) | (u8::from(v.y) << 1)));
        put!(112, c1.touch_action, |w, v| w.string(v.as_str()));
        put!(113, motion.individual_transforms, |w, v| {
            let slots = v.prefix();
            let set = [v.translate.is_some(), v.rotate.is_some(), v.scale.is_some()];
            w.json(&Json::Arr((0..3).map(|i| if set[i] { transform_json(&slots[i]) } else { Json::Null }).collect()))
        });
        put!(114, c1.isolation, |w, v| w.string(v.as_str()));
        put!(115, c1.anchors, |w, v| w.string(&v.as_ref().map(|a| a.encode()).unwrap_or_default()));
        put!(116, c1.anchor_name, |w, v| w.strings(v));
        put!(117, c1.position_anchor, |w, v| w.string(v.as_deref().unwrap_or("")));
        put!(118, c1.position_try, |w, v| w.string(&crate::anchor::try_fallbacks_string(v)));
        put!(119, direction, |w, v| w.string(v.as_str()));
        put!(120, unicode_bidi, |w, v| w.string(v.as_str()));
        put!(121, bg.background_clip, |w, v| w.string(v.as_str()));
        put!(122, c1.border_collapse, |w, v| w.string(v.as_str()));
        put!(123, c1.caption_side, |w, v| w.string(v.as_str()));
        put!(124, c1.field_sizing, |w, v| w.string(v.as_str()));
        put!(125, c1.container_type, |w, v| w.string(v.as_str()));
        put!(126, c1.container_name, |w, v| w.string(&v.join(" ")));
        put!(127, c1.scroll_margin, |w, v| w.edges(v, |w, x| w.length(x)));
        put!(128, c1.scroll_padding, |w, v| w.edges(v, |w, x| w.length(x)));
        put!(129, c1.tab_size, |w, v| w.u8(*v));
        put!(130, c1.clip_path_empty, |w, v| w.u8(u8::from(*v)));
        put!(131, c1.text_wrap, |w, v| w.string(v.as_str()));
        put!(132, fx.backdrop_filter, |w, v| {
            w.u32(v.len() as u32);
            for f in v {
                match f {
                    CssFilterOp::Blur(x) => (w.u8(0), w.f64(*x)).1,
                    CssFilterOp::Brightness(x) => (w.u8(1), w.f64(*x)).1,
                    CssFilterOp::Contrast(x) => (w.u8(2), w.f64(*x)).1,
                    CssFilterOp::Grayscale(x) => (w.u8(3), w.f64(*x)).1,
                    CssFilterOp::Opacity(x) => (w.u8(4), w.f64(*x)).1,
                    CssFilterOp::Saturate(x) => (w.u8(5), w.f64(*x)).1,
                    CssFilterOp::DropShadow(s) => (w.u8(6), w.shadow(s)).1,
                    CssFilterOp::Unsupported => w.u8(7),
                }
            }
        });
        w.u8(0xFF);
    }

    /// Convenience: the encoded bytes.
    pub fn to_binary(&self) -> Vec<u8> {
        let mut w = StyleBinaryWriter::new();
        self.encode_binary(&mut w);
        w.bytes
    }

    pub fn decode_binary(r: &mut StyleBinaryReader<'_>) -> Result<ComputedStyle, StyleBinaryError> {
        let mut s = ComputedStyle::default();
        loop {
            let id = r.u8()?;
            match id {
                0xFF => return Ok(s),
                1 => s.display = r.raw(CssDisplay::from_keyword)?,
                2 => s.position = r.raw(CssPosition::from_keyword)?,
                3 => s.top = r.length()?,
                4 => s.right = r.length()?,
                5 => s.bottom = r.length()?,
                6 => s.left = r.length()?,
                7 => s.z_index = r.optional(|r| r.int())?,
                8 => s.box_sizing = r.raw(CssBoxSizing::from_keyword)?,
                9 => s.width = r.length()?,
                10 => s.height = r.length()?,
                11 => s.min_width = r.length()?,
                12 => s.min_height = r.length()?,
                13 => s.max_width = r.length()?,
                14 => s.max_height = r.length()?,
                15 => s.margin = r.edges(|r| r.length())?,
                16 => s.padding = r.edges(|r| r.length())?,
                17 => s.border_width = r.edges(|r| r.f64())?,
                18 => s.border_color = r.edges(|r| r.rgba())?,
                19 => s.border_style = r.edges(|r| r.string())?,
                20 => s.border_radius = r.corners(|r| r.length())?,
                21 => s.border_radius_vertical = r.corners(|r| r.length())?,
                22 => s.overflow_x = r.raw(CssOverflow::from_keyword)?,
                23 => s.overflow_y = r.raw(CssOverflow::from_keyword)?,
                24 => s.background_color = r.optional(|r| r.rgba())?,
                25 => crate::rare_set!(s.bg, background_image, r.optional(|r| r.string())?),
                26 => s.color = r.rgba()?,
                27 => s.opacity = r.f64()?,
                28 => s.visibility = r.raw(CssVisibility::from_keyword)?,
                29 => s.color_scheme = if r.u8()? == 1 { ColorScheme::Dark } else { ColorScheme::Light },
                30 => {
                    let n = r.u32()? as usize;
                    if n > r.remaining() {
                        return Err(StyleBinaryError::Truncated);
                    }
                    let mut v = Vec::with_capacity(n);
                    for _ in 0..n {
                        v.push(r.string()?);
                    }
                    s.font_family = Arc::new(v);
                }
                31 => s.font_size = r.f64()?,
                32 => s.font_weight = r.int()?,
                33 => s.italic = r.bool()?,
                34 => {
                    s.line_height = match r.u8()? {
                        0 => CssLineHeight::Normal,
                        1 => CssLineHeight::Px(r.f64()?),
                        2 => CssLineHeight::Factor(r.f64()?),
                        _ => return Err(StyleBinaryError::BadValue(id)),
                    }
                }
                35 => s.letter_spacing = r.f64()?,
                36 => s.text_align = r.raw(CssTextAlign::from_keyword)?,
                37 => s.text_decoration_underline = r.bool()?,
                38 => s.text_decoration_line_through = r.bool()?,
                39 => s.text_decoration_overline = r.bool()?,
                40 => s.underline_in_effect = r.bool()?,
                41 => s.line_through_in_effect = r.bool()?,
                42 => s.text_transform = r.raw(CssTextTransform::from_keyword)?,
                43 => s.white_space = r.raw(CssWhiteSpace::from_keyword)?,
                44 => s.list_style_type = r.string()?,
                45 => s.cursor = r.string()?,
                46 => s.flex_direction = r.raw(CssFlexDirection::from_keyword)?,
                47 => s.flex_wrap = r.raw(CssFlexWrap::from_keyword)?,
                48 => s.justify_content = r.raw(CssAlign::from_keyword)?,
                49 => s.align_items = r.raw(CssAlign::from_keyword)?,
                50 => s.align_self = r.raw(CssAlign::from_keyword)?,
                51 => s.align_content = r.raw(CssAlign::from_keyword)?,
                52 => s.justify_items = r.raw(CssAlign::from_keyword)?,
                53 => s.justify_self = r.raw(CssAlign::from_keyword)?,
                54 => s.flex_grow = r.f64()?,
                55 => s.flex_shrink = r.f64()?,
                56 => s.flex_basis = if r.u8()? == 0 { CssFlexBasis::Content } else { CssFlexBasis::Length(r.length()?) },
                57 => s.order = r.int()?,
                58 => s.row_gap = r.length()?,
                59 => s.column_gap = r.length()?,
                60 => crate::rare_set!(s.grid, grid_template_columns, r.tracks()?),
                61 => crate::rare_set!(s.grid, grid_template_rows, r.tracks()?),
                62 => {
                    let start = r.grid_line()?;
                    crate::rare_set!(s.grid, grid_column, CssGridPlacement { start, end: r.grid_line()? });
                }
                63 => {
                    let start = r.grid_line()?;
                    crate::rare_set!(s.grid, grid_row, CssGridPlacement { start, end: r.grid_line()? });
                }
                64 => crate::rare_set!(s.svg, fill, r.optional(|r| r.rgba())?),
                65 => crate::rare_set!(s.svg, stroke, r.optional(|r| r.rgba())?),
                66 => crate::rare_set!(s.svg, stroke_width, r.f64()?),
                67 => crate::rare_set!(s.svg, fill_opacity, r.f64()?),
                68 => crate::rare_set!(s.svg, stroke_opacity, r.f64()?),
                69 => s.custom_properties = Arc::new(r.dictionary()?),
                70 => s.declared = r.dictionary()?.into(),
                71 => s.font_size_keyword_factor = r.optional(|r| r.f64())?,
                72 => s.appearance = r.raw(CssAppearance::from_keyword)?,
                73 => s.native_appearance = r.bool()?,
                75 => s.transform = r.json(id, |j| j.as_array()?.iter().map(transform_from).collect())?,
                76 => crate::rare_set!(s.motion, transitions, r.json(id, |j| j.as_array()?.iter().map(transition_from).collect())?),
                77 => crate::rare_set!(s.motion, animations, r.json(id, |j| j.as_array()?.iter().map(animation_from).collect())?),
                74 => crate::rare_set!(s.bg, background_gradient, r.optional(|r| r.json(id, gradient_from))?),
                78 => crate::rare_set!(s.fx, accent_color, r.optional(|r| r.rgba())?),
                79 => s.font_synthesis_weight = r.bool()?,
                80 => s.font_synthesis_style = r.bool()?,
                81 => s.vertical_align = r.raw(CssVerticalAlign::from_keyword)?,
                82 => s.vertical_align_length = r.length()?,
                83 => crate::rare_set!(s.grid, grid_template_areas, r.optional(|r| r.areas())?.map(Arc::new)),
                84 => s.font_smoothing = r.raw(CssFontSmoothing::from_keyword)?,
                85 => crate::rare_set!(s.grid, grid_auto_rows, r.tracks()?),
                86 => crate::rare_set!(s.grid, grid_auto_columns, r.tracks()?),
                87 => crate::rare_set!(s.grid, grid_auto_flow, r.raw(CssGridAutoFlow::from_keyword)?),
                88 => crate::rare_set!(s.c1, aspect_ratio, r.optional(|r| Ok(CssAspectRatio { ratio: r.f64()?, auto: r.bool()? }))?),
                89 => crate::rare_set!(s.c1, text_overflow, r.raw(CssTextOverflow::from_keyword)?),
                90 => crate::rare_set!(s.c1, line_clamp, r.optional(|r| r.u32())?),
                91 => crate::rare_set!(s.c1, box_orient_vertical, r.bool()?),
                92 => crate::rare_set!(s.c1, legacy_box, r.bool()?),
                93 => crate::rare_set!(s.c1, word_break, r.raw(CssWordBreak::from_keyword)?),
                94 => crate::rare_set!(s.c1, overflow_wrap, r.raw(CssOverflowWrap::from_keyword)?),
                95 => crate::rare_set!(s.c1, pointer_events, r.raw(CssPointerEvents::from_keyword)?),
                96 => crate::rare_set!(s.c1, user_select, r.raw(CssUserSelect::from_keyword)?),
                112 => crate::rare_set!(s.c1, touch_action, r.raw(CssTouchAction::from_keyword)?),
                114 => crate::rare_set!(s.c1, isolation, r.raw(CssIsolation::from_keyword)?),
                115 => {
                    s.c1.write().anchors = r.raw(|t| if t.is_empty() { Some(None) } else { crate::anchor::AnchorRefs::decode(t).map(|a| Some(Arc::new(a))) })?
                }
                116 => crate::rare_set!(s.c1, anchor_name, Arc::new(r.strings()?)),
                117 => crate::rare_set!(s.c1, position_anchor, Some(r.string()?).filter(|t| !t.is_empty())),
                118 => crate::rare_set!(s.c1, position_try, r.raw(crate::anchor::parse_try_fallbacks)?),
                119 => s.direction = r.raw(CssDirection::from_keyword)?,
                120 => s.unicode_bidi = r.raw(CssUnicodeBidi::from_keyword)?,
                121 => crate::rare_set!(s.bg, background_clip, r.raw(CssBackgroundClip::from_keyword)?),
                122 => crate::rare_set!(s.c1, border_collapse, r.raw(CssBorderCollapse::from_keyword)?),
                123 => crate::rare_set!(s.c1, caption_side, r.raw(CssCaptionSide::from_keyword)?),
                124 => crate::rare_set!(s.c1, field_sizing, r.raw(CssFieldSizing::from_keyword)?),
                125 => crate::rare_set!(s.c1, container_type, r.raw(CssContainerType::from_keyword)?),
                126 => {
                    let raw = r.string()?;
                    let names: Vec<String> = raw.split_whitespace().map(str::to_owned).collect();
                    crate::rare_set!(s.c1, container_name, Arc::new(names));
                }
                127 => crate::rare_set!(s.c1, scroll_margin, r.edges(|r| r.length())?),
                128 => crate::rare_set!(s.c1, scroll_padding, r.edges(|r| r.length())?),
                129 => crate::rare_set!(s.c1, tab_size, r.u8()?),
                130 => crate::rare_set!(s.c1, clip_path_empty, r.u8()? != 0),
                131 => crate::rare_set!(s.c1, text_wrap, r.raw(CssTextWrap::from_keyword)?),
                132 => {
                    let n = r.u32()? as usize;
                    let mut v = Vec::with_capacity(n.min(16));
                    for _ in 0..n {
                        v.push(match r.u8()? {
                            0 => CssFilterOp::Blur(r.f64()?),
                            1 => CssFilterOp::Brightness(r.f64()?),
                            2 => CssFilterOp::Contrast(r.f64()?),
                            3 => CssFilterOp::Grayscale(r.f64()?),
                            4 => CssFilterOp::Opacity(r.f64()?),
                            5 => CssFilterOp::Saturate(r.f64()?),
                            6 => CssFilterOp::DropShadow(r.shadow()?),
                            7 => CssFilterOp::Unsupported,
                            _ => return Err(StyleBinaryError::BadValue(132)),
                        });
                    }
                    crate::rare_set!(s.fx, backdrop_filter, v);
                }
                97 => {
                    s.c1.write().content = r.optional(|r| {
                        let n = r.u32()? as usize;
                        let mut items = Vec::with_capacity(n.min(64));
                        for _ in 0..n {
                            let tag = r.u8()?;
                            let v = r.string()?;
                            items.push(match tag {
                                0 => ContentItem::Text(v),
                                1 => ContentItem::Attr(v),
                                _ => return Err(StyleBinaryError::BadValue(97)),
                            });
                        }
                        Ok(Arc::new(items))
                    })?
                }
                98 => crate::rare_set!(s.bg, background_radial, r.optional(|r| r.radial())?),
                99 => {
                    s.bg.write().background_conic = r.optional(|r| {
                        let from = r.f64()?;
                        let center = (r.length()?, r.length()?);
                        Ok(ConicGradient { from, center, stops: r.stops()? })
                    })?
                }
                100 => crate::rare_set!(s.fx, box_shadow, r.shadows()?),
                101 => crate::rare_set!(s.fx, text_shadow, r.shadows()?),
                102 => crate::rare_set!(s.fx, outline_style, r.raw(CssOutlineStyle::from_keyword)?),
                103 => crate::rare_set!(s.fx, outline_width, r.f64()?),
                104 => crate::rare_set!(s.fx, outline_color, r.optional(|r| r.rgba())?),
                105 => crate::rare_set!(s.fx, outline_offset, r.f64()?),
                106 => {
                    let n = r.u32()? as usize;
                    let mut v = Vec::with_capacity(n.min(16));
                    for _ in 0..n {
                        v.push(match r.u8()? {
                            0 => CssFilterOp::Blur(r.f64()?),
                            1 => CssFilterOp::Brightness(r.f64()?),
                            2 => CssFilterOp::Contrast(r.f64()?),
                            3 => CssFilterOp::Grayscale(r.f64()?),
                            4 => CssFilterOp::Opacity(r.f64()?),
                            5 => CssFilterOp::Saturate(r.f64()?),
                            6 => CssFilterOp::DropShadow(r.shadow()?),
                            7 => CssFilterOp::Unsupported,
                            _ => return Err(StyleBinaryError::BadValue(106)),
                        });
                    }
                    crate::rare_set!(s.fx, filter, v);
                }
                107 => crate::rare_set!(s.bg, object_fit, r.raw(crate::images::CssObjectFit::from_keyword)?),
                108 => crate::rare_set!(s.bg, object_position, crate::images::CssImagePosition { x: r.length()?, y: r.length()? }),
                109 => {
                    s.bg.write().background_size = match r.u8()? {
                        0 => crate::images::CssBackgroundSize::Cover,
                        1 => crate::images::CssBackgroundSize::Contain,
                        2 => crate::images::CssBackgroundSize::Explicit(r.length()?, r.length()?),
                        _ => return Err(StyleBinaryError::BadValue(109)),
                    }
                }
                110 => crate::rare_set!(s.bg, background_position, crate::images::CssImagePosition { x: r.length()?, y: r.length()? }),
                111 => {
                    let b = r.u8()?;
                    crate::rare_set!(s.bg, background_repeat, crate::images::CssBackgroundRepeat { x: b & 1 != 0, y: b & 2 != 0 });
                }
                113 => {
                    // After `transform` (75): the composed list already holds the slots.
                    let slots = r.json(id, |j| {
                        let a = j.as_array()?;
                        (a.len() == 3).then_some(())?;
                        a.iter().map(|e| if matches!(e, Json::Null) { Some(None) } else { transform_from(e).map(Some) }).collect::<Option<Vec<_>>>()
                    })?;
                    let mut ind = crate::motion::IndividualTransforms::default();
                    for slot in slots.into_iter().flatten() {
                        match slot {
                            TransformOp::Translate(x, y) => ind.translate = Some((x, y)),
                            TransformOp::Rotate(d) => ind.rotate = Some(d),
                            TransformOp::Scale(x, y) => ind.scale = Some((x, y)),
                        }
                    }
                    crate::rare_set!(s.motion, individual_transforms, ind);
                }
                _ => return Err(StyleBinaryError::UnknownField(id)),
            }
        }
    }

    /// Convenience: decode one style from the start of `bytes`.
    pub fn from_binary(bytes: &[u8]) -> Result<ComputedStyle, StyleBinaryError> {
        Self::decode_binary(&mut StyleBinaryReader::new(bytes))
    }
}

// MARK: - Swift Codable JSON shapes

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

fn transform_json(t: &TransformOp) -> Json {
    match t {
        TransformOp::Translate(x, y) => case("translate", vec![("_0", length_json(x)), ("_1", length_json(y))]),
        TransformOp::Scale(x, y) => case("scale", vec![("_0", num(*x)), ("_1", num(*y))]),
        TransformOp::Rotate(d) => case("rotate", vec![("_0", num(*d))]),
    }
}

fn transition_json(t: &TransitionSpec) -> Json {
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

fn animation_json(a: &AnimationSpec) -> Json {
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

fn gradient_json(g: &LinearGradient) -> Json {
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

fn transform_from(j: &Json) -> Option<TransformOp> {
    let (c, b) = j.single_case()?;
    Some(match c {
        "translate" => TransformOp::Translate(length_from(b.get("_0")?)?, length_from(b.get("_1")?)?),
        "scale" => TransformOp::Scale(f(b, "_0")?, f(b, "_1")?),
        "rotate" => TransformOp::Rotate(f(b, "_0")?),
        _ => return None,
    })
}

fn transition_from(j: &Json) -> Option<TransitionSpec> {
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

fn animation_from(j: &Json) -> Option<AnimationSpec> {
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

fn gradient_from(j: &Json) -> Option<LinearGradient> {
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
