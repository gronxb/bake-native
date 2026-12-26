use super::{Node, flex_trimmed_text};
use std::borrow::Cow;

pub fn apply_text_transform<'a>(text: &'a str, mode: u8) -> Cow<'a, str> {
    match mode {
        1 => Cow::Owned(text.to_uppercase()),
        2 => Cow::Owned(text.to_lowercase()),
        3 => {
            let mut out = String::with_capacity(text.len());
            let mut cap_next = true;
            for ch in text.chars() {
                if ch.is_whitespace() {
                    cap_next = true;
                    out.push(ch);
                } else if cap_next {
                    for uc in ch.to_uppercase() {
                        out.push(uc);
                    }
                    cap_next = false;
                } else {
                    for lc in ch.to_lowercase() {
                        out.push(lc);
                    }
                }
            }
            Cow::Owned(out)
        }
        _ => Cow::Borrowed(text),
    }
}

fn is_cjk_breakable(ch: char) -> bool {
    let cp = ch as u32;
    (0x3040..=0x30FF).contains(&cp)
        || (0x3400..=0x4DBF).contains(&cp)
        || (0x4E00..=0x9FFF).contains(&cp)
        || (0xAC00..=0xD7AF).contains(&cp)
        || (0xF900..=0xFAFF).contains(&cp)
}

fn is_breakable_whitespace(ch: char) -> bool {
    ch.is_whitespace() && !matches!(ch, '\u{00A0}' | '\u{2007}' | '\u{202F}')
}

fn is_cjk_closing_punctuation(ch: char) -> bool {
    matches!(
        ch,
        '、' | '。' | '，' | '．' | '！' | '？' | '：' | '；' | '」' | '』' | '】' | '）' | '〉'
            | '》' | '〕' | '〗' | '〙' | '〛' | '］' | '｝'
    )
}

/// Split text into unbreakable inline segments for CSS `min-content` sizing.
///
/// - `break_all`: `word-break: break-all` or `overflow-wrap: anywhere` (breaks every
///   non-whitespace character, overriding `keep_all` per CSS Text Level 3).
/// - `keep_all`: `word-break: keep-all` (suppresses breaks between CJK/Hangul characters so
///   words stay intact unless separated by breakable whitespace, ZWSP, hyphens, or CJK closing
///   punctuation).
pub(super) fn min_content_tokens(text: &str, break_all: bool, keep_all: bool) -> Vec<&str> {
    let mut out = Vec::new();
    each_token(text, break_all, keep_all, |token| out.push(token));
    out
}

/// Gives `found` each token of `min_content_tokens`, in order, without an allocation.
pub(super) fn each_token<'a>(text: &'a str, break_all: bool, keep_all: bool, mut found: impl FnMut(&'a str)) {
    if break_all {
        for (idx, ch) in text.char_indices() {
            if !is_breakable_whitespace(ch) && ch != '\u{200B}' {
                found(&text[idx..idx + ch.len_utf8()]);
            }
        }
        return;
    }
    let mut seg_start: Option<usize> = None;
    for (idx, ch) in text.char_indices() {
        if is_breakable_whitespace(ch) || ch == '\u{200B}' {
            if let Some(s) = seg_start.take() {
                found(&text[s..idx]);
            }
        } else if !keep_all && is_cjk_breakable(ch) {
            if let Some(s) = seg_start.take() {
                found(&text[s..idx]);
            }
            found(&text[idx..idx + ch.len_utf8()]);
        } else if ch == '-' || ch == '\u{2010}' || (keep_all && is_cjk_closing_punctuation(ch)) {
            let start = seg_start.take().unwrap_or(idx);
            found(&text[start..idx + ch.len_utf8()]);
        } else if seg_start.is_none() {
            seg_start = Some(idx);
        }
    }
    if let Some(s) = seg_start {
        found(&text[s..]);
    }
}

/// Approximate relative width weight of a `min-content` candidate token so wide CJK/Hangul words
/// are not ranked below slightly longer narrow ASCII words when selecting top candidates.
pub(super) fn min_content_token_weight(token: &str) -> usize {
    token.chars().map(|ch| if is_cjk_breakable(ch) { 2 } else { 1 }).sum()
}

/// CSS Text §4.2: expand `\t` characters to tab stops of `tab_size` spaces in preserved
/// whitespace modes (`pre`, `pre-wrap`, `break-spaces`). Fast-path borrows when no tabs exist.
pub(super) fn expand_tabs<'a>(text: &'a str, white_space: u8, tab_size: u8) -> Cow<'a, str> {
    if !matches!(white_space, 2 | 3) || !text.contains('\t') {
        return Cow::Borrowed(text);
    }
    let stop = tab_size as usize;
    let mut out = String::with_capacity(text.len() + 8);
    let mut col = 0usize;
    for ch in text.chars() {
        if ch == '\t' {
            if stop > 0 {
                let spaces = stop - (col % stop);
                for _ in 0..spaces {
                    out.push(' ');
                }
                col += spaces;
            }
        } else if ch == '\n' || ch == '\r' {
            out.push(ch);
            col = 0;
        } else {
            out.push(ch);
            col += 1;
        }
    }
    Cow::Owned(out)
}

/// The text of `n` as it is laid out: transformed, with its tabs as spaces and the breaks that `word-break` adds. Without
/// an allocation when all this changes nothing.
pub(super) unsafe fn laid_out_text(n: &Node) -> Cow<'_, str> {
    fn then<'a>(text: Cow<'a, str>, step: impl for<'b> Fn(&'b str) -> Cow<'b, str>) -> Cow<'a, str> {
        match text {
            Cow::Borrowed(text) => step(text),
            Cow::Owned(text) => {
                let changed = match step(&text) {
                    Cow::Borrowed(same) if same.len() == text.len() => None,
                    other => Some(other.into_owned()),
                };
                Cow::Owned(changed.unwrap_or(text))
            }
        }
    }
    let i = &n.computed.inherited;
    let text = apply_text_transform(n.text.as_deref().unwrap_or(""), i.text_transform);
    let text = then(text, |text| expand_tabs(text, i.white_space, i.tab_size));
    let text = then(text, |text| Cow::Borrowed(flex_trimmed_text(n, text)));
    then(text, |text| apply_word_break_opportunities(text, i.word_break))
}

/// CSS Text 3 `word-break: break-all` (`word_break == 1`): insert zero-width space (`\u{200B}`)
/// soft wrap opportunities before any letter/digit after a letter/digit/non-opening punctuation
/// and before `-` after a letter/digit, matching Chromium and `bake-text` across hosts whose
/// native line breakers (`StaticLayout`, CoreText) do not expose a CSS `break-all` mode.
pub(super) fn apply_word_break_opportunities<'a>(text: &'a str, word_break: u8) -> Cow<'a, str> {
    if word_break != 1 || text.len() <= 1 {
        return Cow::Borrowed(text);
    }
    let is_opening = |c: char| {
        matches!(
            c,
            '(' | '[' | '{' | '«' | '‘' | '“' | '‹' | '〈' | '《' | '「' | '『' | '【' | '〔'
                | '〖' | '〘' | '〚' | '（' | '［' | '｛'
        )
    };
    let mut out = String::with_capacity(text.len() * 2);
    let mut prev: Option<char> = None;
    let mut inserted = false;
    for c in text.chars() {
        if let Some(p) = prev {
            let allow = (c.is_alphanumeric() && !p.is_whitespace() && !is_opening(p))
                || (c == '-' && p.is_alphanumeric());
            if allow {
                out.push('\u{200B}');
                inserted = true;
            }
        }
        out.push(c);
        prev = Some(c);
    }
    if inserted {
        Cow::Owned(out)
    } else {
        Cow::Borrowed(text)
    }
}

/// A line can be this much wider than the box when a text is balanced.
pub(super) const BALANCED_SLACK: f32 = 0.05;

/// CSS Text 4 `text-wrap: balance` (mode 2) and `text-wrap: pretty` (mode 3), matching Blink's
/// `ParagraphLineBreaker::Bisect` (<= 6 lines) and `ScoreLineBreaker` (tail <= 4 lines).
pub(super) fn balance_text_lines<F>(text: &str, available_w: f32, mode: u8, mut measure: F) -> Option<String>
where
    F: FnMut(&str) -> f32,
{
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.len() <= 1 || !available_w.is_finite() || available_w <= 1.0 {
        return None;
    }

    let join_range = |ws: &[&str], s: usize, e: usize| -> String { ws[s..e].join(" ") };

    let greedy_breaks = |ws: &[&str], max_w: f32, meas: &mut F| -> Vec<(usize, usize)> {
        let mut lines = Vec::new();
        let mut start = 0usize;
        let mut cur = String::new();
        for i in 0..ws.len() {
            if cur.is_empty() {
                cur.push_str(ws[i]);
                start = i;
            } else {
                let prev_len = cur.len();
                cur.push(' ');
                cur.push_str(ws[i]);
                if meas(&cur) > max_w + BALANCED_SLACK {
                    cur.truncate(prev_len);
                    lines.push((start, i));
                    cur.clear();
                    cur.push_str(ws[i]);
                    start = i;
                }
            }
        }
        if !cur.is_empty() {
            lines.push((start, ws.len()));
        }
        lines
    };

    let greedy = greedy_breaks(&words, available_w, &mut measure);
    let n_lines = greedy.len();
    if n_lines <= 1 {
        return None;
    }

    let chosen: Vec<(usize, usize)> = if mode == 2 {
        // Blink kMaxLinesToBalance = 6.
        if n_lines > 6 {
            return None;
        }
        let max_word = words.iter().map(|w| measure(w)).fold(0.0f32, f32::max);
        let mut lo = max_word.min(available_w);
        let mut hi = available_w;
        for _ in 0..14 {
            let mid = (lo + hi) * 0.5;
            if greedy_breaks(&words, mid, &mut measure).len() <= n_lines {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        let bal = greedy_breaks(&words, hi, &mut measure);
        if bal.len() > n_lines {
            return None;
        }
        bal
    } else if mode == 3 {
        let &(last_s, last_e) = greedy.last()?;
        let last_words = last_e - last_s;
        let last_w = measure(&join_range(&words, last_s, last_e));
        if last_words > 1 && last_w >= available_w * 0.4 {
            return None;
        }
        let k = n_lines.min(4);
        let w0 = greedy[n_lines - k].0;
        let tail = &words[w0..];
        let m = tail.len();
        if m <= k || m > 64 {
            return None;
        }
        // Precompute feasible line widths for tail[i..j].
        let mut line_w = vec![vec![-1.0f32; m + 1]; m];
        for i in 0..m {
            let mut buf = String::new();
            for j in (i + 1)..=m {
                if !buf.is_empty() {
                    buf.push(' ');
                }
                buf.push_str(tail[j - 1]);
                let w = measure(&buf);
                if j > i + 1 && w > available_w + BALANCED_SLACK {
                    break;
                }
                line_w[i][j] = w;
            }
        }
        let inf = f32::INFINITY;
        let mut dp = vec![vec![inf; m + 1]; k + 1];
        let mut prev = vec![vec![0usize; m + 1]; k + 1];
        dp[0][0] = 0.0;
        for l in 1..=k {
            for j in l..=m {
                for i in (l - 1)..j {
                    let w = line_w[i][j];
                    if w < 0.0 || !dp[l - 1][i].is_finite() {
                        continue;
                    }
                    let slack = (available_w - w).max(0.0);
                    let cost = dp[l - 1][i] + slack * slack;
                    if cost < dp[l][j] {
                        dp[l][j] = cost;
                        prev[l][j] = i;
                    }
                }
            }
        }
        if !dp[k][m].is_finite() {
            return None;
        }
        let mut tail_lines = Vec::with_capacity(k);
        let mut cur_j = m;
        for l in (1..=k).rev() {
            let i = prev[l][cur_j];
            tail_lines.push((w0 + i, w0 + cur_j));
            cur_j = i;
        }
        tail_lines.reverse();
        let mut out = greedy[..(n_lines - k)].to_vec();
        out.extend(tail_lines);
        out
    } else {
        return None;
    };

    if chosen == greedy {
        return None;
    }
    let out = chosen
        .into_iter()
        .map(|(s, e)| join_range(&words, s, e))
        .collect::<Vec<_>>()
        .join("\n");
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn min_content_keeps_words_and_breaks_at_hyphens_and_cjk() {
        let text = "한글 bake-core 合同";
        assert_eq!(
            min_content_tokens(text, false, false),
            ["한", "글", "bake-", "core", "合", "同"]
        );
        assert_eq!(min_content_tokens("é 한ab", true, false), ["é", "한", "a", "b"]);
    }

    #[test]
    fn min_content_keep_all_preserves_korean_and_cjk_words() {
        assert_eq!(
            min_content_tokens("안녕하세요 세계", false, true),
            ["안녕하세요", "세계"]
        );
        assert_eq!(
            min_content_tokens("안녕하세요 세계", false, false),
            ["안", "녕", "하", "세", "요", "세", "계"]
        );
        assert_eq!(
            min_content_tokens("한글 bake-core 合同", false, true),
            ["한글", "bake-", "core", "合同"]
        );
        assert_eq!(
            min_content_tokens("안녕-세계 한글foo 日本語\u{3000}漢字", false, true),
            ["안녕-", "세계", "한글foo", "日本語", "漢字"]
        );
        // `break_all` (`word-break: break-all` or `overflow-wrap: anywhere`) overrides `keep_all`.
        assert_eq!(
            min_content_tokens("안녕하세요 세계", true, true),
            ["안", "녕", "하", "세", "요", "세", "계"]
        );
    }

    #[test]
    fn min_content_handles_unicode_hyphen_nbsp_zwsp_and_cjk_punctuation() {
        // Unicode hyphen U+2010 breaks after itself like ASCII '-'.
        assert_eq!(
            min_content_tokens("안녕\u{2010}세계 bake\u{2010}core", false, true),
            ["안녕\u{2010}", "세계", "bake\u{2010}", "core"]
        );
        assert_eq!(
            min_content_tokens("bake\u{2010}core", false, false),
            ["bake\u{2010}", "core"]
        );
        // Non-breaking spaces (NBSP U+00A0, NNBSP U+202F) keep surrounding tokens joined.
        assert_eq!(
            min_content_tokens("foo\u{00A0}bar baz\u{202F}qux", false, false),
            ["foo\u{00A0}bar", "baz\u{202F}qux"]
        );
        assert_eq!(
            min_content_tokens("한글\u{00A0}단어 한글\u{202F}테스트", false, true),
            ["한글\u{00A0}단어", "한글\u{202F}테스트"]
        );
        // ZWSP U+200B is a soft wrap opportunity and is excluded from `break_all` tokens.
        assert_eq!(
            min_content_tokens("안녕\u{200B}하세요 hello\u{200B}world", false, true),
            ["안녕", "하세요", "hello", "world"]
        );
        assert_eq!(
            min_content_tokens("a\u{200B}-\u{200B}b", true, false),
            ["a", "-", "b"]
        );
        // Under `keep-all`, CJK closing/sentence punctuation allows breaking after itself.
        assert_eq!(
            min_content_tokens("東京。大阪、京都「日本」世界", false, true),
            ["東京。", "大阪、", "京都「日本」", "世界"]
        );
    }

    #[test]
    fn preserved_tabs_reset_at_newlines_and_count_characters() {
        let text = "한\tb\nxy\tz";
        assert_eq!(expand_tabs(text, 2, 4), "한   b\nxy  z");
        assert!(matches!(expand_tabs(text, 0, 4), Cow::Borrowed(_)));
        assert!(matches!(expand_tabs("no tab", 3, 4), Cow::Borrowed(_)));
    }

    #[test]
    fn a_single_word_needs_no_host_measurement() {
        assert_eq!(
            balance_text_lines("hello", 2.0, 2, |_| panic!("measured a single word")),
            None
        );
    }

    #[test]
    fn word_break_break_all_inserts_zwsp_between_breakable_chars() {
        assert!(matches!(apply_word_break_opportunities("abc", 0), Cow::Borrowed(_)));
        assert_eq!(
            apply_word_break_opportunities("ab/c (d)", 1),
            "a\u{200B}b/\u{200B}c (d)"
        );
        assert_eq!(
            apply_word_break_opportunities("a-b", 1),
            "a\u{200B}-\u{200B}b"
        );
    }
}
