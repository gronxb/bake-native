//! CSS Syntax Level 3 tokenization and balanced-block scanning backed by `cssparser`.
//!
//! Replaces hand-rolled byte scanners for rule preludes, brace matching, and top-level
//! `;`/`,` splitting so escapes (`\{`), comments, balanced blocks, and `<bad-string-token>`
//! newline termination follow W3C CSS Syntax Module Level 3 strictly.

use cssparser::{Parser, Token};

use crate::text;

/// Advances past any balanced nested block (`(...)`, `[...]`, `{...}`, `fn(...)`) inside `parser`.
fn skip_nested_block(parser: &mut Parser<'_>) {
    let _ = parser.parse_nested_block::<_, (), ()>(|nested| {
        while let Ok(tok) = nested.next_including_whitespace_and_comments() {
            if matches!(
                tok,
                Token::ParenthesisBlock
                    | Token::SquareBracketBlock
                    | Token::CurlyBracketBlock
                    | Token::Function(_)
            ) {
                skip_nested_block(nested);
            }
        }
        Ok(())
    });
}

/// Scans forward from `start` within `b[..end]` to the first top-level `{`, `;`, or `}`
/// according to CSS Syntax Level 3 tokenization (respecting escapes like `\{`, quoted strings,
/// newline-terminated `<bad-string-token>`, comments, and nested `()`/`[]` blocks).
pub(crate) fn scan_prelude(b: &[u8], start: usize, end: usize) -> usize {
    let end = end.min(b.len());
    if start >= end {
        return end;
    }
    let Ok(slice) = std::str::from_utf8(&b[start..end]) else {
        return fallback_scan_prelude(b, start, end);
    };
    let mut parser = Parser::new(slice);
    loop {
        let pos = parser.position().byte_index();
        let Ok(tok) = parser.next_including_whitespace_and_comments() else {
            return end;
        };
        match tok {
            Token::CurlyBracketBlock | Token::Semicolon | Token::CloseCurlyBracket => {
                return start + pos;
            }
            Token::ParenthesisBlock | Token::SquareBracketBlock | Token::Function(_) => {
                skip_nested_block(&mut parser);
            }
            _ => {}
        }
    }
}

/// Given `open` pointing at `{`, returns the byte index of its matching `}` within `b[..end]`
/// (or `end` when unclosed), using CSS Syntax Level 3 block matching.
pub(crate) fn matching_brace(b: &[u8], open: usize, end: usize) -> usize {
    let end = end.min(b.len());
    if open >= end || b[open] != b'{' {
        return end;
    }
    let Ok(slice) = std::str::from_utf8(&b[open..end]) else {
        return fallback_matching_brace(b, open, end);
    };
    let mut parser = Parser::new(slice);
    if matches!(parser.next_including_whitespace_and_comments(), Ok(Token::CurlyBracketBlock)) {
        skip_nested_block(&mut parser);
        let after = parser.position().byte_index();
        if after > 1 && slice.as_bytes().get(after - 1) == Some(&b'}') {
            return open + after - 1;
        }
    }
    end
}

/// Splits `s` on top-level `sep` (`b';'` or `b','`), skipping balanced `()`, `[]`, `{}` blocks,
/// strings, `<bad-string-token>`, comments, and backslash escapes per CSS Syntax Level 3.
pub(crate) fn split_top_level(s: &str, sep: u8) -> Vec<String> {
    let mut parser = Parser::new(s);
    let mut parts = Vec::new();
    let mut start = 0usize;
    loop {
        let pos = parser.position().byte_index();
        let Ok(tok) = parser.next_including_whitespace_and_comments() else {
            break;
        };
        let is_sep = match (sep, tok) {
            (b';', Token::Semicolon) => true,
            (b',', Token::Comma) => true,
            _ => false,
        };
        if is_sep {
            parts.push(text::trim(&s[start..pos]).to_owned());
            start = parser.position().byte_index();
        } else if matches!(
            tok,
            Token::ParenthesisBlock
                | Token::SquareBracketBlock
                | Token::CurlyBracketBlock
                | Token::Function(_)
        ) {
            skip_nested_block(&mut parser);
        }
    }
    parts.push(text::trim(&s[start..]).to_owned());
    parts
}

/// Splits a declaration list on top-level `;` per CSS Syntax Level 3, dropping any declaration
/// that contains a `<bad-string-token>`, `<bad-url-token>`, or a top-level `{ ... }` block.
pub(crate) fn split_declarations(s: &str) -> Vec<&str> {
    let mut parser = Parser::new(s);
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut bad = false;
    fn nested_has_bad(parser: &mut Parser<'_>) -> bool {
        let mut found = false;
        let _ = parser.parse_nested_block::<_, (), ()>(|nested| {
            while let Ok(tok) = nested.next_including_whitespace_and_comments() {
                match tok {
                    Token::BadString(_) | Token::BadUrl(_) => found = true,
                    Token::ParenthesisBlock
                    | Token::SquareBracketBlock
                    | Token::CurlyBracketBlock
                    | Token::Function(_) => {
                        if nested_has_bad(nested) {
                            found = true;
                        }
                    }
                    _ => {}
                }
            }
            Ok(())
        });
        found
    }
    loop {
        let pos = parser.position().byte_index();
        let Ok(tok) = parser.next_including_whitespace_and_comments() else {
            break;
        };
        match tok {
            Token::Semicolon => {
                if !bad {
                    let trimmed = text::trim(&s[start..pos]);
                    if !trimmed.is_empty() {
                        parts.push(trimmed);
                    }
                }
                start = parser.position().byte_index();
                bad = false;
            }
            Token::BadString(_) | Token::BadUrl(_) => bad = true,
            Token::CurlyBracketBlock => {
                bad = true;
                skip_nested_block(&mut parser);
            }
            Token::ParenthesisBlock | Token::SquareBracketBlock | Token::Function(_) => {
                if nested_has_bad(&mut parser) {
                    bad = true;
                }
            }
            _ => {}
        }
    }
    if !bad {
        let trimmed = text::trim(&s[start..]);
        if !trimmed.is_empty() {
            parts.push(trimmed);
        }
    }
    parts
}

/// Splits `b[start..end]` on top-level `;` per CSS Syntax Level 3, returning exact `(s, e)` byte
/// spans within `b` so diagnostics keep exact source line/column offsets.
pub(crate) fn split_declaration_spans(b: &[u8], start: usize, end: usize) -> Vec<(usize, usize)> {
    let end = end.min(b.len());
    if start >= end {
        return Vec::new();
    }
    let Ok(slice) = std::str::from_utf8(&b[start..end]) else {
        return vec![(start, end)];
    };
    let mut parser = Parser::new(slice);
    let mut spans = Vec::new();
    let mut item_start = 0usize;
    loop {
        let pos = parser.position().byte_index();
        let Ok(tok) = parser.next_including_whitespace_and_comments() else {
            break;
        };
        match tok {
            Token::Semicolon => {
                spans.push((start + item_start, start + pos));
                item_start = parser.position().byte_index();
            }
            Token::ParenthesisBlock
            | Token::SquareBracketBlock
            | Token::CurlyBracketBlock
            | Token::Function(_) => {
                skip_nested_block(&mut parser);
            }
            _ => {}
        }
    }
    if item_start < slice.len() {
        spans.push((start + item_start, end));
    }
    spans
}

/// Collects every CSS function name (`fn(...)`, lowercased) appearing anywhere inside `value`
/// using CSS Syntax Level 3 tokenization (ignoring strings, comments, and escaped characters).
#[cfg(test)]
pub(crate) fn collect_function_names(value: &str) -> Vec<String> {
    fn walk(parser: &mut Parser<'_>, out: &mut Vec<String>) {
        while let Ok(tok) = parser.next_including_whitespace_and_comments() {
            match tok {
                Token::Function(name) => {
                    out.push(name.to_ascii_lowercase());
                    let _ = parser.parse_nested_block::<_, (), ()>(|nested| {
                        walk(nested, out);
                        Ok(())
                    });
                }
                Token::ParenthesisBlock | Token::SquareBracketBlock | Token::CurlyBracketBlock => {
                    let _ = parser.parse_nested_block::<_, (), ()>(|nested| {
                        walk(nested, out);
                        Ok(())
                    });
                }
                _ => {}
            }
        }
    }
    let mut parser = Parser::new(value);
    let mut out = Vec::new();
    walk(&mut parser, &mut out);
    out
}

fn fallback_scan_prelude(b: &[u8], start: usize, end: usize) -> usize {
    let mut j = start;
    let mut depth = 0i32;
    let mut quote: u8 = 0;
    while j < end {
        let c = b[j];
        if quote != 0 {
            if c == b'\\' {
                j += 2;
                continue;
            }
            if c == quote || c == b'\n' || c == b'\r' {
                quote = 0;
            }
        } else if c == b'\\' {
            j += 2;
            continue;
        } else {
            match c {
                b'"' | b'\'' => quote = c,
                b'(' | b'[' => depth += 1,
                b')' | b']' => depth = (depth - 1).max(0),
                b'{' | b';' | b'}' if depth == 0 => return j,
                _ => {}
            }
        }
        j += 1;
    }
    end
}

fn fallback_matching_brace(b: &[u8], open: usize, end: usize) -> usize {
    let mut j = open + 1;
    let mut depth = 1i32;
    let mut quote: u8 = 0;
    while j < end {
        let c = b[j];
        if quote != 0 {
            if c == b'\\' {
                j += 2;
                continue;
            }
            if c == quote || c == b'\n' || c == b'\r' {
                quote = 0;
            }
        } else if c == b'\\' {
            j += 2;
            continue;
        } else if c == b'"' || c == b'\'' {
            quote = c;
        } else if c == b'{' {
            depth += 1;
        } else if c == b'}' {
            depth -= 1;
            if depth == 0 {
                return j;
            }
        }
        j += 1;
    }
    end
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_prelude_skips_escaped_braces_and_nested_blocks() {
        let css = b".a\\{b[data-x=\"a{b};c\"] { color: red; }";
        let idx = scan_prelude(css, 0, css.len());
        assert_eq!(&css[idx..idx + 1], b"{");
        assert_eq!(std::str::from_utf8(&css[..idx]).unwrap().trim(), ".a\\{b[data-x=\"a{b};c\"]");
    }

    #[test]
    fn matching_brace_recovers_from_unclosed_string_at_newline() {
        let css = b".a { --bad: \"unterminated\n} .a { color: rgb(12, 34, 56); }";
        let open = scan_prelude(css, 0, css.len());
        let close = matching_brace(css, open, css.len());
        assert_eq!(css[close], b'}');
        assert!(std::str::from_utf8(&css[close + 1..]).unwrap().trim().starts_with(".a { color:"));
    }

    #[test]
    fn split_declarations_drops_bad_string_and_keeps_following_declaration() {
        let decls = split_declarations("--bad: \"unterminated\n; color: rgb(12, 34, 56);");
        assert_eq!(decls, vec!["color: rgb(12, 34, 56)"]);
    }

    #[test]
    fn quoted_brace_inside_custom_property_is_valid_declaration() {
        assert_eq!(split_declarations("--label: \"a { b }\"; .nested { color: red; }"), vec!["--label: \"a { b }\""]);
    }

    #[test]
    fn split_declaration_spans_preserves_offsets_across_strings_and_functions() {
        let src = b"content: \"a;b\"; filter: drop-shadow(0 0 2px rgb(1, 2, 3)); color: red";
        let spans = split_declaration_spans(src, 0, src.len());
        let texts: Vec<&str> = spans.iter().map(|&(s, e)| std::str::from_utf8(&src[s..e]).unwrap().trim()).collect();
        assert_eq!(
            texts,
            vec!["content: \"a;b\"", "filter: drop-shadow(0 0 2px rgb(1, 2, 3))", "color: red"]
        );
    }

    #[test]
    fn collect_function_names_ignores_strings_and_recurses_nested_calls() {
        let fns = collect_function_names("blur(calc(2px + var(--r))) drop-shadow(0 0 4px rgb(0 0 0)) \"sepia(1)\"");
        assert_eq!(fns, vec!["blur", "calc", "var", "drop-shadow", "rgb"]);
    }
}
