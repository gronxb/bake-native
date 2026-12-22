//! Native controls, inputs, and form state models for BakeNative.

use std::cell::Cell;
use std::num::NonZeroU32;

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum ControlKind {
    #[default]
    None = 0,
    Toggle = 1,
    Checkbox = 2,
    Slider = 3,
    Select = 4,
    Progress = 5,
    Spinner = 6,
    Meter = 7,
    Date = 8,
    Time = 9,
    DateTime = 10,
    Color = 11,
    Radio = 12,
    TextInput = 13,
    TextArea = 14,
}

impl ControlKind {
    pub fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::Toggle,
            2 => Self::Checkbox,
            3 => Self::Slider,
            4 => Self::Select,
            5 => Self::Progress,
            6 => Self::Spinner,
            7 => Self::Meter,
            8 => Self::Date,
            9 => Self::Time,
            10 => Self::DateTime,
            11 => Self::Color,
            12 => Self::Radio,
            13 => Self::TextInput,
            14 => Self::TextArea,
            _ => Self::None,
        }
    }

    pub fn from_input_type(ty: &str) -> Self {
        match ty {
            "checkbox" => Self::Checkbox,
            "switch" | "toggle" => Self::Toggle,
            "range" => Self::Slider,
            "radio" => Self::Radio,
            "date" => Self::Date,
            "time" => Self::Time,
            "datetime-local" => Self::DateTime,
            "color" => Self::Color,
            _ => Self::TextInput,
        }
    }

    /// Fallback intrinsic size (logical px) when the host has not yet reported control metrics.
    pub fn default_intrinsic_size(self, font_size: f32) -> Option<(f32, f32)> {
        match self {
            Self::Toggle => Some((51.0, 31.0)),
            Self::Checkbox | Self::Radio => Some((13.0, 13.0)),
            Self::Slider => Some((129.0, 16.0)),
            Self::Select => Some((140.0, 34.0)),
            Self::Progress => Some((10.0 * font_size, font_size)),
            Self::Meter => Some((5.0 * font_size, font_size)),
            Self::Spinner => Some((24.0, 24.0)),
            Self::Date | Self::Time | Self::DateTime => Some((140.0, 34.0)),
            // The 50x27 color well includes a 1px border and 1px 2px padding.
            Self::Color => Some((44.0, 23.0)),
            Self::TextArea => Some((220.0, 88.0)),
            // Layout sizes a text input from its font (`text_field_size`), never from a default.
            Self::TextInput | Self::None => None,
        }
    }
}

fn parse_positive_int(value: Option<&str>, default: u32) -> u32 {
    let value = value.unwrap_or_default().trim_start_matches(|c: char| c.is_ascii_whitespace());
    let digits = value.strip_prefix('+').unwrap_or(value);
    let end = digits.bytes().take_while(u8::is_ascii_digit).count();
    digits[..end].parse().ok().filter(|n| *n > 0).unwrap_or(default)
}

/// HTML reads a leading non-negative integer. A textarea with no positive row count has two rows.
pub(crate) fn textarea_rows(value: Option<&str>) -> u32 {
    parse_positive_int(value, 2)
}

/// HTML §4.10.5.3.4 / §15.5.4: `<input size>` parses a leading positive integer and defaults to 20.
pub(crate) fn input_size(value: Option<&str>) -> u32 {
    parse_positive_int(value, 20)
}

/// A text field's default width, kept from its first layout until `size`, the font or the scale
/// changes. Every node has room for a `ControlState`, so this fits its padding: the inverted bits
/// of the width, which are zero only for a NaN.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DefaultWidth(Cell<Option<NonZeroU32>>);

impl DefaultWidth {
    pub(crate) fn get(&self) -> Option<f32> {
        self.0.get().map(|bits| f32::from_bits(!bits.get()))
    }

    pub(crate) fn keep(&self, width: f32) {
        self.0.set(NonZeroU32::new(!width.to_bits()));
    }

    pub(crate) fn drop_kept(&self) {
        self.0.set(None);
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ControlState {
    pub kind: ControlKind,
    pub value: String,
    pub placeholder: String,
    pub checked: bool,
    /// Monotonic counter incremented on every attribute write to `checked`, so hosts can detect
    /// synchronous controlled updates performed inside a `preventDefault()` click handler.
    pub checked_generation: u64,
    pub disabled: bool,
    pub read_only: bool,
    pub secure: bool,
    pub multiline: bool,
    pub max_length: Option<u32>,
    pub min: f64,
    pub max: f64,
    pub step: f64,
    pub numeric_value: f64,
    pub keyboard_type: String,
    pub return_key_type: String,
    pub auto_complete: String,
    pub selection_start: u32,
    pub selection_end: u32,
    /// Host-measured intrinsic size for this control, overriding defaults.
    pub measured_size: Option<(f32, f32)>,
    /// Resolved CSS `::placeholder` text color (`0xAARRGGBB` with placeholder `opacity` applied).
    pub placeholder_color_argb: Option<u32>,
    /// Only layout fills it, for a single-line text field.
    pub default_width: DefaultWidth,
}

impl ControlState {
    pub fn intrinsic_size(&self, font_size: f32) -> Option<(f32, f32)> {
        self.measured_size.or_else(|| self.kind.default_intrinsic_size(font_size))
    }
}

/// The options a `<select>` shows, from the JSON payload the JS driver hands it:
/// `{"options":[{"value":…,"label":…},…],"value":…}`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SelectOptions {
    /// `(value, label)` per option, in document order.
    pub options: Vec<(String, String)>,
    /// The select's value, when the payload names one.
    pub value: Option<String>,
}

impl SelectOptions {
    /// Read a select payload; `None` when it is not one.
    pub fn parse(payload: &str) -> Option<Self> {
        Self::parse_options(payload, false)
    }

    /// Disabled options still have labels, but cannot be chosen by the user.
    pub fn parse_enabled(payload: &str) -> Option<Self> {
        Self::parse_options(payload, true)
    }

    fn parse_options(payload: &str, enabled_only: bool) -> Option<Self> {
        let mut p = Json {
            s: payload.as_bytes(),
            i: 0,
        };
        let mut out = SelectOptions::default();
        let mut seen_options = false;
        p.object(|p, key| {
            match key.as_str() {
                "options" => {
                    seen_options = true;
                    p.array(|p| {
                        let (mut value, mut label) = (None, None);
                        let mut disabled = false;
                        p.object(|p, k| {
                            match k.as_str() {
                                "value" => value = Some(p.scalar()?),
                                "label" => label = Some(p.scalar()?),
                                "disabled" => disabled = p.scalar()? == "true",
                                _ => p.skip()?,
                            }
                            Some(())
                        })?;
                        if enabled_only && disabled {
                            return Some(());
                        }
                        let label = label.unwrap_or_default();
                        out.options
                            .push((value.unwrap_or_else(|| label.clone()), label));
                        Some(())
                    })?;
                }
                "value" => out.value = Some(p.scalar()?),
                _ => p.skip()?,
            }
            Some(())
        })?;
        p.ws();
        (seen_options && p.i == p.s.len()).then_some(out)
    }

    /// The label a closed select shows: its selected option's, the first option's when no option
    /// has its value (a select always has one selected).
    pub fn selected_label(&self, value: &str) -> &str {
        let value = if value.is_empty() {
            self.value.as_deref().unwrap_or("")
        } else {
            value
        };
        self.options
            .iter()
            .find(|(v, _)| v == value)
            .or_else(|| self.options.first())
            .map_or("", |(_, l)| l.as_str())
    }
}

/// Just enough JSON for a select payload: strings, numbers, literals, objects and arrays.
struct Json<'a> {
    s: &'a [u8],
    i: usize,
}

impl Json<'_> {
    fn ws(&mut self) {
        while self.s.get(self.i).is_some_and(|c| c.is_ascii_whitespace()) {
            self.i += 1;
        }
    }

    fn eat(&mut self, c: u8) -> Option<()> {
        self.ws();
        (self.s.get(self.i) == Some(&c)).then(|| self.i += 1)
    }

    fn peek(&mut self) -> Option<u8> {
        self.ws();
        self.s.get(self.i).copied()
    }

    fn object(&mut self, mut member: impl FnMut(&mut Self, String) -> Option<()>) -> Option<()> {
        self.eat(b'{')?;
        if self.eat(b'}').is_some() {
            return Some(());
        }
        loop {
            let key = self.string()?;
            self.eat(b':')?;
            member(self, key)?;
            if self.eat(b'}').is_some() {
                return Some(());
            }
            self.eat(b',')?;
        }
    }

    fn array(&mut self, mut item: impl FnMut(&mut Self) -> Option<()>) -> Option<()> {
        self.eat(b'[')?;
        if self.eat(b']').is_some() {
            return Some(());
        }
        loop {
            item(self)?;
            if self.eat(b']').is_some() {
                return Some(());
            }
            self.eat(b',')?;
        }
    }

    fn string(&mut self) -> Option<String> {
        self.eat(b'"')?;
        let mut out = Vec::new();
        loop {
            let c = *self.s.get(self.i)?;
            self.i += 1;
            match c {
                b'"' => return String::from_utf8(out).ok(),
                b'\\' => {
                    let e = *self.s.get(self.i)?;
                    self.i += 1;
                    let ch = match e {
                        b'"' => '"',
                        b'\\' => '\\',
                        b'/' => '/',
                        b'b' => '\u{8}',
                        b'f' => '\u{c}',
                        b'n' => '\n',
                        b'r' => '\r',
                        b't' => '\t',
                        b'u' => {
                            let mut cp = self.hex4()?;
                            if (0xD800..0xDC00).contains(&cp) {
                                if self.s.get(self.i..self.i + 2)? != b"\\u" {
                                    return None;
                                }
                                self.i += 2;
                                let lo = self.hex4()?;
                                if !(0xDC00..0xE000).contains(&lo) {
                                    return None;
                                }
                                cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                            }
                            char::from_u32(cp)?
                        }
                        _ => return None,
                    };
                    let mut buf = [0u8; 4];
                    out.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
                }
                _ => out.push(c),
            }
        }
    }

    fn hex4(&mut self) -> Option<u32> {
        let h = std::str::from_utf8(self.s.get(self.i..self.i + 4)?).ok()?;
        self.i += 4;
        u32::from_str_radix(h, 16).ok()
    }

    /// A string, or a number or literal as its source text.
    fn scalar(&mut self) -> Option<String> {
        if self.peek()? == b'"' {
            return self.string();
        }
        let start = self.i;
        while self
            .s
            .get(self.i)
            .is_some_and(|c| !matches!(c, b',' | b'}' | b']') && !c.is_ascii_whitespace())
        {
            self.i += 1;
        }
        (self.i > start).then(|| String::from_utf8_lossy(&self.s[start..self.i]).into_owned())
    }

    fn skip(&mut self) -> Option<()> {
        match self.peek()? {
            b'{' => self.object(|p, _| p.skip()),
            b'[' => self.array(|p| p.skip()),
            _ => self.scalar().map(|_| ()),
        }
    }
}

impl ControlState {
    pub(crate) fn for_custom_type(id: u32) -> Option<Self> {
        use crate::custom_view::*;
        let kind = match id {
            CUSTOM_TYPE_CHECKBOX => ControlKind::Checkbox,
            CUSTOM_TYPE_RADIO => ControlKind::Radio,
            CUSTOM_TYPE_SELECT => ControlKind::Select,
            CUSTOM_TYPE_PROGRESS => ControlKind::Progress,
            CUSTOM_TYPE_METER => ControlKind::Meter,
            CUSTOM_TYPE_DATE => ControlKind::Date,
            CUSTOM_TYPE_TIME => ControlKind::Time,
            CUSTOM_TYPE_DATETIME => ControlKind::DateTime,
            CUSTOM_TYPE_COLOR => ControlKind::Color,
            _ => return None,
        };
        let mut state = Self { kind, ..Default::default() };
        if matches!(kind, ControlKind::Meter | ControlKind::Progress) {
            state.max = 1.0;
        }
        Some(state)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every `Node` holds an `Option<ControlState>`: a byte more here is 8 more on each node.
    #[cfg(target_pointer_width = "64")]
    #[test]
    fn a_kept_width_takes_no_room_on_a_node() {
        assert_eq!(size_of::<ControlState>(), 208);
        assert_eq!(size_of::<Option<ControlState>>(), 208);
    }

    #[test]
    fn a_kept_width_comes_back_as_it_was() {
        let kept = DefaultWidth::default();
        assert_eq!(kept.get(), None);
        for width in [0.0, 1.0 / 3.0, 167.333_33, f32::MAX] {
            kept.keep(width);
            assert_eq!(kept.get(), Some(width), "0 is a width too");
        }
        kept.drop_kept();
        assert_eq!(kept.get(), None);
    }
}
