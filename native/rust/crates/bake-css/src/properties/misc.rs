//! Context-free parsers for `clip-path`, `cursor`, `font-feature-settings`,
//! `font-variation-settings`, and `text-decoration-line`.

use cssparser::{Parser, Token};

use crate::images;
use crate::lengths::{self, NON_NEG, parse_number};
use crate::text::{self, parse_int};
use crate::types::Length;

use super::spec::Spec;

/// Official CSS Basic User Interface Level 4 cursor keywords.
const CURSOR_KEYWORDS: &[&str] = &[
    "auto", "default", "none", "context-menu", "help", "pointer", "progress", "wait", "cell", "crosshair", "text",
    "vertical-text", "alias", "copy", "move", "no-drop", "not-allowed", "grab", "grabbing", "e-resize", "n-resize",
    "ne-resize", "nw-resize", "s-resize", "se-resize", "sw-resize", "w-resize", "ew-resize", "ns-resize",
    "nesw-resize", "nwse-resize", "col-resize", "row-resize", "all-scroll", "zoom-in", "zoom-out",
];

fn shape_probe_len(t: &str) -> Option<Length> {
    let e = lengths::parse_math_len(t)?;
    Some(if e.has_pct() { Length::Percent(0.0) } else { Length::Px(0.0) })
}

fn is_shape_radius(tok: &str) -> bool {
    let lt = text::lower(tok);
    matches!(lt.as_str(), "closest-side" | "farthest-side" | "closest-corner" | "farthest-corner")
        || lengths::spec(tok, NON_NEG).is_some()
}

fn valid_round_radii(tokens: &[String]) -> bool {
    if tokens.is_empty() {
        return false;
    }
    let mut before = 0usize;
    let mut after = 0usize;
    let mut seen_slash = false;
    for tok in tokens {
        if tok == "/" {
            if seen_slash || before == 0 {
                return false;
            }
            seen_slash = true;
            continue;
        }
        if lengths::spec(tok, NON_NEG).is_none() {
            return false;
        }
        if seen_slash {
            after += 1;
        } else {
            before += 1;
        }
    }
    (1..=4).contains(&before) && (!seen_slash || (1..=4).contains(&after))
}

fn split_at_keyword<'a>(tokens: &'a [String], kw: &str) -> Option<(&'a [String], Option<&'a [String]>)> {
    let mut pos: Option<usize> = None;
    for (i, tok) in tokens.iter().enumerate() {
        if text::lower(tok) == kw {
            if pos.is_some() {
                return None;
            }
            pos = Some(i);
        }
    }
    match pos {
        None => Some((tokens, None)),
        Some(i) => Some((&tokens[..i], Some(&tokens[i + 1..]))),
    }
}

fn parse_quoted_string_exact(raw: &str) -> Option<String> {
    let mut parser = Parser::new(raw);
    let s = match parser.next().ok()? {
        Token::QuotedString(s) => s.as_ref().to_owned(),
        _ => return None,
    };
    if parser.is_exhausted() { Some(s) } else { None }
}

fn is_valid_opentype_tag(tok: &str) -> bool {
    let Some(tag) = parse_quoted_string_exact(tok) else {
        return false;
    };
    let b = tag.as_bytes();
    b.len() == 4 && b.iter().all(|&c| (0x20..=0x7E).contains(&c))
}

/// Validates CSS Masking 1 / Shapes 1 `clip-path`: `none | url(...) | <basic-shape>`.
pub(crate) fn parse_clip_path(raw: &str) -> Option<Spec> {
    let t = text::lower(raw);
    if t == "none" {
        return Some(Spec::Kw("none".into()));
    }
    let (name, args) = text::function(raw)?;
    let valid = match name.as_str() {
        "url" => images::background_url(raw).is_some(),
        "inset" => {
            let tokens = text::components(args);
            let (offsets, round) = split_at_keyword(&tokens, "round")?;
            (1..=4).contains(&offsets.len())
                && offsets.iter().all(|o| lengths::spec(o, lengths::ANY).is_some())
                && round.is_none_or(valid_round_radii)
        }
        "circle" => {
            let tokens = text::components_ex(args, false);
            let (radii, at_pos) = split_at_keyword(&tokens, "at")?;
            let radii_ok = radii.is_empty() || (radii.len() == 1 && is_shape_radius(&radii[0]));
            let pos_ok = match at_pos {
                None => true,
                Some(p) if p.is_empty() => false,
                Some(p) => images::parse_position(&p.join(" "), &shape_probe_len).is_some(),
            };
            radii_ok && pos_ok
        }
        "ellipse" => {
            let tokens = text::components_ex(args, false);
            let (radii, at_pos) = split_at_keyword(&tokens, "at")?;
            let radii_ok = radii.is_empty() || (radii.len() == 2 && radii.iter().all(|r| is_shape_radius(r)));
            let pos_ok = match at_pos {
                None => true,
                Some(p) if p.is_empty() => false,
                Some(p) => images::parse_position(&p.join(" "), &shape_probe_len).is_some(),
            };
            radii_ok && pos_ok
        }
        "polygon" => {
            let parts = text::split_top_level(args, b',');
            if parts.is_empty() || parts.iter().any(|p| p.is_empty()) {
                return None;
            }
            let first_l = text::lower(&parts[0]);
            let coords = if matches!(first_l.as_str(), "nonzero" | "evenodd") {
                &parts[1..]
            } else {
                &parts[..]
            };
            !coords.is_empty()
                && coords.iter().all(|pair| {
                    let cs = text::components_ex(pair, false);
                    cs.len() == 2 && cs.iter().all(|c| lengths::spec(c, lengths::ANY).is_some())
                })
        }
        "path" => {
            let parts = text::split_top_level(args, b',');
            let path_tok = match parts.as_slice() {
                [s] => s,
                [rule, s] if matches!(text::lower(rule).as_str(), "nonzero" | "evenodd") => s,
                _ => return None,
            };
            parse_quoted_string_exact(path_tok).is_some_and(|s| !s.trim().is_empty())
        }
        "rect" => {
            let tokens = text::components(args);
            let (sides, round) = split_at_keyword(&tokens, "round")?;
            sides.len() == 4
                && sides.iter().all(|s| text::lower(s) == "auto" || lengths::spec(s, lengths::ANY).is_some())
                && round.is_none_or(valid_round_radii)
        }
        "xywh" => {
            let tokens = text::components(args);
            let (box_vals, round) = split_at_keyword(&tokens, "round")?;
            box_vals.len() == 4
                && lengths::spec(&box_vals[0], lengths::ANY).is_some()
                && lengths::spec(&box_vals[1], lengths::ANY).is_some()
                && lengths::spec(&box_vals[2], NON_NEG).is_some()
                && lengths::spec(&box_vals[3], NON_NEG).is_some()
                && round.is_none_or(valid_round_radii)
        }
        _ => false,
    };
    valid.then_some(Spec::Raw(Some(t)))
}

/// Validates CSS UI 4 `cursor`: `[ <url> [ <x> <y> ]? , ]* <cursor-keyword>`.
pub(crate) fn parse_cursor(raw: &str) -> Option<Spec> {
    let parts = text::split_top_level(raw, b',');
    if parts.is_empty() || parts.iter().any(|p| p.is_empty()) {
        return None;
    }
    let last = text::lower(parts.last()?);
    if !CURSOR_KEYWORDS.contains(&last.as_str()) {
        return None;
    }
    for prefix in &parts[..parts.len() - 1] {
        let toks = text::components_ex(prefix, false);
        match toks.as_slice() {
            [u] => {
                images::background_url(u)?;
            }
            [u, x, y] => {
                images::background_url(u)?;
                text::number(x)?;
                text::number(y)?;
            }
            _ => return None,
        }
    }
    Some(Spec::Kw(last))
}

/// Validates CSS Fonts 4 `font-feature-settings`: `normal | <feature-tag-value>#`.
pub(crate) fn parse_font_feature_settings(raw: &str) -> Option<Spec> {
    let t = text::lower(raw);
    if t == "normal" {
        return Some(Spec::Kw("normal".into()));
    }
    let parts = text::split_top_level(raw, b',');
    if parts.is_empty() || parts.iter().any(|p| p.is_empty()) {
        return None;
    }
    for part in &parts {
        let toks = text::components_ex(part, false);
        match toks.as_slice() {
            [tag] if is_valid_opentype_tag(tag) => {}
            [tag, val] if is_valid_opentype_tag(tag) => {
                let lv = text::lower(val);
                let ok = matches!(lv.as_str(), "on" | "off") || parse_int(&lv).is_some_and(|n| n >= 0);
                if !ok {
                    return None;
                }
            }
            _ => return None,
        }
    }
    Some(Spec::Raw(Some(t)))
}

/// Validates CSS Fonts 4 `font-variation-settings`: `normal | [ <opentype-tag> <number> ]#`.
pub(crate) fn parse_font_variation_settings(raw: &str) -> Option<Spec> {
    let t = text::lower(raw);
    if t == "normal" {
        return Some(Spec::Kw("normal".into()));
    }
    let parts = text::split_top_level(raw, b',');
    if parts.is_empty() || parts.iter().any(|p| p.is_empty()) {
        return None;
    }
    for part in &parts {
        let toks = text::components_ex(part, false);
        match toks.as_slice() {
            [tag, val] if is_valid_opentype_tag(tag) && parse_number(val).is_some() => {}
            _ => return None,
        }
    }
    Some(Spec::Raw(Some(t)))
}

/// Validates CSS Text Decoration 4 `text-decoration-line`:
/// `none | [ underline || overline || line-through || blink ] | spelling-error | grammar-error`.
pub(crate) fn parse_text_decoration_line(t: &str) -> Option<Spec> {
    if matches!(t, "none" | "spelling-error" | "grammar-error") {
        return Some(Spec::Decoration { underline: false, line_through: false, overline: false });
    }
    let words = text::split_spaces(t);
    if words.is_empty() {
        return None;
    }
    let (mut u, mut l, mut o, mut b) = (false, false, false, false);
    for w in words {
        match w {
            "underline" if !u => u = true,
            "line-through" if !l => l = true,
            "overline" if !o => o = true,
            "blink" if !b => b = true,
            _ => return None,
        }
    }
    Some(Spec::Decoration { underline: u, line_through: l, overline: o })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clip_path_basic_shapes_accept_valid_and_reject_malformed() {
        assert!(parse_clip_path("none").is_some());
        assert!(parse_clip_path("inset(50%)").is_some());
        assert!(parse_clip_path("inset(10px 20px round 5px / 10px)").is_some());
        assert!(parse_clip_path("circle(50%)").is_some());
        assert!(parse_clip_path("circle(closest-side at 20% 30%)").is_some());
        assert!(parse_clip_path("ellipse(10px 20px at center)").is_some());
        assert!(parse_clip_path("polygon(evenodd, 0% 0%, 100% 0%, 50% 100%)").is_some());
        assert!(parse_clip_path("path(nonzero, \"M 0 0 L 10 10 Z\")").is_some());
        assert!(parse_clip_path("rect(0px 10px 20px auto round 4px)").is_some());
        assert!(parse_clip_path("xywh(0px 5px 100% 50%)").is_some());

        for bad in [
            "inset()",
            "inset(1% 2% 3% 4% 5%)",
            "inset(123)",
            "inset(0px round)",
            "inset(0px round / 1px)",
            "inset(10px round -20px)",
            "circle(-10px at 20px 30px)",
            "circle(10% 20%)",
            "circle(at)",
            "ellipse(1% 2% top right)",
            "ellipse(10% -20% at 30% 40%)",
            "polygon(1%)",
            "polygon(round 1px, 1px 2px)",
            "path(\" \")",
            "path(evenodd, \"\")",
            "path(\"m 0 0\", nonzero)",
            "rect(0px 1% auto)",
            "xywh(0px 1% 2em)",
        ] {
            assert!(parse_clip_path(bad).is_none(), "expected invalid clip-path: {bad}");
        }
    }

    #[test]
    fn cursor_validates_keywords_and_url_hotspots() {
        assert_eq!(parse_cursor("pointer"), Some(Spec::Kw("pointer".into())));
        assert_eq!(parse_cursor("url(\"a.png\") 4 8, copy"), Some(Spec::Kw("copy".into())));
        assert_eq!(parse_cursor("url(a.png), pointer"), Some(Spec::Kw("pointer".into())));

        for bad in [
            "en-resize",
            "1 2 url(\"https://example.com/\"), copy",
            "url(\"https://example.com/\") 1, pointer",
            "url(\"https://example.com/\") 1px 2px, copy",
            "linear-gradient(red), pointer",
        ] {
            assert!(parse_cursor(bad).is_none(), "expected invalid cursor: {bad}");
        }
    }

    #[test]
    fn font_settings_and_text_decoration_line_validation() {
        assert!(parse_font_feature_settings("\"tnum\"").is_some());
        assert!(parse_font_feature_settings("\"liga\" on, \"smcp\" 2").is_some());
        for bad in ["\"aaaaa\"", "\"aaaa\" 1.5", "\"aaaa\",", ",\"aaaa\"", "\"c2sc\", normal", "\"tnum\" \"hist\""] {
            assert!(parse_font_feature_settings(bad).is_none(), "expected invalid feature-settings: {bad}");
        }

        assert!(parse_font_variation_settings("\"wght\" 600, 'wdth' 85.5").is_some());
        for bad in ["\"XHGT\"", "\"XHGTX\" 0.7", "'wght' 100px", "'wght' 200,", "'abcd\" 123", "'wght' 42%"] {
            assert!(parse_font_variation_settings(bad).is_none(), "expected invalid variation-settings: {bad}");
        }

        assert!(parse_text_decoration_line("underline line-through").is_some());
        assert!(parse_text_decoration_line("spelling-error").is_some());
        for bad in ["underline underline", "spelling-error overline", "spelling-error grammar-error", "none underline"] {
            assert!(parse_text_decoration_line(bad).is_none(), "expected invalid text-decoration-line: {bad}");
        }
    }
}
