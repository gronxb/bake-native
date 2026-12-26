//! `wrap_text_lines`, the line breaking GPUI measures and paints text with, against Chromium.
//!
//! The measure is monospace (10px per character), so a line's width is its length and the
//! expected lines are where Chromium 159 breaks the same strings in a 10px-advance monospace font:
//! the soft wrap opportunities bake-text's `TextLayout` uses on the other hosts (its
//! `cjk_and_hyphen_opportunities` cases), never a host-invented ellipsis.

use bake_host_gpui::host::wrap_text_lines;

fn mono(s: &str) -> f32 {
    s.chars().count() as f32 * 10.0
}

#[test]
fn breaks_inside_hyphenated_words_like_chromium() {
    // Chromium: "well-" / "known" / "word" at 60px (it breaks after a hyphen before a letter).
    assert_eq!(wrap_text_lines("well-known word", 60.0, 0, false, mono), ["well-", "known", "word"]);
    // A leading minus stays with its number: "-3" is never split, "1-2" breaks before the digit.
    assert_eq!(wrap_text_lines("1-2 -3", 20.0, 0, false, mono), ["1-", "2", "-3"]);
}

#[test]
fn breaks_between_cjk_characters() {
    // Hangul syllables (one opportunity between each), closing punctuation stays attached.
    assert_eq!(wrap_text_lines("가나다。라", 20.0, 0, false, mono), ["가나", "다。", "라"]);
}

#[test]
fn spaces_at_the_end_of_a_line_hang() {
    assert_eq!(wrap_text_lines("aa bb cc", 50.0, 0, false, mono), ["aa bb", "cc"]);
}

/// Also when the last letter before the space does not fit itself. Chromium gives "Mina Kim" with
/// `overflow-wrap: anywhere` 7 lines in these boxes (`docs/design/narrow-text/widths.html`), none of them empty.
#[test]
fn a_space_after_a_cut_word_has_no_line_of_its_own() {
    for width in [0.0, 0.3, 0.6] {
        assert_eq!(wrap_text_lines("Mina Kim", width, 0, false, mono), ["M", "i", "n", "a", "K", "i", "m"], "{width}px");
    }
}

/// A no-break space does not hang, so a cut word may end before it. An ideographic space hangs. Chromium
/// 159.0.8154.6 has these lines in a box of 3.3 characters (`docs/design/narrow-text/widths.html`).
#[test]
fn only_a_space_that_hangs_stays_on_the_line_of_a_cut_word() {
    for space in ["\u{a0}", "\u{202f}"] {
        let lines = wrap_text_lines(&format!("aaa{space}bbb"), 33.0, 0, false, mono);
        assert_eq!(lines, ["aaa".to_owned(), format!("{space}bb"), "b".to_owned()], "{space:?}");
    }
    assert_eq!(wrap_text_lines("aaa\u{3000}bbb", 33.0, 0, false, mono), ["aaa", "bbb"]);
}

/// tests/view-defaults `.label { white-space: nowrap }` in a 120px `overflow: hidden` box: Chromium
/// draws the whole line and the box clips it; no ellipsis (`text-overflow: clip`).
#[test]
fn nowrap_text_is_one_unwrapped_line_without_an_ellipsis() {
    let label = "Label text that runs past its box";
    assert_eq!(wrap_text_lines(label, 120.0, 1, false, mono), [label]);
}

/// A line clamp (RN `numberOfLines`, `-webkit-line-clamp`) or `text-overflow: ellipsis`: the core
/// asks for the ellipsis, and the last kept line ends in one that fits.
#[test]
fn a_line_clamp_ends_in_an_ellipsis() {
    let lines = wrap_text_lines("aaa bbb ccc ddd", 70.0, 1, true, mono);
    assert_eq!(lines, ["aaa bb…"]);
    let lines = wrap_text_lines("aaa bbb ccc ddd", 70.0, 2, false, mono);
    assert_eq!(lines, ["aaa bbb", "ccc ddd"]);
    let lines = wrap_text_lines("aaa bbb ccc ddd eee", 70.0, 2, false, mono);
    assert_eq!(lines, ["aaa bbb", "ccc ddd"]);
}
