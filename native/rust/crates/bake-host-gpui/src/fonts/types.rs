//! Core font-registry types (`FaceRun`, `RasterizedLine`, `FontLineKey`) and pure manifest CSS
//! extraction helpers.

use bake_text::FontFace;

/// One contiguous run of text assigned to a single resolved `@font-face` rule.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct FaceRun<'a> {
    pub text: &'a str,
    pub face: &'a FontFace,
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
}
