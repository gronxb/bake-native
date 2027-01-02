//! Which elements a selector can match: the boxes of the page, and what is left of it without the states.

use super::PAGE_BOXES;
use crate::text;

/// What each selector of a list says about the element itself, without the elements around it.
fn subjects(list: &str) -> Vec<String> {
    let subject = |one: &String| {
        let one = text::trim(one);
        let (mut start, mut depth, mut quote, mut skip) = (0, 0, None, false);
        for (i, c) in one.char_indices() {
            match (c, quote) {
                _ if skip => skip = false,
                ('\\', _) => skip = true,
                (_, Some(end)) => quote = (c != end).then_some(end),
                ('"' | '\'', None) => quote = Some(c),
                ('(' | '[', None) => depth += 1,
                (')' | ']', None) => depth -= 1,
                (' ' | '\t' | '\n' | '>' | '+' | '~', None) if depth == 0 => start = i + 1,
                _ => {}
            }
        }
        one[start..].to_ascii_lowercase()
    };
    text::split_top_level(list, b',').iter().map(subject).collect()
}

/// Whether a selector can match `html`, `body` or `#root`. Also true when unsure. `inside`: `&` can be one of them.
pub(super) fn can_be_page(list: &str, inside: bool) -> bool {
    /// What belongs to an element, and the states that only a control has.
    const OTHERS: [&str; 10] = ["before", "after", "first-line", "first-letter", "focus", "focus-visible", "-moz-focusring",
        "disabled", "enabled", "checked"];
    const ENDS: [char; 5] = ['.', '#', '[', ':', '('];
    subjects(list).iter().any(|subject| {
        let (name, mut rest) = subject.split_at(subject.find(ENDS).unwrap_or(subject.len()));
        match name {
            // `#root` is a `div`.
            "" | "*" | "html" | "body" | "div" => {}
            "&" if inside => {}
            _ if name.contains(['\\', '|']) => return true,
            _ => return false,
        }
        let named = !matches!(name, "" | "*" | "div") || subject.contains(":root") || subject.contains("#root");
        while let Some(kind) = rest.chars().next() {
            let (name, next) = rest[1..].split_at(rest[1..].find(ENDS).unwrap_or(rest.len() - 1));
            rest = next;
            match kind {
                // The others have no class and no attribute here.
                '.' | '[' => return named,
                '#' if name == "root" => {}
                '#' => return name.contains('\\'),
                ':' if name.is_empty() || OTHERS.contains(&name) => return false,
                ':' if next.starts_with('(') => {
                    let Some(end) = text::matching_paren(next.as_bytes(), 0) else { return true };
                    if matches!(name, "is" | "where") && !can_be_page(&next[1..end], inside) {
                        return false;
                    }
                    rest = &next[end + 1..];
                }
                ':' => {}
                _ => return true,
            }
        }
        true
    })
}

/// Whether a nested selector matches nothing but the element around it. Another one in the list can be anything.
pub(super) fn is_itself(list: &str) -> bool {
    text::split_top_level(list, b',').iter().all(|one| {
        let one = text::trim(one);
        one.starts_with('&') && !one.contains([' ', '\t', '\n', '\r', '>', '+', '~'])
    })
}

/// Whether a selector matches nothing but `html`, `body` and `#root`.
pub(super) fn is_only_page(list: &str) -> bool {
    subjects(list).iter().all(|subject| {
        PAGE_BOXES.iter().any(|name| {
            subject.strip_prefix(name).is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        })
    })
}

/// The selector without the states in it, so it matches whatever it can match in one of them. False: it had some. An
/// empty one: the name of a state has an escape, which is not read here.
///
/// Only what the tree alone decides is certain. Any other name is a state, also one that nobody knows here: a browser
/// drops the whole rule for it. The engine never finds an `:empty` element. What is for the first letter or the first
/// line counts for the whole element, because the engine has no box for these.
pub(super) fn without_states(selector: &str) -> (String, bool) {
    const ANY: &str = ":not(#--bake-nothing)";
    const PARTS: [&str; 7] = ["before", "after", "placeholder", "selection", "marker", "backdrop", "file-selector-button"];
    const CERTAIN: [&str; 10] = ["root", "host", "first-child", "last-child", "only-child", "first-of-type", "last-of-type",
        "only-of-type", "before", "after"];
    let (mut out, mut certain) = (String::with_capacity(selector.len()), true);
    let (mut rest, mut inside, mut quote) = (selector, false, None);
    while let Some(c) = rest.chars().next() {
        let mut end = c.len_utf8();
        match (c, quote) {
            ('\\', _) => end += rest[1..].chars().next().map_or(0, char::len_utf8),
            (_, Some(close)) => quote = (c != close).then_some(close),
            ('"' | '\'', None) => quote = Some(c),
            ('[' | ']', None) => inside = c == '[',
            (':', None) if !inside => {
                let name_at = if rest[1..].starts_with(':') { 2 } else { 1 };
                let name_end = rest[name_at..]
                    .find(|c: char| c.is_ascii() && !(c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '\\')))
                    .map_or(rest.len(), |n| name_at + n);
                let name = rest[name_at..name_end].to_ascii_lowercase();
                if name.contains('\\') {
                    return (String::new(), false);
                }
                end = name_end;
                let mut args = None;
                if rest[name_end..].starts_with('(') {
                    let Some(close) = text::matching_paren(rest.as_bytes(), name_end) else { return (ANY.to_owned(), false) };
                    let inner = without_states(&rest[name_end + 1..close]);
                    if inner == (String::new(), false) {
                        return inner;
                    }
                    args = Some(inner);
                    end = close + 1;
                }
                // `::-moz-…`: see `Sheet::block`.
                let known = (name_at == 2 && (PARTS.contains(&name.as_str()) || ["-webkit-", "-moz-", "-ms-"].iter().any(|prefix| name.starts_with(prefix))))
                    || match &args {
                        Some((inner, sure)) if matches!(name.as_str(), "is" | "where" | "has") => {
                            out.push_str(&format!("{}({inner})", &rest[..name_end]));
                            certain &= sure;
                            rest = &rest[end..];
                            continue;
                        }
                        // Without the state, a `:not()` would match less.
                        Some((_, sure)) => *sure && (name == "not" || name.starts_with("nth-")),
                        None => CERTAIN.contains(&name.as_str()),
                    };
                if !known {
                    out.push_str(ANY);
                    certain = false;
                    rest = &rest[end..];
                    continue;
                }
            }
            _ => {}
        }
        out.push_str(&rest[..end]);
        rest = &rest[end..];
    }
    (out, certain)
}
