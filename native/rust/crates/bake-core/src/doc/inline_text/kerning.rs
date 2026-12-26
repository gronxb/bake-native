//! The kerning between two texts of one font, which a host that measures each text apart leaves out: the width of the
//! two letters at the seam together, less the width of each one. Hosts are only asked for widths, as for any text.
use super::*;
use bake_services::{MeasuredSize, TextMeasureCache, text_cache::TextMeasureKeyRef};
use bake_text::inline::Seam;
use bake_text::{ShapeRun, TextBackend};

/// Pairs of letters kept for a document.
const CAPACITY: usize = 512;

/// In device pixels. Hosts round a width up to 1/64 of one. The kerning comes from three such widths, so rounding alone
/// gives it an error between -2/64 and +1/64. Real kerning is far larger: 0.02em at 10px and scale 1 is 13/64.
const ROUNDING: f32 = 2.5 / 64.;

/// The kerning of each pair measured, by everything a host is told about its font. When it is full, the pair that was
/// not used for the longest time goes and is measured again when it comes back. It is made at the first seam: a
/// document without one has no storage for it.
#[derive(Default)]
pub(in crate::doc) struct KerningCache {
    pairs: Option<TextMeasureCache>,
    /// Storage of the pair that is looked up, so that a pair that is known allocates nothing.
    letters: String,
}

impl KerningCache {
    pub(in crate::doc) fn clear(&mut self) {
        self.pairs = None;
    }
}

impl<H: NativeHostConfig> Measurement<'_, H> {
    /// How much further apart the letters of `seam` are than their own widths say, in CSS px. `n`: a text at the seam.
    /// `installed`: the backend that measures instead of the host.
    pub(super) unsafe fn kerning(
        &mut self, n: &Node, seam: &Seam<'_>, styled: Option<StyledMeasureFn>, installed: Option<&dyn TextBackend>,
    ) -> f32 {
        if let Some(kerning) = self.known_kerning(n, seam) {
            return kerning;
        }
        let pair = seam.letters.concat();
        let texts = [pair.as_str(), seam.letters[0], seam.letters[1]];
        if let Some(backend) = installed {
            let [both, first, second] = texts.map(|text| shaped_letters(backend, text, seam));
            return self.keep_shaped(n, seam, [&both, &first, &second]);
        }
        let widths = texts.map(|text| self.letter_width(n, text, styled));
        self.keep_kerning(n, seam, widths)
    }

    /// The kerning of `seam`, when its pair was measured before.
    pub(super) unsafe fn known_kerning(&mut self, n: &Node, seam: &Seam<'_>) -> Option<f32> {
        self.pair_entry(n, seam, |pairs, key| pairs.as_mut()?.get_ref(key).map(|size| size.width))
    }

    /// The advances of the two letters together, of the first and of the second one. Letter spacing switches ligatures
    /// off, so the width of one says nothing about spaced letters. It stands at the first letter, the second has none.
    pub(super) unsafe fn keep_shaped(&mut self, n: &Node, seam: &Seam<'_>, advances: [&[f32]; 3]) -> f32 {
        let widths = advances.map(|advances| advances.iter().sum::<f32>());
        let ligature = advances[0][advances[1].len()..].iter().all(|&advance| advance == 0.);
        let widths = if ligature && seam.style.letter_spacing != 0. { [0.; 3] } else { widths };
        self.keep_kerning(n, seam, widths)
    }

    /// `widths`: of the two letters together, of the first and of the second one.
    unsafe fn keep_kerning(&mut self, n: &Node, seam: &Seam<'_>, widths: [f32; 3]) -> f32 {
        let kerning = widths[0] - widths[1] - widths[2];
        let kerning = if (kerning * self.dpr).abs() <= ROUNDING { 0. } else { kerning };
        self.pair_entry(n, seam, |pairs, key| {
            let pairs = pairs.get_or_insert_with(|| TextMeasureCache::new(CAPACITY));
            pairs.insert(key.clone().into_owned(), MeasuredSize { width: kerning, height: 0. });
        });
        kerning
    }

    unsafe fn pair_entry<R>(
        &mut self, n: &Node, seam: &Seam<'_>, with: impl FnOnce(&mut Option<TextMeasureCache>, &TextMeasureKeyRef<'_>) -> R,
    ) -> R {
        let i = &n.computed.inherited;
        let numeric = crate::text_extras::inherited_font_variant_numeric(n);
        let spaced = f32::from(u8::from(seam.style.letter_spacing != 0.));
        let KerningCache { pairs, letters } = &mut *self.kerning;
        letters.clear();
        letters.extend(seam.letters);
        let key = TextMeasureKeyRef::new(
            letters.as_str(), "", i.font_size, i.font_weight, i.font_style != 0, 1, f32::INFINITY, spaced, 0., self.dpr,
        )
        .with_style(usize::from(seam.rtl), 0, numeric, text_measure::node_font_families(n));
        with(pairs, &key)
    }

    /// Asks the host as `Advances::append_prefixes` does, so that the kerning fits the widths of the texts.
    unsafe fn letter_width(&mut self, n: &Node, text: &str, styled: Option<StyledMeasureFn>) -> f32 {
        let i = &n.computed.inherited;
        let numeric = crate::text_extras::inherited_font_variant_numeric(n);
        styled
            .and_then(|measure| self.styled(measure, n, text, 1, f32::INFINITY, numeric))
            .unwrap_or_else(|| self.measure(Some(n), text, i.font_size, i.font_weight, 1, f32::INFINITY))
            .0
    }
}

/// Without `letter-spacing`: a ligature would have it once and its letters twice.
fn shaped_letters(backend: &dyn TextBackend, text: &str, seam: &Seam<'_>) -> Vec<f32> {
    shaped_advances(backend, text, seam.style, seam.rtl)
}

/// The advance of each UTF-16 unit of `text`, without letter spacing.
pub(in crate::doc) fn shaped_advances(backend: &dyn TextBackend, text: &str, style: &TextStyle, rtl: bool) -> Vec<f32> {
    let units: Vec<u16> = text.encode_utf16().collect();
    let style = TextStyle { letter_spacing: 0., ..style.clone() };
    let run = ShapeRun { range: 0..units.len(), style: &style };
    backend.shape_directed(&units, &[run], rtl).advances.iter().map(|&advance| advance as f32).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;

    /// 8px for each letter at 16px, and 3px less for two letters.
    unsafe fn close(
        _: *mut std::ffi::c_void, _: &[String], text: &str, size: f32, weight: u16, _: bool, _: u8, _: f32, _: u8, _: u8,
    ) -> Option<(f32, f32)> {
        let kerning = if weight < 700 { -3. } else { 0. };
        let letters = text.chars().count() as f32;
        Some(((letters * 8. + (letters - 1.) * kerning) * size / 16., 20.))
    }

    fn pair(at: usize) -> [String; 2] {
        [0, 1].map(|half| char::from_u32(0xAC00 + (2 * at + half) as u32).unwrap().to_string())
    }

    /// Letters of many widths without kerning, each width rounded up to 1/64 of a device pixel at a scale of 2.625. "."
    /// after any letter is 0.02em closer.
    unsafe fn rounded_up(
        _: *mut std::ffi::c_void, _: &[String], text: &str, size: f32, _: u16, _: bool, _: u8, _: f32, _: u8, _: u8,
    ) -> Option<(f32, f32)> {
        let letters: f32 = text.chars().map(|c| 5. + (c as u32 % 97) as f32 * 0.0137).sum();
        let kerning = if text.chars().count() == 2 && text.ends_with('.') { -0.02 * size } else { 0. };
        let step = 2.625 * 64.;
        Some((((letters + kerning) * step).ceil() / step, 12.))
    }

    #[test]
    fn a_width_that_is_rounded_up_is_no_kerning() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.core.dpr = 2.625;
            let node = doc.create_node(Tag::Text);
            (*node).computed.inherited.font_size = 10.;
            let style = TextStyle::default();
            let width = |text: &str| rounded_up(std::ptr::null_mut(), &[], text, 10., 400, false, 0, 0., 0, 0).unwrap().0;
            let mut largest = 0f32;
            for at in 0..200 {
                let [first, second] = pair(at);
                let raw = width(&format!("{first}{second}")) - width(&first) - width(&second);
                largest = largest.max(raw.abs() * 2.625 * 64.);
                let seam = Seam { item: 0, at: 1, letters: [&first, &second], style: &style, rtl: false };
                assert_eq!(doc.measurement().kerning(&*node, &seam, Some(rounded_up), None), 0., "{first}{second}: {raw}");
            }
            assert!(largest > 0.9, "SETUP: rounding shows, up to {largest}/64 of a device pixel");
            let seam = Seam { item: 0, at: 1, letters: ["P", "."], style: &style, rtl: false };
            let kerning = doc.measurement().kerning(&*node, &seam, Some(rounded_up), None);
            assert!((kerning + 0.2).abs() < 0.02, "0.02em of kerning stay: {kerning}");
        }
    }

    #[test]
    fn each_font_has_its_own_kerning_and_the_pairs_are_bounded() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let node = doc.create_node(Tag::Text);
            let style = TextStyle::default();
            let ask = |doc: &mut Doc<MockHostConfig>, at: usize, size: f32, weight: u16| {
                (*node).computed.inherited.font_size = size;
                (*node).computed.inherited.font_weight = weight;
                let [first, second] = pair(at);
                let seam = Seam { item: 0, at: 1, letters: [&first, &second], style: &style, rtl: false };
                doc.measurement().kerning(&*node, &seam, Some(close), None)
            };
            assert!(doc.kerning.pairs.is_none(), "no storage before the first seam");
            for _ in 0..2 {
                let of_fonts = [(16., 400), (32., 400), (16., 700)].map(|(size, weight)| ask(&mut doc, 0, size, weight));
                assert_eq!(of_fonts, [-3., -6., 0.]);
            }
            let stats = doc.kerning.pairs.as_ref().unwrap().stats();
            assert_eq!((stats.len, stats.hits), (3, 3), "a pair without kerning is known too");
            for at in 0..CAPACITY + 100 {
                assert_eq!(ask(&mut doc, at, 16., 400), -3.);
            }
            assert_eq!(doc.kerning.pairs.as_ref().unwrap().len(), CAPACITY);
            assert_eq!(ask(&mut doc, 0, 16., 400), -3., "a pair that went is measured again");
        }
    }
}
