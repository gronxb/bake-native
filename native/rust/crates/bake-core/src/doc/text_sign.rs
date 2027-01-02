//! The sign that a cut text ends in. As Blink's `LineTruncator::SetupEllipsis`: "…" when the first
//! available font of the text has a glyph for it, three full stops otherwise.
use super::inline_text::inherited_css;
use super::measurement::Measurement;
use super::paint::build_applied_text_meta;
use super::{Doc, DocCore, EllipsisWidthFn, text_measure};
use crate::host_compat::HostExtras;
use crate::node::Node;
use crate::style::AppliedTextMeta;
use bake_host::{CUT_AT_LETTER, NativeHostConfig};
use bake_text::{TextStyle, TextSystem};

/// The value is what the host gets as `text_overflow`, beside `CUT_AT_LETTER`. 0 there says that the text gets no sign.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub(super) enum Sign {
    Ellipsis = 1,
    FullStops = 2,
}

impl Sign {
    pub fn text(self) -> &'static str {
        match self {
            Self::Ellipsis => "…",
            Self::FullStops => "...",
        }
    }

    /// The sign an installed text backend ends a cut line of `style` in, and its width.
    pub fn installed(style: &TextStyle) -> (Self, f32) {
        let (text, width) = TextSystem::ellipsis(style);
        (if text == Self::FullStops.text() { Self::FullStops } else { Self::Ellipsis }, width as f32)
    }
}

/// A document uses a few fonts for cut texts.
const CAPACITY: usize = 32;

struct Entry {
    families: Vec<String>,
    weight: u16,
    italic: bool,
    sign: Sign,
}

/// The sign of each font asked about. The size and the scale of the text do not change it, a font
/// that is registered later does. `font-variant-numeric` is no part of the key: it changes which glyph
/// is drawn and how wide it is, not whether the font has one.
#[derive(Default)]
pub(super) struct SignCache(Vec<Entry>);

impl SignCache {
    pub fn clear(&mut self) {
        self.0.clear();
    }

    fn get(&self, families: &[String], weight: u16, italic: bool) -> Option<Sign> {
        let same = |e: &&Entry| e.weight == weight && e.italic == italic && e.families == families;
        self.0.iter().find(same).map(|e| e.sign)
    }

    fn insert(&mut self, families: &[String], weight: u16, italic: bool, sign: Sign) {
        if self.0.len() == CAPACITY {
            self.0.clear();
        }
        self.0.push(Entry { families: families.to_vec(), weight, italic, sign });
    }
}

impl<H: NativeHostConfig> Measurement<'_, H> {
    /// The sign a cut text of `n` ends in. The host is asked once for each font. One that answers
    /// for neither sign has them measured as text, and draws "…".
    pub unsafe fn sign(&mut self, n: &Node, own: Option<EllipsisWidthFn>) -> Sign {
        let installed = TextSystem::installed().is_some();
        if own.is_none() && !installed {
            return Sign::Ellipsis;
        }
        let i = &n.computed.inherited;
        let (families, weight, italic) = (text_measure::node_font_families(n), i.font_weight, i.font_style != 0);
        if let Some(sign) = self.signs.get(families, weight, italic) {
            return sign;
        }
        let sign = if installed {
            Sign::installed(&super::inline_text::style(n, self.dpr).text).0
        } else {
            let numeric = crate::text_extras::inherited_font_variant_numeric(n);
            let mut has = |sign: Sign| own.is_some_and(|own| self.ellipsis_width(own, n, sign.text(), numeric).is_some());
            if !has(Sign::Ellipsis) && has(Sign::FullStops) { Sign::FullStops } else { Sign::Ellipsis }
        };
        self.signs.insert(families, weight, italic, sign);
        sign
    }
}

impl DocCore {
    /// A font was registered, or the stylesheets and with them the `@font-face` rules changed.
    pub(super) fn forget_signs(&mut self) {
        self.signs.clear();
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// What the host gets with the text of `node`. The core cuts a paragraph itself and knows
    /// whether it needs a sign. Any other text is cut by the host, which draws this sign then: also a
    /// paragraph whose pieces the host does not have (`inline_items`), because it breaks the lines again.
    /// Where the host cuts is said here too (`CUT_AT_LETTER`): it does not read `white-space`.
    pub(super) unsafe fn text_meta(&mut self, node: &Node, insets: [f32; 4]) -> AppliedTextMeta {
        let mut meta = build_applied_text_meta(node, insets);
        if node.inline_items != 0 && self.host.legacy().is_none() {
            // An older number can name another side than the one where the line stands. A host behind the frozen C table
            // gets no pieces and places the line itself.
            meta.text_align = node.computed.inherited.placed_text_align(|| {
                inherited_css(node).map_or(bake_text::TextAlign::Start, |css| css.text_align.into())
            });
        }
        let cut_here = node.paragraph.as_ref().map(|p| p.has_ellipsis());
        if cut_here == Some(false) && node.inline_items != 0 {
            meta.text_overflow = 0;
        } else if meta.text_overflow != 0 || cut_here == Some(true) {
            // A clamp can still cut a `nowrap` paragraph: a part of it with `white-space: pre` can have a line break. Then
            // the sign ends that line, as under any clamp (Chromium 159.0.8154.6, nowrap.cjs, "line break in a part").
            let at_letter = meta.text_overflow != 0 && node.computed.inherited.white_space == 1;
            let own = self.ellipsis_width;
            meta.text_overflow = self.measurement().sign(node, own) as u8;
            if at_letter {
                meta.text_overflow |= CUT_AT_LETTER;
            }
        }
        meta
    }
}
