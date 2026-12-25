//! Sparse inline declarations and length resolution for the numeric style API.
use bake_css::InlineFontSize;

use crate::style_keys::{
    StyleKey, UNIT_AUTO, UNIT_EM, UNIT_FR, UNIT_PERCENT, UNIT_POINT, UNIT_REM, UNIT_UNSET, UNIT_VH,
    UNIT_VW,
};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StyleEntry {
    pub key: u16,
    pub unit: u8,
    pub value: f64,
}

#[derive(Debug, Clone, Default)]
pub struct StyleSpecified {
    /// Sorted by `key` ascending for O(log n) lookup and deterministic `.baked` encoding.
    pub entries: Vec<StyleEntry>,
}

impl StyleSpecified {
    pub fn get(&self, key: StyleKey) -> Option<StyleEntry> {
        let k = key as u16;
        self.entries
            .binary_search_by_key(&k, |e| e.key)
            .ok()
            .map(|idx| self.entries[idx])
    }

    /// A number or length in px; `font_size` is what `em` is relative to.
    pub fn length_px(
        &self,
        key: StyleKey,
        font_size: f32,
        root_font_size: f32,
        viewport_w: f32,
        viewport_h: f32,
    ) -> Option<f32> {
        let e = if key == StyleKey::FontSize { self.font_size() } else { self.get(key) }?;
        let value = e.value as f32;
        match e.unit {
            UNIT_POINT => Some(value),
            UNIT_PERCENT if key == StyleKey::FontSize => Some(value * 0.01 * font_size),
            UNIT_EM => Some(value * font_size),
            UNIT_REM => Some(value * root_font_size),
            UNIT_VW => Some(value * viewport_w * 0.01),
            UNIT_VH => Some(value * viewport_h * 0.01),
            _ => None,
        }
    }

    /// The inline font size. None also for a value that is no size (negative, `auto`): CSS drops such a declaration.
    fn font_size(&self) -> Option<StyleEntry> {
        self.get(StyleKey::FontSize).filter(|e| {
            e.value >= 0.0
                && matches!(e.unit, UNIT_POINT | UNIT_PERCENT | UNIT_EM | UNIT_REM | UNIT_VW | UNIT_VH)
        })
    }

    /// None without an inline font size. Else how many times its parent's size an `em` or `%` size is,
    /// and `Some(None)` for every other size.
    pub fn relative_font_size(&self) -> Option<Option<f64>> {
        self.font_size().map(|e| match e.unit {
            UNIT_EM => Some(e.value),
            UNIT_PERCENT => Some(e.value / 100.0),
            _ => None,
        })
    }

    /// The font size as the cascade takes it.
    pub fn inline_font_size(&self) -> Option<InlineFontSize> {
        self.font_size().map(|e| match e.unit {
            UNIT_EM => InlineFontSize::Em(e.value),
            UNIT_PERCENT => InlineFontSize::Em(e.value / 100.0),
            UNIT_REM => InlineFontSize::Rem(e.value),
            UNIT_VW => InlineFontSize::Vw(e.value),
            UNIT_VH => InlineFontSize::Vh(e.value),
            _ => InlineFontSize::Px(e.value),
        })
    }

    pub fn border_style(&self) -> Option<u8> {
        self.get(StyleKey::BorderStyle).map(|e| e.value as u8)
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Returns `true` if the specified value actually changed.
    pub fn set(&mut self, key: StyleKey, value: f64, unit: u8) -> bool {
        let k = key as u16;
        match self.entries.binary_search_by_key(&k, |e| e.key) {
            Ok(idx) => {
                if unit == UNIT_UNSET {
                    self.entries.remove(idx);
                    true
                } else {
                    let cur = self.entries[idx];
                    if cur.unit == unit && cur.value.to_bits() == value.to_bits() {
                        false
                    } else {
                        self.entries[idx] = StyleEntry { key: k, unit, value };
                        true
                    }
                }
            }
            Err(idx) => {
                if unit == UNIT_UNSET {
                    false
                } else {
                    self.entries.insert(idx, StyleEntry { key: k, unit, value });
                    true
                }
            }
        }
    }

    /// Merge `overlay` on top of `self` (keys in `overlay` win).
    pub fn merged_with(&self, overlay: &StyleSpecified) -> StyleSpecified {
        if self.entries.is_empty() {
            return overlay.clone();
        }
        if overlay.entries.is_empty() {
            return self.clone();
        }
        let mut out = self.clone();
        for e in &overlay.entries {
            if let Some(k) = StyleKey::from_u16(e.key) {
                out.set(k, e.value, e.unit);
            }
        }
        out
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Dim {
    Auto,
    Point(f32),
    Percent(f32),
    Calc(f32, f32), // Mixed CSS `calc(px + percent%)`, where `percent` is in 0..100 units.
    Math(bake_css::MathId),
}

impl Dim {
    /// Whether the length needs the size of the box around it: a percentage, alone or in `calc()`.
    pub(crate) fn is_relative(self) -> bool {
        !matches!(self, Dim::Auto | Dim::Point(_))
    }

    pub fn from_entry(entry: Option<StyleEntry>, default: Dim, ctx: ResolveCtx) -> Dim {
        match entry {
            None => default,
            Some(e) => match e.unit {
                UNIT_POINT => Dim::Point(e.value as f32),
                UNIT_PERCENT => Dim::Percent(e.value as f32),
                UNIT_AUTO => Dim::Auto,
                UNIT_VW => Dim::Point((e.value as f32) * ctx.viewport_w * 0.01),
                UNIT_VH => Dim::Point((e.value as f32) * ctx.viewport_h * 0.01),
                UNIT_EM => Dim::Point((e.value as f32) * ctx.font_size),
                UNIT_REM => Dim::Point((e.value as f32) * ctx.root_font_size),
                UNIT_FR => Dim::Point(e.value as f32),
                _ => default,
            },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolveCtx {
    pub viewport_w: f32,
    pub viewport_h: f32,
    pub root_font_size: f32,
    pub font_size: f32,
}

impl Default for ResolveCtx {
    fn default() -> Self {
        Self {
            viewport_w: 0.0,
            viewport_h: 0.0,
            root_font_size: 16.0,
            font_size: 16.0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlay_replaces_only_declared_keys_and_preserves_sorted_encoding() {
        let mut base = StyleSpecified::default();
        base.set(StyleKey::Height, 8.0, UNIT_POINT);
        base.set(StyleKey::Width, 10.0, UNIT_POINT);
        let mut overlay = StyleSpecified::default();
        overlay.set(StyleKey::Width, 50.0, UNIT_PERCENT);
        let mut result = base.merged_with(&overlay);
        assert_eq!(result.entries.len(), 2);
        assert!(result.entries[0].key < result.entries[1].key);
        assert_eq!(result.get(StyleKey::Height), base.get(StyleKey::Height));
        assert_eq!(result.get(StyleKey::Width), overlay.get(StyleKey::Width));
        assert!(result.set(StyleKey::Width, 0.0, UNIT_UNSET));
        assert!(!result.set(StyleKey::Width, 0.0, UNIT_UNSET));
        assert_eq!(base.get(StyleKey::Width).unwrap().value, 10.0);
    }

    #[test]
    fn relative_lengths_use_their_own_reference() {
        let ctx = ResolveCtx { font_size: 18., root_font_size: 12., viewport_w: 300., viewport_h: 400. };
        let resolve = |unit| Dim::from_entry(Some(StyleEntry { key: 0, value: 2., unit }), Dim::Auto, ctx);
        assert_eq!(resolve(UNIT_EM), Dim::Point(36.));
        assert_eq!(resolve(UNIT_REM), Dim::Point(24.));
        assert_eq!(resolve(UNIT_VW), Dim::Point(6.));
        assert_eq!(resolve(UNIT_VH), Dim::Point(8.));
        assert_eq!(resolve(UNIT_PERCENT), Dim::Percent(2.));
    }

    #[test]
    fn a_percentage_is_a_length_for_the_font_size_alone() {
        let px = |key, value, unit| {
            let mut style = StyleSpecified::default();
            style.set(key, value, unit);
            (style.length_px(key, 20., 16., 300., 400.), style.relative_font_size())
        };
        assert_eq!(px(StyleKey::FontSize, 150., UNIT_PERCENT), (Some(30.), Some(Some(1.5))));
        assert_eq!(px(StyleKey::FontSize, 1.5, UNIT_EM), (Some(30.), Some(Some(1.5))));
        assert_eq!(px(StyleKey::FontSize, 1.5, UNIT_REM), (Some(24.), Some(None)));
        assert_eq!(px(StyleKey::FontSize, 0., UNIT_POINT), (Some(0.), Some(None)));
        for (value, unit) in [(-1., UNIT_PERCENT), (-1., UNIT_EM), (-1., UNIT_POINT), (0., UNIT_AUTO)] {
            assert_eq!(px(StyleKey::FontSize, value, unit), (None, None));
        }
        assert_eq!(px(StyleKey::LetterSpacing, 150., UNIT_PERCENT), (None, None));
    }
}
