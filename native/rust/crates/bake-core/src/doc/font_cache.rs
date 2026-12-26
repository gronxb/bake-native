//! What the host said about each font, kept until the fonts change: layout asks once, not for each text it lays out.
use super::HostFontMetrics;
use super::number_widths::NumberWidths;
use super::text_measure::node_font_families;
use crate::node::Node;
use crate::text_field_size::CharWidths;

/// Enough for the fonts of one screen. A miss past it replaces the oldest entry.
const CAPACITY: usize = 32;
/// One for each `font-variant-numeric` that the numbers of a font have.
const NUMBER_TABLES: usize = 4;

/// A font at a size, as a node asks for it.
#[derive(Clone, Copy)]
pub(super) struct Font<'a> {
    pub families: &'a [String],
    pub size: f32,
    pub weight: u16,
    pub italic: bool,
    pub dpr: f32,
}

impl<'a> Font<'a> {
    pub fn of(node: &'a Node, dpr: f32) -> Self {
        let i = &node.computed.inherited;
        let (size, weight, italic) = (i.font_size, i.font_weight, i.font_style != 0);
        Font { families: node_font_families(node), size, weight, italic, dpr }
    }
}

struct Entry {
    families: Vec<String>,
    size: f32,
    weight: u16,
    italic: bool,
    dpr: f32,
    widths: Option<CharWidths>,
    metrics: Option<HostFontMetrics>,
    /// "W", as wide and as high as it is on a line of its own, without letter spacing.
    widest_letter: Option<(f32, f32)>,
    /// The `font-variant-numeric` and the width of the sign of a cut line ("…" or "..."). Which sign it is, is not kept
    /// here: whoever forgets the signs (`forget_signs`) has to clear this cache too.
    ellipsis: Option<(u8, f32)>,
    /// The first commit that laid out a number in a box of fixed width and height.
    number_commit: Option<u32>,
    numbers: Vec<NumberWidths>,
}

impl Entry {
    fn is(&self, font: Font) -> bool {
        self.size == font.size
            && self.weight == font.weight
            && self.italic == font.italic
            && self.dpr == font.dpr
            && self.families == font.families
    }
}

#[derive(Default)]
pub(crate) struct FontCache {
    entries: Vec<Entry>,
    oldest: usize,
    /// Changes when the fonts may have: a `DefaultWidth` of another generation is stale.
    pub(super) generation: u32,
    pub(super) default_widths: u64,
    commit: u32,
}

impl FontCache {
    pub(super) fn clear(&mut self) {
        self.entries.clear();
        self.oldest = 0;
        self.generation = self.generation.wrapping_add(1);
    }

    pub(super) fn next_commit(&mut self) {
        self.commit = self.commit.wrapping_add(1);
    }

    fn get(&self, font: Font) -> Option<&Entry> {
        self.entries.iter().find(|e| e.is(font))
    }

    pub(super) fn widths(&self, font: Font) -> Option<CharWidths> {
        self.get(font)?.widths
    }

    pub(super) fn metrics(&self, font: Font) -> Option<HostFontMetrics> {
        self.get(font)?.metrics
    }

    pub(super) fn keep_widths(&mut self, font: Font, widths: CharWidths) {
        self.entry(font).widths = Some(widths);
    }

    pub(super) fn keep_metrics(&mut self, font: Font, metrics: HostFontMetrics) {
        self.entry(font).metrics = Some(metrics);
    }

    pub(super) fn widest_letter(&self, font: Font) -> Option<(f32, f32)> {
        self.get(font)?.widest_letter
    }

    pub(super) fn keep_widest_letter(&mut self, font: Font, size: (f32, f32)) {
        self.entry(font).widest_letter = Some(size);
    }

    pub(super) fn ellipsis(&self, font: Font, numeric: u8) -> Option<f32> {
        self.get(font)?.ellipsis.filter(|kept| kept.0 == numeric).map(|kept| kept.1)
    }

    pub(super) fn keep_ellipsis(&mut self, font: Font, numeric: u8, width: f32) {
        self.entry(font).ellipsis = Some((numeric, width));
    }

    /// How wide "W" is, and the tables of the numbers: what tells that a word fits without asking the host. A size whose "W"
    /// nobody asked for takes the widest one of the other sizes, scaled.
    pub(super) fn letters(&self, font: Font) -> (Option<f32>, &[NumberWidths]) {
        let own = self.get(font);
        let w = own.and_then(|e| e.widest_letter).map(|letter| letter.0).or_else(|| {
            let others = self.entries.iter().filter(|e| e.size > 0. && e.is(Font { size: e.size, ..font }));
            others.filter_map(|e| Some(e.widest_letter?.0 / e.size * font.size)).reduce(f32::max)
        });
        (w, own.map_or(&[], |e| e.numbers.as_slice()))
    }

    /// A number was laid out in `font`.
    pub(super) fn note_number(&mut self, font: Font) {
        let commit = self.commit;
        self.entry(font).number_commit.get_or_insert(commit);
    }

    /// The table for `numeric`, which may be new. The first commit with a number has none: a font size that changes in
    /// each frame would fill one in each.
    pub(super) fn number_table(&mut self, font: Font, numeric: u8) -> Option<&mut NumberWidths> {
        let commit = self.commit;
        let entry = self.entry(font);
        if *entry.number_commit.get_or_insert(commit) == commit {
            return None;
        }
        let at = entry.numbers.iter().position(|table| table.numeric == numeric).or_else(|| {
            (entry.numbers.len() < NUMBER_TABLES).then(|| {
                entry.numbers.push(NumberWidths::new(numeric));
                entry.numbers.len() - 1
            })
        })?;
        Some(&mut entry.numbers[at])
    }

    fn entry(&mut self, font: Font) -> &mut Entry {
        let Font { families, size, weight, italic, dpr } = font;
        let at = match self.entries.iter().position(|e| e.is(font)) {
            Some(at) => at,
            None if self.entries.len() < CAPACITY => {
                let families = families.to_vec();
                self.entries.push(Entry {
                    families, size, weight, italic, dpr, widths: None, metrics: None, widest_letter: None, ellipsis: None,
                    number_commit: None, numbers: Vec::new(),
                });
                self.entries.len() - 1
            }
            None => {
                let at = self.oldest;
                self.oldest = (at + 1) % CAPACITY;
                // Keep the names' buffers: an animated font size replaces an entry each frame.
                let entry = &mut self.entries[at];
                families.clone_into(&mut entry.families);
                (entry.size, entry.weight, entry.italic, entry.dpr) = (size, weight, italic, dpr);
                (entry.widths, entry.metrics) = (None, None);
                (entry.widest_letter, entry.ellipsis, entry.number_commit) = (None, None, None);
                entry.numbers.clear();
                at
            }
        };
        &mut self.entries[at]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn avg(avg: f32) -> CharWidths {
        CharWidths { avg, ..Default::default() }
    }

    fn ascent(ascent: f32) -> HostFontMetrics {
        HostFontMetrics { ascent, ..Default::default() }
    }

    #[test]
    fn only_the_same_font_at_the_same_scale_shares_an_answer() {
        let mut cache = FontCache::default();
        let inter = ["Inter".to_owned()];
        let font = Font { families: &inter, size: 14.0, weight: 400, italic: false, dpr: 2.0 };
        cache.keep_widths(font, avg(7.0));
        assert!(cache.metrics(font).is_none(), "one answer is not the other");
        cache.keep_metrics(font, ascent(13.0));
        assert_eq!(cache.entries.len(), 1);
        assert_eq!((cache.widths(font).unwrap().avg, cache.metrics(font).unwrap().ascent), (7.0, 13.0));
        for other in [
            Font { families: &[], ..font },
            Font { size: 15.0, ..font },
            Font { weight: 700, ..font },
            Font { italic: true, ..font },
            Font { dpr: 3.0, ..font },
        ] {
            assert!(cache.widths(other).is_none() && cache.metrics(other).is_none());
        }
        cache.clear();
        assert!(cache.widths(font).is_none() && cache.metrics(font).is_none());
    }

    #[test]
    fn a_full_cache_replaces_its_oldest_font() {
        let mut cache = FontCache::default();
        let inter = ["Inter".to_owned()];
        let plain = |n: usize| Font { families: &[], size: n as f32, weight: 400, italic: false, dpr: 1.0 };
        for n in 0..CAPACITY {
            cache.keep_widths(plain(n), avg(1.0));
            cache.keep_metrics(plain(n), ascent(1.0));
            cache.keep_widest_letter(plain(n), (1.0, 1.0));
            cache.keep_ellipsis(plain(n), 0, 1.0);
        }
        let new = Font { families: &inter, size: CAPACITY as f32, weight: 700, italic: true, dpr: 2.0 };
        cache.keep_widths(new, avg(9.0));
        assert_eq!(cache.entries.len(), CAPACITY);
        assert!(cache.widths(plain(0)).is_none());
        assert!(cache.widths(plain(1)).is_some());
        assert_eq!(cache.widths(new).unwrap().avg, 9.0);
        assert!(cache.metrics(new).is_none(), "the answer for the font that was replaced");
        assert!(cache.widest_letter(new).is_none() && cache.ellipsis(new, 0).is_none(), "the same for the letters");
    }

    #[test]
    fn a_size_without_a_w_takes_the_widest_one_of_the_same_font_scaled() {
        let mut cache = FontCache::default();
        let font = Font { families: &[], size: 10.0, weight: 400, italic: false, dpr: 2.0 };
        assert_eq!(cache.letters(font).0, None);
        cache.keep_widest_letter(font, (9.0, 12.0));
        cache.keep_widest_letter(Font { size: 20.0, ..font }, (20.0, 24.0));
        cache.keep_widest_letter(Font { size: 0.0, ..font }, (0.0, 0.0));
        assert_eq!(cache.letters(font).0, Some(9.0), "its own");
        assert_eq!(cache.letters(Font { size: 40.0, ..font }).0, Some(40.0), "the wider one of the two");
        for other in [Font { weight: 700, size: 40.0, ..font }, Font { dpr: 3.0, size: 40.0, ..font }] {
            assert_eq!(cache.letters(other).0, None, "another font");
        }
    }

    #[test]
    fn the_answers_about_one_font_share_an_entry() {
        let mut cache = FontCache::default();
        let font = Font { families: &[], size: 14.0, weight: 400, italic: false, dpr: 2.0 };
        cache.keep_widths(font, avg(7.0));
        cache.keep_widest_letter(font, (13.0, 17.0));
        cache.keep_ellipsis(font, 0, 14.0);
        assert_eq!(cache.entries.len(), 1);
        assert_eq!(cache.widths(font).unwrap().avg, 7.0);
        assert_eq!((cache.widest_letter(font), cache.ellipsis(font, 0)), (Some((13.0, 17.0)), Some(14.0)));
        assert!(cache.ellipsis(font, 1).is_none(), "the sign in other digits");
    }
}
