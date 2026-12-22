//! The default width of a text field, kept in its `ControlState`, and the character widths of each font one
//! uses, kept until the fonts change: a new `size`, or a font used before, asks the host for none.
use super::measurement::Measurement;
use super::text_measure::node_font_families;
use super::*;
use crate::controls::{DefaultWidth, input_size};
use crate::text_field_size::{CharWidths, fallback_width, intrinsic_width};

/// Enough for the fonts of one screen. A miss past it replaces the oldest entry.
const CAPACITY: usize = 32;

struct Entry {
    families: Vec<String>,
    size: f32,
    weight: u16,
    italic: bool,
    dpr: f32,
    widths: CharWidths,
}

#[derive(Default)]
pub(super) struct CharWidthCache {
    entries: Vec<Entry>,
    oldest: usize,
    /// The scale the kept default widths are for.
    pub dpr: f32,
    default_widths: u64,
}

impl CharWidthCache {
    pub fn clear(&mut self) {
        self.entries.clear();
        self.oldest = 0;
    }

    fn get(&self, families: &[String], size: f32, weight: u16, italic: bool, dpr: f32) -> Option<CharWidths> {
        self.entries
            .iter()
            .find(|e| {
                e.size == size && e.weight == weight && e.italic == italic && e.dpr == dpr && e.families == families
            })
            .map(|e| e.widths)
    }

    fn insert(&mut self, families: &[String], size: f32, weight: u16, italic: bool, dpr: f32, widths: CharWidths) {
        if self.entries.len() < CAPACITY {
            self.entries.push(Entry { families: families.to_vec(), size, weight, italic, dpr, widths });
        } else {
            // Keep the names' buffers: an animated font size replaces an entry each frame.
            let entry = &mut self.entries[self.oldest];
            families.clone_into(&mut entry.families);
            (entry.size, entry.weight, entry.italic) = (size, weight, italic);
            (entry.dpr, entry.widths) = (dpr, widths);
            self.oldest = (self.oldest + 1) % CAPACITY;
        }
    }
}

impl DocCore {
    /// How many default text field widths layout has computed.
    pub fn default_width_runs(&self) -> u64 {
        self.field_fonts.default_widths
    }

    /// New fonts or another scale: no field's default width holds, also not one off the tree.
    pub(super) unsafe fn drop_default_widths(&self) {
        for &node in &self.nodes {
            if let Some(ctrl) = &(*node).control {
                ctrl.default_width.drop_kept();
            }
        }
    }
}

impl<H: NativeHostConfig> Measurement<'_, H> {
    /// The default content width of the text field `n`.
    pub unsafe fn default_width(
        &mut self,
        n: &Node,
        styled_measure: Option<StyledMeasureFn>,
        styled_font_metrics: Option<StyledFontMetricsFn>,
    ) -> f32 {
        let kept = n.control.as_ref().map(|ctrl| &ctrl.default_width);
        if let Some(width) = kept.and_then(DefaultWidth::get) {
            return width;
        }
        self.field_fonts.default_widths += 1;
        let size = input_size(n.get_attr("size"));
        let width = if self.available() {
            intrinsic_width(size, self.char_widths(n, styled_measure, styled_font_metrics), self.dpr)
        } else {
            fallback_width(size, n.computed.inherited.font_size, self.dpr)
        };
        if let Some(kept) = kept {
            kept.keep(width);
        }
        width
    }

    /// The character widths of `n`'s font, with `n`'s letter-spacing.
    unsafe fn char_widths(
        &mut self,
        n: &Node,
        styled_measure: Option<StyledMeasureFn>,
        styled_font_metrics: Option<StyledFontMetricsFn>,
    ) -> CharWidths {
        let i = &n.computed.inherited;
        let (size, weight, italic) = (i.font_size, i.font_weight, i.font_style != 0);
        let families = node_font_families(n);
        let mut widths = match self.field_fonts.get(families, size, weight, italic, self.dpr) {
            Some(widths) => widths,
            None => {
                let font = self.hooks.query_node_font_metrics(styled_font_metrics, n).unwrap_or_default();
                let exact = self.char_advances.and_then(|f| f(self.hooks.ctx, families, size, weight, italic));
                let (x, zero) = exact.unwrap_or_else(|| {
                    let mut advance = |ch: &str| {
                        styled_measure
                            .filter(|_| !families.is_empty())
                            .and_then(|sm| self.styled(sm, n, ch, 1, f32::INFINITY, 0))
                            .unwrap_or_else(|| self.measure(Some(n), ch, size, weight, 1, f32::INFINITY))
                            .0
                    };
                    (advance("x"), advance("0"))
                });
                // A host that reports no widths gets Blink's Apple rule
                // (`SimpleFontData::PlatformInit`): the advance of 'x' and the rounded ascent.
                // Without font metrics the ascent is 0 (unknown), which adds nothing: the average is
                // measured, so it is not mixed with an estimated maximum.
                let widths = CharWidths {
                    avg: if font.avg_char_width > 0.0 { font.avg_char_width } else { x },
                    max: if font.max_char_width > 0.0 { font.max_char_width } else { font.ascent },
                    zero,
                    letter_spacing: 0.0,
                }
                .for_family(families.first().map_or("", String::as_str));
                self.field_fonts.insert(families, size, weight, italic, self.dpr, widths);
                widths
            }
        };
        widths.letter_spacing = i.letter_spacing;
        widths
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn avg(avg: f32) -> CharWidths {
        CharWidths { avg, ..Default::default() }
    }

    #[test]
    fn only_the_same_font_at_the_same_scale_shares_widths() {
        let mut cache = CharWidthCache::default();
        let inter = ["Inter".to_owned()];
        cache.insert(&inter, 14.0, 400, false, 2.0, avg(7.0));
        assert_eq!(cache.get(&inter, 14.0, 400, false, 2.0).unwrap().avg, 7.0);
        assert!(cache.get(&[], 14.0, 400, false, 2.0).is_none());
        assert!(cache.get(&inter, 15.0, 400, false, 2.0).is_none());
        assert!(cache.get(&inter, 14.0, 700, false, 2.0).is_none());
        assert!(cache.get(&inter, 14.0, 400, true, 2.0).is_none());
        assert!(cache.get(&inter, 14.0, 400, false, 3.0).is_none());
        cache.clear();
        assert!(cache.get(&inter, 14.0, 400, false, 2.0).is_none());
    }

    #[test]
    fn a_full_cache_replaces_its_oldest_font() {
        let mut cache = CharWidthCache::default();
        let inter = ["Inter".to_owned()];
        for n in 0..CAPACITY {
            cache.insert(&[], n as f32, 400, false, 1.0, avg(1.0));
        }
        cache.insert(&inter, CAPACITY as f32, 700, true, 2.0, avg(9.0));
        assert_eq!(cache.entries.len(), CAPACITY);
        assert!(cache.get(&[], 0.0, 400, false, 1.0).is_none());
        assert!(cache.get(&[], 1.0, 400, false, 1.0).is_some());
        assert_eq!(cache.get(&inter, CAPACITY as f32, 700, true, 2.0).unwrap().avg, 9.0);
    }
}
