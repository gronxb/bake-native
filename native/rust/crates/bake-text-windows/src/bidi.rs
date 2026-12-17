//! Pure UAX #9 bidi helpers for DirectWrite line ordering (rules L1 and L2).
//!
//! Kept platform-independent so unit tests run on every OS while Windows DirectWrite
//! [`crate::draw`] and [`crate::outline`] reuse the exact same L1/L2 logic.

#![cfg_attr(not(windows), allow(dead_code))]

use std::ops::Range;

/// Paragraph base embedding level: `0` for LTR, `1` for RTL.
pub(crate) const fn base_level(rtl: bool) -> u8 {
    if rtl { 1 } else { 0 }
}

/// Whether `u` is a UTF-16 code unit whose resolved bidi level resets to the paragraph base
/// level at the end of a line under UAX #9 Rule L1 (whitespace, segment/paragraph separators,
/// and bidi isolate formatters).
pub(crate) const fn is_bidi_line_end_resettable(u: u16) -> bool {
    matches!(
        u,
        0x0009 // TAB (S)
        | 0x000A // LF (B)
        | 0x000B // VT (S)
        | 0x000C // FF (WS)
        | 0x000D // CR (B)
        | 0x001C..=0x001E // FS/GS/RS (B)
        | 0x001F // US (S)
        | 0x0020 // SPACE (WS)
        | 0x0085 // NEL (B)
        | 0x1680 // OGHAM SPACE MARK (WS)
        | 0x2000..=0x200A // EN QUAD..HAIR SPACE (WS)
        | 0x2028 // LINE SEPARATOR (WS)
        | 0x2029 // PARAGRAPH SEPARATOR (B)
        | 0x205F // MEDIUM MATHEMATICAL SPACE (WS)
        | 0x2066..=0x2069 // LRI/RLI/FSI/PDI (isolate formatters)
        | 0x3000 // IDEOGRAPHIC SPACE (WS)
    )
}

/// Start index (in `text`) of the trailing UAX #9 L1 resettable sequence inside `range`.
///
/// Returns `range.end` when the line does not end with resettable whitespace or separators.
pub(crate) fn trailing_l1_start(text: &[u16], range: Range<usize>) -> usize {
    let start = range.start.min(text.len());
    let mut end = range.end.min(text.len());
    while end > start && is_bidi_line_end_resettable(text[end - 1]) {
        end -= 1;
    }
    end
}

/// Splits a logical UTF-16 subrange `piece` of a run at `level` into up to two pieces so that
/// any trailing slice starting at or after `l1_start` takes `base_level` (UAX #9 Rule L1).
///
/// Returns `(primary, trailing_l1)` where each element is `Option<(Range<usize>, u8)>`.
pub(crate) fn split_for_l1(
    piece: Range<usize>,
    level: u8,
    l1_start: usize,
    base_level: u8,
) -> (Option<(Range<usize>, u8)>, Option<(Range<usize>, u8)>) {
    if piece.is_empty() {
        return (None, None);
    }
    if level == base_level || l1_start >= piece.end {
        return (Some((piece, level)), None);
    }
    if l1_start <= piece.start {
        return (Some((piece, base_level)), None);
    }
    (Some((piece.start..l1_start, level)), Some((l1_start..piece.end, base_level)))
}

/// UAX #9 Rule L2: from the highest embedding level down to the lowest odd level, reverse every
/// maximal contiguous sequence of pieces at that level or higher.
pub(crate) fn reorder_levels<T>(pieces: &mut [(u8, T)]) {
    let Some(highest) = pieces.iter().map(|(l, _)| *l).max() else { return };
    let Some(lowest_odd) = pieces.iter().map(|(l, _)| *l).filter(|l| l & 1 == 1).min() else { return };
    for level in (lowest_odd..=highest).rev() {
        let mut k = 0;
        while k < pieces.len() {
            if pieces[k].0 < level {
                k += 1;
                continue;
            }
            let start = k;
            while k < pieces.len() && pieces[k].0 >= level {
                k += 1;
            }
            pieces[start..k].reverse();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    #[test]
    fn base_level_matches_direction() {
        assert_eq!(base_level(false), 0);
        assert_eq!(base_level(true), 1);
    }

    #[test]
    fn reorder_levels_keeps_ltr_order() {
        let mut pieces = vec![(0, "a"), (0, "b"), (0, "c")];
        reorder_levels(&mut pieces);
        let order: Vec<&str> = pieces.into_iter().map(|(_, s)| s).collect();
        assert_eq!(order, ["a", "b", "c"]);
    }

    #[test]
    fn reorder_levels_reverses_rtl_paragraph_with_embedded_ltr() {
        // Logical: "שלום" (1), " " (1), "Hello" (2), " " (1), "123" (2)
        // Visual (L->R): "123", " ", "Hello", " ", "שלום"
        let mut pieces = vec![(1, "he"), (1, "s1"), (2, "Hello"), (1, "s2"), (2, "123")];
        reorder_levels(&mut pieces);
        let order: Vec<&str> = pieces.into_iter().map(|(_, s)| s).collect();
        assert_eq!(order, ["123", "s2", "Hello", "s1", "he"]);
    }

    #[test]
    fn reorder_levels_preserves_nested_ltr_runs_inside_rtl() {
        // Logical in RTL: "4" (2), " + " (1), "5" (2) -> Visual: "5", " + ", "4"
        let mut pieces = vec![(2, "4"), (1, " + "), (2, "5")];
        reorder_levels(&mut pieces);
        let order: Vec<&str> = pieces.into_iter().map(|(_, s)| s).collect();
        assert_eq!(order, ["5", " + ", "4"]);
    }

    #[test]
    fn reorder_levels_handles_deep_nesting_levels_0_1_2_3() {
        // Logical: L0, R1a, L2a, R3, L2b, R1b, L0end
        // Rev >=3: L0, R1a, L2a, R3, L2b, R1b, L0end
        // Rev >=2: L0, R1a, L2b, R3, L2a, R1b, L0end
        // Rev >=1: L0, R1b, L2a, R3, L2b, R1a, L0end
        let mut pieces = vec![(0, "L0"), (1, "R1a"), (2, "L2a"), (3, "R3"), (2, "L2b"), (1, "R1b"), (0, "L0e")];
        reorder_levels(&mut pieces);
        let order: Vec<&str> = pieces.into_iter().map(|(_, s)| s).collect();
        assert_eq!(order, ["L0", "R1b", "L2a", "R3", "L2b", "R1a", "L0e"]);
    }

    #[test]
    fn trailing_l1_resets_trailing_spaces_in_rtl_to_visual_left() {
        // An LTR run "Hello " inside an RTL paragraph (base level 1) where DirectWrite assigned
        // the trailing space level 2 before line breaking.
        let text = utf16("Hello ");
        let l1 = trailing_l1_start(&text, 0..text.len());
        assert_eq!(l1, 5);
        let (head, tail) = split_for_l1(0..text.len(), 2, l1, base_level(true));
        assert_eq!(head, Some((0..5, 2)));
        assert_eq!(tail, Some((5..6, 1)));

        let mut pieces = vec![(2, "Hello"), (1, " ")];
        reorder_levels(&mut pieces);
        let order: Vec<&str> = pieces.into_iter().map(|(_, s)| s).collect();
        assert_eq!(order, [" ", "Hello"]);
    }

    #[test]
    fn trailing_l1_does_not_split_when_level_matches_base_or_no_trailing_ws() {
        let text = utf16("Hello");
        let l1 = trailing_l1_start(&text, 0..text.len());
        assert_eq!(l1, 5);
        assert_eq!(split_for_l1(0..5, 2, l1, 1), (Some((0..5, 2)), None));

        let ws = utf16("שלום  ");
        let l1_ws = trailing_l1_start(&ws, 0..ws.len());
        assert_eq!(l1_ws, 4);
        assert_eq!(split_for_l1(0..ws.len(), 1, l1_ws, 1), (Some((0..ws.len(), 1)), None));
    }
}
