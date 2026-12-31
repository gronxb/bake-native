//! Compact binary form of `ComputedStyle` (port of `Model/StyleBinary.swift`).
//!
//! Only the fields that differ from `ComputedStyle::default()` are written, each as
//! `field id u8` + value, ended by 0xFF. Byte-identical to the Swift encoder (the motion and
//! gradient fields are JSON strings in Swift `JSONEncoder` `.sortedKeys` form).
//!
//! Field ids are stable: append new fields with new ids, never renumber. Changing how an existing
//! field is encoded requires bumping [`BINARY_VERSION`] (snapshots record it).

mod codec;
mod fields;
mod json_codec;

use std::fmt;

use crate::computed::ComputedStyle;

pub use codec::{StyleBinaryReader, StyleBinaryWriter};

/// 2: `appearance` (72) and `nativeAppearance` (73).
/// (Grid layout added grid line names, track tag 10 and grid line tags 3 / 4, and
/// `grid-template-areas`, field 83; `font_smoothing` is 84; then `grid-auto-rows` /
/// `-columns` / `-flow`, fields 85-87; the CSS c1 fields 88-97 and the paint effects 98-106; image
/// fields 107-111; `touch-action` 112; `translate` / `rotate` / `scale` 113; `isolation` 114;
/// anchor positioning 115-118; `direction` 119, `unicode-bidi` 120, `background-clip` 121,
/// `border-collapse` 122, `caption-side` 123, `field-sizing` 124, `container-type` 125, `container-name` 126, the specified border widths 143:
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

impl ComputedStyle {
    pub const BINARY_VERSION: u16 = BINARY_VERSION;

    pub fn encode_binary(&self, w: &mut StyleBinaryWriter) {
        fields::encode_computed(self, w);
    }

    /// Convenience: the encoded bytes.
    pub fn to_binary(&self) -> Vec<u8> {
        let mut w = StyleBinaryWriter::new();
        self.encode_binary(&mut w);
        w.bytes
    }

    pub fn decode_binary(r: &mut StyleBinaryReader<'_>) -> Result<ComputedStyle, StyleBinaryError> {
        fields::decode_computed(r)
    }

    /// Convenience: decode one style from the start of `bytes`.
    pub fn from_binary(bytes: &[u8]) -> Result<ComputedStyle, StyleBinaryError> {
        Self::decode_binary(&mut StyleBinaryReader::new(bytes))
    }
}
