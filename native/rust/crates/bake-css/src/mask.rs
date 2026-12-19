//! CSS Masking Level 1 (`mask-image`, `mask-size`, `mask-position`, `mask-repeat`, `mask-mode`,
//! and the `mask` / `-webkit-mask` shorthand).

use crate::gradients::{ConicGradient, LinearGradient, RadialGradient};
use crate::images::{CssBackgroundRepeat, CssBackgroundSize, CssImagePosition, background_url};
use crate::text;
use crate::types::Length;

/// `mask-mode`: whether the mask image contributes via its alpha channel or luminance.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Hash)]
pub enum CssMaskMode {
    #[default]
    MatchSource,
    Alpha,
    Luminance,
}

impl CssMaskMode {
    pub fn from_keyword(s: &str) -> Option<CssMaskMode> {
        Some(match s {
            "match-source" => CssMaskMode::MatchSource,
            "alpha" => CssMaskMode::Alpha,
            "luminance" => CssMaskMode::Luminance,
            _ => return None,
        })
    }

    pub fn as_str(self) -> &'static str {
        match self {
            CssMaskMode::MatchSource => "match-source",
            CssMaskMode::Alpha => "alpha",
            CssMaskMode::Luminance => "luminance",
        }
    }

    /// Resolves `match-source` for CSS `<image>` masks (`url(...)` and gradients), which use alpha
    /// per CSS Masking Level 1 §7.8.
    pub fn uses_luminance(self) -> bool {
        matches!(self, CssMaskMode::Luminance)
    }
}

/// Computed single-layer CSS mask properties stored inside [`crate::BackgroundStyle`].
#[derive(Clone, Debug, PartialEq)]
pub struct CssMaskStyle {
    /// Raw `mask-image` value (`url(...)` or gradient); `None` means `none`.
    pub image: Option<String>,
    /// Computed `linear-gradient()` mask source, if any.
    pub gradient: Option<LinearGradient>,
    /// Computed `radial-gradient()` mask source, if any.
    pub radial: Option<RadialGradient>,
    /// Computed `conic-gradient()` mask source, if any.
    pub conic: Option<ConicGradient>,
    /// `mask-size` (initial: `auto auto`).
    pub size: CssBackgroundSize,
    /// `mask-position` (initial: `0% 0%`).
    pub position: CssImagePosition,
    /// `mask-repeat` (initial: `repeat repeat`).
    pub repeat: CssBackgroundRepeat,
    /// `mask-mode` (initial: `match-source`).
    pub mode: CssMaskMode,
}

impl Default for CssMaskStyle {
    fn default() -> Self {
        Self {
            image: None,
            gradient: None,
            radial: None,
            conic: None,
            size: CssBackgroundSize::Explicit(Length::Auto, Length::Auto),
            position: CssImagePosition::TOP_LEFT,
            repeat: CssBackgroundRepeat { x: true, y: true },
            mode: CssMaskMode::MatchSource,
        }
    }
}

impl CssMaskStyle {
    /// True when any mask image (`url(...)` or CSS gradient) is active.
    pub fn is_active(&self) -> bool {
        self.image.is_some()
            || self.gradient.is_some()
            || self.radial.is_some()
            || self.conic.is_some()
    }

    /// True when `mask-image` is a CSS gradient rather than a URL.
    pub fn has_gradient(&self) -> bool {
        self.gradient.is_some() || self.radial.is_some() || self.conic.is_some()
    }

    /// Extracts the resolved URL when `mask-image` is a single `url(...)`.
    pub fn url(&self) -> Option<String> {
        let raw = self.image.as_deref()?;
        background_url(raw)
    }
}

/// Expands one `mask` / `-webkit-mask` shorthand layer into
/// `(mask-image, mask-position, mask-size, mask-repeat, mask-mode)`.
pub(crate) fn expand_mask_shorthand(value: &str) -> Option<(String, String, String, String, String)> {
    let layers = text::split_top_level(value, b',');
    if layers.len() != 1 {
        return None;
    }
    let layer = &layers[0];
    let tokens = text::components_ex(layer, true);
    if tokens.is_empty() {
        return None;
    }

    let mut image: Option<String> = None;
    let mut pos: Vec<String> = Vec::new();
    let mut pos_done = false;
    let mut size: Vec<String> = Vec::new();
    let mut repeat: Vec<String> = Vec::new();
    let mut mode: Option<String> = None;
    let mut after_slash = false;

    for tok in tokens {
        let lt = text::lower(&tok);
        if lt == "/" {
            if pos.is_empty() || after_slash || !size.is_empty() {
                return None;
            }
            pos_done = true;
            after_slash = true;
            continue;
        }
        if lt == "none"
            || lt.starts_with("url(")
            || lt.contains("gradient(")
            || lt.starts_with("image-set(")
            || lt.starts_with("-webkit-image-set(")
        {
            if image.is_some() || (after_slash && size.is_empty()) {
                return None;
            }
            if !pos.is_empty() {
                pos_done = true;
            }
            after_slash = false;
            image = Some(if lt == "none" { "none".to_owned() } else { tok });
            continue;
        }
        if matches!(lt.as_str(), "alpha" | "luminance" | "match-source") {
            if mode.is_some() || (after_slash && size.is_empty()) {
                return None;
            }
            if !pos.is_empty() {
                pos_done = true;
            }
            after_slash = false;
            mode = Some(lt);
            continue;
        }
        if matches!(
            lt.as_str(),
            "repeat" | "no-repeat" | "repeat-x" | "repeat-y" | "space" | "round"
        ) {
            if after_slash && size.is_empty() {
                return None;
            }
            if !pos.is_empty() {
                pos_done = true;
            }
            after_slash = false;
            repeat.push(lt);
            continue;
        }
        let is_pos_kw = matches!(lt.as_str(), "left" | "right" | "top" | "bottom" | "center");
        let is_len = crate::lengths::parse_math_len(&lt).is_some();
        if after_slash {
            if (is_len || matches!(lt.as_str(), "auto" | "cover" | "contain")) && size.len() < 2 {
                size.push(tok);
                continue;
            }
            return None;
        }
        if !pos_done && (is_pos_kw || is_len) {
            pos.push(tok);
            continue;
        }
        return None;
    }

    if after_slash && size.is_empty() {
        return None;
    }

    let img_val = image.unwrap_or_else(|| "none".to_owned());
    let pos_val = if pos.is_empty() { "0% 0%".to_owned() } else { pos.join(" ") };
    let size_val = if size.is_empty() { "auto".to_owned() } else { size.join(" ") };
    let rep_val = if repeat.is_empty() { "repeat".to_owned() } else { repeat.join(" ") };
    let mode_val = mode.unwrap_or_else(|| "match-source".to_owned());
    Some((img_val, pos_val, size_val, rep_val, mode_val))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mask_mode_keywords() {
        assert_eq!(CssMaskMode::from_keyword("match-source"), Some(CssMaskMode::MatchSource));
        assert_eq!(CssMaskMode::from_keyword("alpha"), Some(CssMaskMode::Alpha));
        assert_eq!(CssMaskMode::from_keyword("luminance"), Some(CssMaskMode::Luminance));
        assert_eq!(CssMaskMode::from_keyword("invalid"), None);
        assert!(!CssMaskMode::MatchSource.uses_luminance());
        assert!(!CssMaskMode::Alpha.uses_luminance());
        assert!(CssMaskMode::Luminance.uses_luminance());
    }

    #[test]
    fn mask_shorthand_expands_common_forms() {
        assert_eq!(
            expand_mask_shorthand("none"),
            Some(("none".into(), "0% 0%".into(), "auto".into(), "repeat".into(), "match-source".into()))
        );
        assert_eq!(
            expand_mask_shorthand(r#"url("icon.svg") center / contain no-repeat alpha"#),
            Some((
                r#"url("icon.svg")"#.into(),
                "center".into(),
                "contain".into(),
                "no-repeat".into(),
                "alpha".into()
            ))
        );
        assert_eq!(
            expand_mask_shorthand("linear-gradient(black, transparent) 50% 50% / 24px 24px no-repeat luminance"),
            Some((
                "linear-gradient(black, transparent)".into(),
                "50% 50%".into(),
                "24px 24px".into(),
                "no-repeat".into(),
                "luminance".into()
            ))
        );
        assert_eq!(
            expand_mask_shorthand(r#"center / contain url("icon.svg") no-repeat"#),
            Some((
                r#"url("icon.svg")"#.into(),
                "center".into(),
                "contain".into(),
                "no-repeat".into(),
                "match-source".into()
            ))
        );
        // Trailing slash without size or missing size after slash before image are rejected.
        assert_eq!(expand_mask_shorthand("url(a.svg) center /"), None);
        assert_eq!(expand_mask_shorthand(r#"center / url("icon.svg")"#), None);
        assert_eq!(expand_mask_shorthand(r#"url("icon.svg") center / contain / cover"#), None);
        assert_eq!(expand_mask_shorthand("url(a.svg), url(b.svg)"), None);
        assert_eq!(expand_mask_shorthand("url(a.svg) unknown-token"), None);
    }
}
