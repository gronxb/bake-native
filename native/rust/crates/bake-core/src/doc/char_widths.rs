//! The default width of a text field, kept on its node, and the widths of a few characters of each font: the ones a
//! text field needs, "W" and "…". They are kept until the fonts change, so a font used before asks the host for none.
use super::measurement::Measurement;
use super::text_measure::node_font_families;
use super::*;
use crate::controls::input_size;
use crate::text_field_size::{CharWidths, DefaultWidth, fallback_width, intrinsic_width};

/// Enough for the fonts of one screen. A miss past it replaces the oldest entry.
const CAPACITY: usize = 32;

/// The font of a node at a device scale.
#[derive(Clone, Copy)]
struct Font<'a> {
    families: &'a [String],
    size: f32,
    weight: u16,
    italic: bool,
    dpr: f32,
}

impl<'a> Font<'a> {
    fn of(n: &'a Node, dpr: f32) -> Self {
        let i = &n.computed.inherited;
        let (size, weight, italic) = (i.font_size, i.font_weight, i.font_style != 0);
        Self { families: node_font_families(n), size, weight, italic, dpr }
    }
}

/// What the host was asked about a font. `None` was not asked yet.
#[derive(Clone, Copy, Default)]
struct Known {
    field: Option<CharWidths>,
    /// "W", as wide and as high as it is on a line of its own, without letter spacing.
    widest_letter: Option<(f32, f32)>,
    /// The "…" of a cut line and the `font-variant-numeric` it was asked for.
    ellipsis: Option<(u8, f32)>,
}

struct Entry {
    families: Vec<String>,
    size: f32,
    weight: u16,
    italic: bool,
    dpr: f32,
    known: Known,
}

#[derive(Default)]
pub(super) struct CharWidthCache {
    entries: Vec<Entry>,
    oldest: usize,
    /// Changes when the fonts may have: a `DefaultWidth` of another generation is stale.
    generation: u32,
    default_widths: u64,
}

impl CharWidthCache {
    pub fn clear(&mut self) {
        self.entries.clear();
        self.oldest = 0;
        self.generation = self.generation.wrapping_add(1);
    }

    fn position(&self, Font { families, size, weight, italic, dpr }: Font) -> Option<usize> {
        self.entries.iter().position(|e| {
            e.size == size && e.weight == weight && e.italic == italic && e.dpr == dpr && e.families == families
        })
    }

    fn get(&self, font: Font) -> Known {
        self.position(font).map_or_else(Known::default, |at| self.entries[at].known)
    }

    /// The entry of `font` to write to: its own, a new one, or the oldest one when there is no room.
    fn entry(&mut self, font: Font) -> &mut Known {
        let Font { families, size, weight, italic, dpr } = font;
        let at = self.position(font).unwrap_or_else(|| {
            if self.entries.len() < CAPACITY {
                let known = Known::default();
                self.entries.push(Entry { families: families.to_vec(), size, weight, italic, dpr, known });
                return self.entries.len() - 1;
            }
            // Keep the names' buffers: an animated font size replaces an entry each frame.
            let at = self.oldest;
            let entry = &mut self.entries[at];
            families.clone_into(&mut entry.families);
            (entry.size, entry.weight, entry.italic) = (size, weight, italic);
            (entry.dpr, entry.known) = (dpr, Known::default());
            self.oldest = (at + 1) % CAPACITY;
            at
        });
        &mut self.entries[at].known
    }
}

impl DocCore {
    /// How many default text field widths layout has computed.
    pub fn default_width_runs(&self) -> u64 {
        self.field_fonts.default_widths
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
        let (dpr, fonts) = (self.dpr, self.field_fonts.generation);
        if let Some(kept) = n.default_width.get()
            && kept.fonts == fonts
            && kept.dpr == dpr
        {
            return kept.width;
        }
        self.field_fonts.default_widths += 1;
        let size = input_size(n.get_attr("size"));
        let width = if self.available() {
            intrinsic_width(size, self.char_widths(n, styled_measure, styled_font_metrics), dpr)
        } else {
            fallback_width(size, n.computed.inherited.font_size, dpr)
        };
        n.default_width.set(Some(DefaultWidth { width, dpr, fonts }));
        width
    }

    /// The character widths of `n`'s font, with `n`'s letter-spacing.
    unsafe fn char_widths(
        &mut self,
        n: &Node,
        styled_measure: Option<StyledMeasureFn>,
        styled_font_metrics: Option<StyledFontMetricsFn>,
    ) -> CharWidths {
        let key = Font::of(n, self.dpr);
        let Font { families, size, weight, italic, .. } = key;
        let mut widths = match self.field_fonts.get(key).field {
            Some(widths) => widths,
            None => {
                let font = self.hooks.query_node_font_metrics(styled_font_metrics, n).unwrap_or_default();
                let exact = self.char_advances.and_then(|f| f(self.hooks.ctx, families, size, weight, italic));
                let (x, zero) = exact.unwrap_or_else(|| {
                    (self.one_line(n, "x", styled_measure).0, self.one_line(n, "0", styled_measure).0)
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
                self.field_fonts.entry(key).field = Some(widths);
                widths
            }
        };
        widths.letter_spacing = n.computed.inherited.letter_spacing;
        widths
    }

    /// The size of `text` in `n`'s font on one line, without letter spacing.
    unsafe fn one_line(&mut self, n: &Node, text: &str, styled_measure: Option<StyledMeasureFn>) -> (f32, f32) {
        let i = &n.computed.inherited;
        styled_measure
            .filter(|_| !node_font_families(n).is_empty())
            .and_then(|sm| self.styled(sm, n, text, 1, f32::INFINITY, 0))
            .unwrap_or_else(|| self.measure(Some(n), text, i.font_size, i.font_weight, 1, f32::INFINITY))
    }

    /// The size of "W" in `n`'s font, without letter spacing: as high as any line of the font.
    pub unsafe fn widest_letter(&mut self, n: &Node, styled_measure: Option<StyledMeasureFn>) -> (f32, f32) {
        if !self.available() {
            // No host to ask. A width of 0 says nothing about the font, and the height is the one of every text then.
            return (0., (n.computed.inherited.font_size * 1.25).ceil());
        }
        let font = Font::of(n, self.dpr);
        // PLANTED FAULT: "W" is asked again each time, with another limit of lines, so that no cache answers.
        static ASKS: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
        let lines = ASKS.fetch_add(1, std::sync::atomic::Ordering::Relaxed) % 200 + 1;
        let i = &n.computed.inherited;
        let size = styled_measure
            .filter(|_| !node_font_families(n).is_empty())
            .and_then(|sm| self.styled(sm, n, "W", lines, f32::INFINITY, 0))
            .unwrap_or_else(|| self.measure(Some(n), "W", i.font_size, i.font_weight, lines, f32::INFINITY));
        self.field_fonts.entry(font).widest_letter = Some(size);
        size
    }

    /// The width of the "…" of a cut line in `n`'s font. `ask` gets it from the host.
    pub fn ellipsis(&mut self, n: &Node, numeric: u8, ask: impl FnOnce(&mut Self) -> f32) -> f32 {
        let font = Font::of(n, self.dpr);
        if let Some((_, width)) = self.field_fonts.get(font).ellipsis.filter(|kept| kept.0 == numeric) {
            return width;
        }
        let width = ask(self);
        self.field_fonts.entry(font).ellipsis = Some((numeric, width));
        width
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn avg(avg: f32) -> Option<CharWidths> {
        Some(CharWidths { avg, ..Default::default() })
    }

    fn font(families: &[String], size: f32) -> Font<'_> {
        Font { families, size, weight: 400, italic: false, dpr: 2.0 }
    }

    #[test]
    fn only_the_same_font_at_the_same_scale_shares_widths() {
        let mut cache = CharWidthCache::default();
        let inter = ["Inter".to_owned()];
        let kept = font(&inter, 14.0);
        cache.entry(kept).field = avg(7.0);
        assert_eq!(cache.get(kept).field.unwrap().avg, 7.0);
        for other in [
            font(&[], 14.0),
            font(&inter, 15.0),
            Font { weight: 700, ..kept },
            Font { italic: true, ..kept },
            Font { dpr: 3.0, ..kept },
        ] {
            assert!(cache.get(other).field.is_none());
        }
        cache.clear();
        assert!(cache.get(kept).field.is_none());
    }

    #[test]
    fn a_full_cache_replaces_its_oldest_font() {
        let mut cache = CharWidthCache::default();
        let inter = ["Inter".to_owned()];
        for n in 0..CAPACITY {
            let known = Known { field: avg(1.0), widest_letter: Some((1.0, 1.0)), ..Known::default() };
            *cache.entry(font(&[], n as f32)) = known;
        }
        let new = Font { weight: 700, italic: true, dpr: 3.0, ..font(&inter, CAPACITY as f32) };
        cache.entry(new).field = avg(9.0);
        assert_eq!(cache.entries.len(), CAPACITY);
        assert!(cache.get(font(&[], 0.0)).field.is_none());
        assert!(cache.get(font(&[], 1.0)).field.is_some());
        assert_eq!(cache.get(new).field.unwrap().avg, 9.0);
        // The new font has nothing of the one it replaced.
        assert!(cache.get(new).widest_letter.is_none());
    }

    #[test]
    fn the_answers_about_one_font_share_an_entry() {
        let mut cache = CharWidthCache::default();
        let kept = font(&[], 14.0);
        cache.entry(kept).field = avg(7.0);
        cache.entry(kept).widest_letter = Some((13.0, 17.0));
        cache.entry(kept).ellipsis = Some((0, 14.0));
        assert_eq!(cache.entries.len(), 1);
        let Known { field, widest_letter, ellipsis } = cache.get(kept);
        assert_eq!((field.unwrap().avg, widest_letter, ellipsis), (7.0, Some((13.0, 17.0)), Some((0, 14.0))));
    }
}
