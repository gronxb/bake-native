//! CSS nesting, lowered (CSS Nesting 1, as Chromium implements it): a style rule's block may hold
//! nested style rules (`&:hover { ... }`, `.child { ... }`, `> .x { ... }`) and nested conditional
//! rules (`@media (...) { ... }`, `@supports (-bake-native: true) { ... }`) among its declarations.
//! The parser ([`crate::stylesheet`]) and the lint ([`crate::lint`]) both walk a block with
//! [`split_body`] and resolve nested selectors with [`nest_selector`], so they agree on what a
//! nested rule means:
//!
//! - a nested style rule's selector gets the parent for `&` (`:is(parent)` unless the parent is
//!   one compound selector); without `&` it is relative to the parent (`& child`, `& > child`);
//! - a nested `@media` adds its condition to the enclosing ones (all must hold: `and`), and its
//!   declarations apply to the parent selector;
//! - declarations keep their order around nested rules (Chromium's nested declarations rules).

use cssparser::{Parser, Token};

/// One item of a style rule's block.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BodyItem {
    /// A declaration, `start..end` without the `;`.
    Decl(usize, usize),
    /// A nested rule: its prelude (`&:hover`, `@media (x)`) and the inside of its block.
    Rule { prelude: (usize, usize), body: (usize, usize) },
}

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

/// The declarations and nested rules of the block `start..end` (comments already blanked),
/// tokenized per W3C CSS Syntax Level 3 via `cssparser`.
pub(crate) fn split_body(b: &[u8], start: usize, end: usize) -> Vec<BodyItem> {
    let end = end.min(b.len());
    if start >= end {
        return Vec::new();
    }
    let Ok(slice) = std::str::from_utf8(&b[start..end]) else {
        return vec![BodyItem::Decl(start, end)];
    };
    let mut out = Vec::new();
    let push_decl = |out: &mut Vec<BodyItem>, s: usize, e: usize| {
        if s < e && b[s..e].iter().any(|c| !c.is_ascii_whitespace()) {
            out.push(BodyItem::Decl(s, e));
        }
    };
    let mut parser = Parser::new(slice);
    let mut item = 0usize;
    loop {
        let pos = parser.position().byte_index();
        let Ok(tok) = parser.next_including_whitespace_and_comments() else {
            break;
        };
        match tok {
            Token::Semicolon => {
                push_decl(&mut out, start + item, start + pos);
                item = parser.position().byte_index();
            }
            Token::ParenthesisBlock | Token::SquareBracketBlock | Token::Function(_) => {
                skip_nested_block(&mut parser);
            }
            Token::CurlyBracketBlock => {
                skip_nested_block(&mut parser);
                let after = parser.position().byte_index();
                let close = if after > pos + 1 && slice.as_bytes().get(after - 1) == Some(&b'}') {
                    after - 1
                } else {
                    after
                };
                // A custom property's value may hold a block (`--x: { a: b }`): a declaration.
                let head = slice[item..pos].trim_start();
                if head.starts_with("--") && head.contains(':') {
                    continue;
                }
                out.push(BodyItem::Rule {
                    prelude: (start + item, start + pos),
                    body: (start + pos + 1, start + close),
                });
                item = after;
            }
            _ => {}
        }
    }
    push_decl(&mut out, start + item, end);
    out
}

/// Whether the block `start..end` holds a nested rule.
pub(crate) fn has_nested_rule(b: &[u8], start: usize, end: usize) -> bool {
    b[start..end].contains(&b'{')
        && split_body(b, start, end).iter().any(|i| matches!(i, BodyItem::Rule { .. }))
}

/// Top-level parts of a selector list (split at commas outside parentheses, brackets, quotes).
fn split_list(s: &str) -> Vec<String> {
    crate::text::split_top_level(s, b',')
        .into_iter()
        .map(|p| crate::text::trim(&p).to_owned())
        .filter(|p| !p.is_empty())
        .collect()
}

/// `sel` is one compound selector (no combinator or whitespace outside parentheses / brackets).
fn is_compound(sel: &str) -> bool {
    let mut parser = Parser::new(sel);
    while let Ok(tok) = parser.next_including_whitespace_and_comments() {
        match tok {
            Token::ParenthesisBlock | Token::SquareBracketBlock | Token::Function(_) => {
                skip_nested_block(&mut parser);
            }
            Token::WhiteSpace(_) => return false,
            Token::Delim('>' | '+' | '~') => return false,
            _ => {}
        }
    }
    true
}

/// Replaces every top-level / functional-pseudo `&` token in `child` with the parent selector,
/// ignoring `&` inside attribute brackets, quoted strings, and escaped identifiers.
fn substitute_ampersand(child: &str, parent_first: &str, wrapped: &str, simple: bool) -> String {
    let mut out = String::with_capacity(child.len() + wrapped.len());
    let mut cursor = 0usize;

    fn walk(
        parser: &mut Parser<'_>,
        child: &str,
        parent_first: &str,
        wrapped: &str,
        simple: bool,
        cursor: &mut usize,
        out: &mut String,
    ) {
        loop {
            let pos = parser.position().byte_index();
            let Ok(tok) = parser.next_including_whitespace_and_comments() else {
                break;
            };
            match tok {
                Token::SquareBracketBlock | Token::CurlyBracketBlock => {
                    skip_nested_block(parser);
                }
                Token::ParenthesisBlock | Token::Function(_) => {
                    let _ = parser.parse_nested_block::<_, (), ()>(|nested| {
                        walk(nested, child, parent_first, wrapped, simple, cursor, out);
                        Ok(())
                    });
                }
                Token::Delim('&') => {
                    out.push_str(&child[*cursor..pos]);
                    let at_start = out.is_empty() || out.ends_with([' ', '>', '+', '~', '(', ',']);
                    if simple && !at_start {
                        // `.x&` with a parent compound: `:is()` keeps the two compounds apart.
                        out.push_str(&format!(":is({parent_first})"));
                    } else {
                        out.push_str(wrapped);
                    }
                    *cursor = parser.position().byte_index();
                }
                _ => {}
            }
        }
    }

    let mut parser = Parser::new(child);
    walk(&mut parser, child, parent_first, wrapped, simple, &mut cursor, &mut out);
    out.push_str(&child[cursor..]);
    out
}

/// A nested selector list resolved against its parent's (already resolved) selector list.
pub fn nest_selector(parent: &str, child: &str) -> String {
    let parents = split_list(parent);
    let simple = parents.len() == 1 && is_compound(&parents[0]);
    let wrapped = if parents.len() == 1 && simple {
        parents[0].clone()
    } else {
        format!(":is({})", parents.join(", "))
    };
    let first_parent = parents.first().map(String::as_str).unwrap_or("");
    split_list(child)
        .iter()
        .map(|c| {
            if !c.contains('&') {
                return format!("{wrapped} {c}");
            }
            substitute_ampersand(c, first_parent, &wrapped, simple)
        })
        .collect::<Vec<_>>()
        .join(", ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_selectors() {
        assert_eq!(nest_selector(".a", "&:hover"), ".a:hover");
        assert_eq!(nest_selector(".a", ".b"), ".a .b");
        assert_eq!(nest_selector(".a", "> .b, + .c"), ".a > .b, .a + .c");
        assert_eq!(nest_selector(".a .b", "&:hover"), ":is(.a .b):hover");
        assert_eq!(nest_selector(".a, .b", "& .c"), ":is(.a, .b) .c");
        assert_eq!(nest_selector("div", ".x&"), ".x:is(div)");
        assert_eq!(nest_selector(".a", ".x &"), ".x .a");
        assert_eq!(nest_selector(".a", "[data-x='&'] &"), "[data-x='&'] .a");
        assert_eq!(nest_selector(".a", r".\&x &"), r".\&x .a");
        assert_eq!(nest_selector(".카드", ".라벨&"), ".라벨:is(.카드)");
    }

    #[test]
    fn body_items() {
        let css = b"color: red; &:hover { color: blue } @media (x) { color: green; } margin: 0";
        let items = split_body(css, 0, css.len());
        assert_eq!(items.len(), 4);
        assert!(matches!(items[0], BodyItem::Decl(0, 10)));
        assert!(matches!(items[1], BodyItem::Rule { .. }));
        assert!(matches!(items[2], BodyItem::Rule { .. }));
        assert!(matches!(items[3], BodyItem::Decl(..)));
    }
}
