//! Core font-registry types (`FaceRun`, `RasterizedLine`, `FontLineKey`) and pure manifest CSS
//! extraction helpers.

/// One contiguous run of text assigned to a single resolved `@font-face` rule.
#[cfg(test)]
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct FaceRun<'a> {
    pub text: &'a str,
    pub face: &'a bake_text::FontFace,
}

/// Device-pixel rasterized line from CoreText `@font-face` shaping, ready to cache as a GPUI image.
#[derive(Clone)]
pub(crate) struct RasterizedLine {
    pub image: image::RgbaImage,
    /// Bounding box offset relative to the line's baseline origin `(0, 0)`, in CSS px.
    pub offset_x: f32,
    pub offset_y: f32,
    pub width: f32,
    pub height: f32,
    pub advance: f32,
    pub ascent: f32,
    pub descent: f32,
    /// The faces of the runs that were drawn, for the parity layout dump.
    pub fonts: crate::drawn_text::DrawnFonts,
}

/// Key uniquely identifying a rasterized `@font-face` / `bake-text` line in `SvgImageCache`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct FontLineKey {
    pub text: String,
    pub has_ell: bool,
    pub families: Vec<String>,
    pub font_size_bits: u32,
    pub weight: u16,
    pub italic: bool,
    pub font_synthesis_weight: bool,
    pub font_synthesis_style: bool,
    pub argb: u32,
    pub mask_argb: u32,
    pub smoothing: u8,
    pub scale_bits: u32,
    pub quarter_x: u8,
    pub letter_spacing_bits: u32,
    pub rtl: bool,
    pub font_variant_numeric: u8,
    /// Only the glyphs of this UTF-16 range of `text`.
    pub part: Option<std::ops::Range<usize>>,
}

/// A line to rasterize, or only the glyphs of a UTF-16 range of it.
pub(crate) struct LineText<'a> {
    pub text: &'a str,
    pub part: Option<std::ops::Range<usize>>,
}

impl<'a> From<&'a str> for LineText<'a> {
    fn from(text: &'a str) -> Self {
        Self { text, part: None }
    }
}

/// Convert a CSS `font-variant-numeric` bitmask (`0` == `normal`) into `gpui::FontFeatures`.
pub(crate) fn font_variant_numeric_to_gpui_features(bits: u8) -> gpui::FontFeatures {
    if bits == 0 {
        return gpui::FontFeatures::default();
    }
    let tags: Vec<(String, u32)> = bake_css::FontVariantNumeric::from_bits(bits)
        .open_type_tags()
        .into_iter()
        .map(|(tag, val)| (tag.to_owned(), val))
        .collect();
    if tags.is_empty() {
        gpui::FontFeatures::default()
    } else {
        gpui::FontFeatures(std::sync::Arc::new(tags))
    }
}

/// Extract `@font-face` CSS bodies from a `manifest.json` JSON string.
pub(crate) fn extract_manifest_font_css(manifest_json: &str) -> Vec<String> {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(manifest_json) else {
        return Vec::new();
    };
    val.get("fonts")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    item.get("css")
                        .and_then(|c| c.as_str())
                        .map(ToOwned::to_owned)
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_manifest_font_css_reads_valid_entries_and_ignores_malformed() {
        let json = r#"{"fonts":[{"css":"font-family: A;"},{"other":1},{"css":"font-family: B;"}]}"#;
        assert_eq!(
            extract_manifest_font_css(json),
            vec!["font-family: A;", "font-family: B;"]
        );
        assert!(extract_manifest_font_css("{invalid").is_empty());
        assert!(extract_manifest_font_css("{}").is_empty());
    }

    #[test]
    fn font_variant_numeric_maps_to_gpui_font_features() {
        use bake_css::FontVariantNumeric;

        assert_eq!(
            font_variant_numeric_to_gpui_features(0),
            gpui::FontFeatures::default()
        );
        assert!(font_variant_numeric_to_gpui_features(0).tag_value_list().is_empty());

        let tnum = font_variant_numeric_to_gpui_features(FontVariantNumeric::TABULAR_NUMS.bits());
        assert_eq!(tnum.tag_value_list(), &[("tnum".to_owned(), 1)]);

        let combo_bits = FontVariantNumeric::OLDSTYLE_NUMS.bits()
            | FontVariantNumeric::TABULAR_NUMS.bits()
            | FontVariantNumeric::SLASHED_ZERO.bits();
        let combo = font_variant_numeric_to_gpui_features(combo_bits);
        assert_eq!(
            combo.tag_value_list(),
            &[
                ("onum".to_owned(), 1),
                ("tnum".to_owned(), 1),
                ("zero".to_owned(), 1),
            ]
        );

        let lnum_pnum = font_variant_numeric_to_gpui_features(
            FontVariantNumeric::LINING_NUMS.bits() | FontVariantNumeric::PROPORTIONAL_NUMS.bits(),
        );
        assert_eq!(
            lnum_pnum.tag_value_list(),
            &[("lnum".to_owned(), 1), ("pnum".to_owned(), 1)]
        );
    }
}
