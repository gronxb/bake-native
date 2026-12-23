//! Pure Unicode character classification and DirectWrite OpenType numeric feature helpers.

use windows::Win32::Graphics::DirectWrite::{DWRITE_FONT_FEATURE, DWRITE_FONT_FEATURE_TAG};

/// UAX #14 class CJ (small kana and the prolonged sound mark). DirectWrite resolves CJ to NS
/// (strict); ICU's default `line-break: normal`, which Chromium uses, resolves it to ID.
pub(crate) fn conditional_japanese_starter(c: u16) -> bool {
    matches!(
        c,
        0x3041 | 0x3043 | 0x3045 | 0x3047 | 0x3049 | 0x3063 | 0x3083 | 0x3085 | 0x3087 | 0x308E | 0x3095 | 0x3096
            | 0x30A1 | 0x30A3 | 0x30A5 | 0x30A7 | 0x30A9 | 0x30C3 | 0x30E3 | 0x30E5 | 0x30E7 | 0x30EE | 0x30F5 | 0x30F6
            | 0x30FC | 0x31F0..=0x31FF | 0xFF67..=0xFF70
    )
}

/// Characters of UAX #14 class ID (and CJ resolved to ID) in the BMP: kana, CJK ideographs,
/// Hangul syllables, fullwidth letters.
pub(crate) fn ideographic(c: u16) -> bool {
    matches!(
        c,
        0x3040..=0x30FF | 0x31F0..=0x31FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xAC00..=0xD7A3
            | 0xF900..=0xFAFF | 0xFF21..=0xFF3A | 0xFF41..=0xFF5A | 0xFF66..=0xFF9D
    ) && !matches!(c, 0x309B..=0x309E | 0x30A0 | 0x30FB | 0x30FD | 0x30FE)
}

/// Characters not shaped (advance 0; the shared layout handles tabs and newlines).
pub(crate) fn unshaped(c: u16) -> bool {
    matches!(c, 0x09 | 0x0A | 0x0D)
}

/// Characters that stay in the font of the character before them.
pub(crate) fn follows(c: u32) -> bool {
    matches!(
        c,
        0x0300..=0x036F | 0x200C | 0x200D | 0x20E3 | 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF
            | 0xE0020..=0xE007F | 0xE0100..=0xE01EF
    )
}

/// Format characters that get no letter-spacing.
pub(crate) fn spacing_exempt(c: u32) -> bool {
    follows(c) || matches!(c, 0x200B | 0x2060 | 0xFEFF)
}

pub(crate) fn scalar_at(text: &[u16], i: usize) -> (u32, usize) {
    let c = text[i] as u32;
    if (0xD800..0xDC00).contains(&c) && i + 1 < text.len() && (0xDC00..0xE000).contains(&(text[i + 1] as u32)) {
        (0x10000 + ((c - 0xD800) << 10) + (text[i + 1] as u32 - 0xDC00), 2)
    } else {
        (c, 1)
    }
}

#[inline]
fn make_feature_tag(tag: &str) -> DWRITE_FONT_FEATURE_TAG {
    let b = tag.as_bytes();
    debug_assert_eq!(b.len(), 4);
    DWRITE_FONT_FEATURE_TAG(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// Build the DirectWrite feature list for a non-zero `font-variant-numeric` bitmask.
/// DirectWrite replaces its default feature set whenever an explicit feature list is provided,
/// so preserve the standard defaults (`kern`, `liga`, `clig`, `calt`) alongside the requested
/// numeric tags (`lnum`/`onum`/`pnum`/`tnum`/`zero`).
pub(crate) fn numeric_dwrite_features(font_variant_numeric: u8) -> Vec<DWRITE_FONT_FEATURE> {
    if font_variant_numeric == 0 {
        return Vec::new();
    }
    let tags = bake_text::FontVariantNumeric::from_bits(font_variant_numeric).open_type_tags();
    if tags.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(4 + tags.len());
    for default_tag in ["kern", "liga", "clig", "calt"] {
        out.push(DWRITE_FONT_FEATURE {
            nameTag: make_feature_tag(default_tag),
            parameter: 1,
        });
    }
    for (tag, parameter) in tags {
        out.push(DWRITE_FONT_FEATURE {
            nameTag: make_feature_tag(tag),
            parameter,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_text::FontVariantNumeric;
    use windows::Win32::Graphics::DirectWrite::{
        DWRITE_FONT_FEATURE_TAG_CONTEXTUAL_ALTERNATES, DWRITE_FONT_FEATURE_TAG_CONTEXTUAL_LIGATURES,
        DWRITE_FONT_FEATURE_TAG_KERNING, DWRITE_FONT_FEATURE_TAG_SLASHED_ZERO,
        DWRITE_FONT_FEATURE_TAG_STANDARD_LIGATURES, DWRITE_FONT_FEATURE_TAG_TABULAR_FIGURES,
    };

    #[test]
    fn normal_produces_empty_feature_list_for_fast_path() {
        assert!(numeric_dwrite_features(0).is_empty());
    }

    #[test]
    fn non_zero_preserves_defaults_and_adds_numeric_tags() {
        let bits = FontVariantNumeric::TABULAR_NUMS.bits() | FontVariantNumeric::SLASHED_ZERO.bits();
        let feats = numeric_dwrite_features(bits);
        let tags: Vec<DWRITE_FONT_FEATURE_TAG> = feats.iter().map(|f| f.nameTag).collect();
        assert_eq!(
            tags,
            vec![
                DWRITE_FONT_FEATURE_TAG_KERNING,
                DWRITE_FONT_FEATURE_TAG_STANDARD_LIGATURES,
                DWRITE_FONT_FEATURE_TAG_CONTEXTUAL_LIGATURES,
                DWRITE_FONT_FEATURE_TAG_CONTEXTUAL_ALTERNATES,
                DWRITE_FONT_FEATURE_TAG_TABULAR_FIGURES,
                DWRITE_FONT_FEATURE_TAG_SLASHED_ZERO,
            ]
        );
        assert!(feats.iter().all(|f| f.parameter == 1));
    }

    #[test]
    fn unicode_helpers_classify_surrogates_cj_and_spacing_exempt_codepoints() {
        assert!(conditional_japanese_starter(0x30FC));
        assert!(ideographic(0x4E00));
        assert!(!ideographic(0x30FB));
        assert!(unshaped(0x09) && unshaped(0x0A) && !unshaped(0x20));
        assert!(spacing_exempt(0x200B) && spacing_exempt(0x200D) && !spacing_exempt(0x41));
        let pair = [0xD83Du16, 0xDE00u16];
        assert_eq!(scalar_at(&pair, 0), (0x1F600, 2));
        assert_eq!(scalar_at(&[0x0041], 0), (0x41, 1));
    }
}
