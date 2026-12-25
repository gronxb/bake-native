//! Where a line of an inline paragraph may start.
use super::{InlineItem, Item};
use crate::layout::{TextLayout, breaks_before_letter, char_before, extends};

/// The soft wrap opportunities of the text, without those after a `nowrap` text, and the ones beside each atomic
/// inline. Line breakers do not agree on the U+FFFC that stands for one, so its opportunities do not come from them.
pub(super) fn opportunities(text: &TextLayout, items: &[InlineItem], placed: &[Item], wraps: bool) -> Vec<usize> {
    let units = text.utf16();
    let mut nowrap = vec![false; units.len()];
    for (item, at) in items.iter().zip(placed) {
        if let InlineItem::Text { nowrap: true, .. } | InlineItem::Atomic { nowrap: true, .. } = item {
            nowrap[at.start..at.end].fill(true);
        }
    }
    let mut breaks: Vec<_> = text.break_opportunities().iter().copied().filter(|&p| p == 0 || !nowrap[p - 1]).collect();
    if wraps {
        let own = breaks.len();
        for (_, at) in items.iter().zip(placed).filter(|(item, _)| matches!(item, InlineItem::Atomic { .. })) {
            let is_allowed = |p: usize| !(nowrap[p - 1] && nowrap[p]);
            if at.start > 0 && is_allowed(at.start) && may_end_before_atomic(units, at.start) {
                breaks.push(at.start);
            }
            // A space or a forced break ends the line of the atomic inline, and the next one starts after it.
            if at.end < units.len() && is_allowed(at.end) && !matches!(units[at.end], 0x20 | 0x09 | 0x0A) {
                breaks.push(at.end);
            }
        }
        if breaks.len() > own {
            breaks.sort_unstable();
            breaks.dedup();
        }
    }
    breaks
}

/// Whether a line may end at `p`, before an atomic inline (Chromium 159). After a space the text has the opportunity.
/// An opening bracket, a quotation mark, a no-break space and a joiner hold on to what follows them.
fn may_end_before_atomic(text: &[u16], mut p: usize) -> bool {
    if char_before(text, p) == 0x200D {
        return false;
    }
    // A combining mark is a part of the letter before it (UAX #14 LB9).
    while p > 1 && extends(char_before(text, p)) {
        p -= if char_before(text, p) > 0xFFFF { 2 } else { 1 };
    }
    breaks_before_letter(char_before(text, p))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::super::{AtomicMetrics, InlineItem, InlineParagraph, VerticalAlign};
    use crate::{BlockStyle, FixedBackend, WhiteSpace};

    /// The text of `parts`, where `I` stands for an atomic inline and `[...]` for a part with `nowrap`.
    fn items(parts: &str) -> Vec<InlineItem> {
        let mut nowrap = false;
        let mut items = Vec::new();
        for c in parts.chars() {
            match c {
                '[' | ']' => nowrap = c == '[',
                'I' => items.push(InlineItem::Atomic { parent: None, vertical_align: VerticalAlign::Baseline, nowrap }),
                _ => items.push(InlineItem::Text { text: c.into(), style: Default::default(), parent: None, nowrap }),
            }
        }
        items
    }

    fn lines(parts: &str, white_space: WhiteSpace) -> Vec<String> {
        let block = BlockStyle { white_space, ..Default::default() };
        let p = InlineParagraph::new(Arc::new(FixedBackend), items(parts), Vec::new(), block);
        let text = String::from_utf16(p.utf16()).unwrap().replace('\u{FFFC}', "I");
        let units: Vec<u16> = text.encode_utf16().collect();
        let atomics = vec![AtomicMetrics { width: 20., height: 16., baseline: 16. }; p.atomic_count()];
        let lines = p.layout(Some(0.), &atomics).lines;
        lines.iter().map(|l| String::from_utf16(&units[l.start..l.end]).unwrap()).collect()
    }

    /// The lines of a box with `width: min-content` in Chromium 159.0.8154.6.
    #[test]
    fn a_line_breaks_beside_an_atomic_inline_where_chromium_breaks_it() {
        for (parts, want) in [
            ("AAAAAIB", &["AAAAA", "I", "B"][..]),
            ("AII", &["A", "I", "I"]),
            ("A I B", &["A ", "I ", "B"]),
            ("A(IB", &["A(I", "B"]),
            ("A\"IB", &["A\"I", "B"]),
            ("A\u{a0}IB", &["A\u{a0}I", "B"]),
            ("A\u{2060}IB", &["A\u{2060}I", "B"]),
            ("A\u{200d}IB", &["A\u{200d}I", "B"]),
            ("Ae\u{301}I", &["Ae\u{301}", "I"]),
            ("A-I", &["A-", "I"]),
            ("I)", &["I", ")"]),
            ("I.B", &["I", ".B"]),
            ("I-B", &["I", "-B"]),
            ("I\u{a0}B", &["I", "\u{a0}B"]),
            ("[AA]I", &["AA", "I"]),
            ("[I]BB", &["I", "BB"]),
            ("AA[I]", &["AA", "I"]),
            ("I[BB]", &["I", "BB"]),
            ("[AAIBB]", &["AAIBB"]),
            ("[AA ]I", &["AA I"]),
        ] {
            assert_eq!(lines(parts, WhiteSpace::Normal), want, "{parts:?}");
        }
        assert_eq!(lines("AAIB", WhiteSpace::Nowrap), ["AAIB"]);
    }
}
