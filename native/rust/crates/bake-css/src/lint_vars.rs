//! Pure `var()` candidate expansion for fail-closed build-time CSS linting.
//!
//! Given a property value containing one or more `var(...)` calls and the map of all declared
//! custom property values across the project's stylesheets, expands candidate resolved strings
//! for static validation without needing any host or DOM state.

use crate::lint_custom_prop::Vars;
use crate::text;

/// `value` with every `var()` replaced, once per combination of declared values (and fallbacks).
/// Empty when a `var()` has neither: a value set at run time (inline style) is not checked.
///
/// Sequential sibling `var()` calls (e.g. Tailwind's 5-slot `font-variant-numeric`) do not consume
/// nesting depth; only recursive expansion of a custom property's own value increments `nest_depth`.
/// When the cartesian product exceeds 64 combinations, every slot's distinct candidates are still
/// swept individually with default/fallback values in the other slots so no unsupported value can
/// fail open behind the cap.
pub(crate) fn substitutions(value: &str, vars: &Vars, nest_depth: u32) -> Vec<String> {
    let mut active = Vec::new();
    substitutions_inner(value, vars, nest_depth, &mut active)
}

fn substitutions_inner(value: &str, vars: &Vars, nest_depth: u32, active: &mut Vec<String>) -> Vec<String> {
    const MAX_NEST_DEPTH: u32 = 8;
    const MAX_CARTESIAN: usize = 64;

    if nest_depth > MAX_NEST_DEPTH {
        return Vec::new();
    }

    // Split `value` into literal spans and top-level `var(...)` slots.
    let mut literals: Vec<&str> = Vec::new();
    let mut slots: Vec<(String, Option<String>)> = Vec::new();
    let mut cursor = 0usize;
    let b = value.as_bytes();
    while cursor < b.len() {
        let lower_rest = text::lower(&value[cursor..]);
        let Some(rel) = lower_rest.find("var(") else { break };
        let at = cursor + rel;
        let Some(close) = text::matching_paren(b, at + 3) else { return Vec::new() };
        literals.push(&value[cursor..at]);
        let args = &value[at + 4..close];
        let parts = text::split_top_level(args, b',');
        let name = text::trim(parts.first().map(String::as_str).unwrap_or("")).to_owned();
        let fallback = args.find(',').map(|c| text::trim(&args[c + 1..]).to_owned());
        slots.push((name, fallback));
        cursor = close + 1;
    }
    if slots.is_empty() {
        return vec![value.to_owned()];
    }
    literals.push(&value[cursor..]);

    // Expand each slot's declared values + fallback independently.
    let mut slot_values: Vec<Vec<String>> = Vec::with_capacity(slots.len());
    let mut slot_defaults: Vec<String> = Vec::with_capacity(slots.len());
    for (name, fallback) in slots {
        let mut expanded: Vec<String> = Vec::new();
        let push_unique = |list: &mut Vec<String>, s: String| {
            if !list.contains(&s) {
                list.push(s);
            }
        };
        if !active.iter().any(|a| a == &name) {
            if let Some(decls) = vars.get(&name) {
                active.push(name.clone());
                for d in decls {
                    for r in substitutions_inner(d, vars, nest_depth + 1, active) {
                        push_unique(&mut expanded, r);
                    }
                }
                active.pop();
            }
        }
        let mut default_val: Option<String> = None;
        if let Some(fb) = fallback {
            for r in substitutions_inner(&fb, vars, nest_depth + 1, active) {
                if default_val.is_none() {
                    default_val = Some(r.clone());
                }
                push_unique(&mut expanded, r);
            }
        }
        if expanded.is_empty() {
            return Vec::new();
        }
        let def = default_val.unwrap_or_else(|| expanded[0].clone());
        slot_defaults.push(def);
        slot_values.push(expanded);
    }

    // CSS Variables Level 1: adjacent `var()` calls (e.g. minified `var(--a)var(--b)`)
    // remain separate tokens and must not glue into a single identifier/dimension.
    fn push_piece(out: &mut String, piece: &str) {
        if piece.is_empty() {
            return;
        }
        if let (Some(&prev), Some(&next)) = (out.as_bytes().last(), piece.as_bytes().first())
            && !prev.is_ascii_whitespace()
            && !matches!(prev, b'(' | b'[' | b',' | b'/' | b':' | b';')
            && !next.is_ascii_whitespace()
            && !matches!(next, b')' | b']' | b',' | b'/' | b':' | b';')
        {
            out.push(' ');
        }
        out.push_str(piece);
    }

    let build = |chosen: &[&str]| -> String {
        let mut s = String::new();
        for (i, c) in chosen.iter().enumerate() {
            push_piece(&mut s, literals[i]);
            push_piece(&mut s, c);
        }
        push_piece(&mut s, literals[chosen.len()]);
        s
    };

    let mut total: usize = 1;
    for sv in &slot_values {
        total = total.saturating_mul(sv.len());
    }

    let mut out: Vec<String> = Vec::new();
    let mut chosen: Vec<&str> = Vec::with_capacity(slot_values.len());
    fn emit_cartesian<'a>(
        idx: usize,
        slot_values: &'a [Vec<String>],
        chosen: &mut Vec<&'a str>,
        build: &dyn Fn(&[&str]) -> String,
        out: &mut Vec<String>,
        limit: usize,
    ) {
        if out.len() >= limit {
            return;
        }
        if idx == slot_values.len() {
            let s = build(chosen);
            if !out.contains(&s) {
                out.push(s);
            }
            return;
        }
        for v in &slot_values[idx] {
            chosen.push(v.as_str());
            emit_cartesian(idx + 1, slot_values, chosen, build, out, limit);
            chosen.pop();
            if out.len() >= limit {
                return;
            }
        }
    }
    emit_cartesian(0, &slot_values, &mut chosen, &build, &mut out, MAX_CARTESIAN);

    // If the cartesian product overflowed MAX_CARTESIAN, sweep every candidate of every slot
    // against defaults for all other slots so no unsupported value in any slot can hide past the cap.
    if total > MAX_CARTESIAN {
        let base: Vec<&str> = slot_defaults.iter().map(String::as_str).collect();
        for (slot_idx, sv) in slot_values.iter().enumerate() {
            let mut row = base.clone();
            for v in sv {
                row[slot_idx] = v.as_str();
                let s = build(&row);
                if !out.contains(&s) {
                    out.push(s);
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adjacent_vars_preserve_token_boundary() {
        let mut vars = Vars::new();
        vars.insert("--a".to_owned(), vec!["10px".to_owned()]);
        vars.insert("--b".to_owned(), vec!["20px".to_owned()]);
        assert_eq!(substitutions("var(--a)var(--b)", &vars, 0), vec!["10px 20px"]);
    }

    #[test]
    fn cycles_terminate_and_fallbacks_expand() {
        let mut vars = Vars::new();
        vars.insert("--self".to_owned(), vec!["var(--self, 12px)".to_owned()]);
        assert_eq!(substitutions("var(--self)", &vars, 0), vec!["12px"]);
    }

    #[test]
    fn undeclared_without_fallback_returns_empty() {
        let vars = Vars::new();
        assert!(substitutions("var(--runtime-only)", &vars, 0).is_empty());
    }
}
