//! CSS Properties and Values API Level 1 (`@property`) runtime registration and inheritance rules.

use std::collections::HashMap;

use crate::fxhash::FxHashMap;
use crate::syntax;
use crate::text;

/// A validated `@property --name { syntax; inherits; initial-value?; }` definition.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RegisteredProperty {
    pub name: String,
    pub syntax: String,
    pub inherits: bool,
    pub initial_value: Option<String>,
}

/// Parses an `@property` rule body per CSS Properties and Values Level 1 §2.3.
/// Returns `None` when required descriptors (`syntax`, `inherits`, and `initial-value` for
/// non-universal syntax) are missing or invalid.
pub(crate) fn parse_property_rule(raw_name: &str, body: &str) -> Option<RegisteredProperty> {
    let name = text::trim(raw_name);
    if !name.starts_with("--") || name.len() <= 2 || name.chars().any(char::is_whitespace) {
        return None;
    }
    let mut syntax_val: Option<String> = None;
    let mut inherits: Option<bool> = None;
    let mut initial_value: Option<String> = None;

    for item in syntax::split_declarations(body) {
        let Some(colon) = item.find(':') else { continue };
        let key = text::lower(text::trim(&item[..colon]));
        let val = text::trim(&item[colon + 1..]);
        match key.as_str() {
            "syntax" => {
                let u = text::unquote(val);
                if u != val && !text::trim(&u).is_empty() {
                    syntax_val = Some(text::trim(&u).to_owned());
                }
            }
            "inherits" => match text::lower(val).as_str() {
                "true" => inherits = Some(true),
                "false" => inherits = Some(false),
                _ => return None,
            },
            "initial-value" => {
                if !val.is_empty() {
                    initial_value = Some(val.to_owned());
                }
            }
            _ => {}
        }
    }

    let syntax = syntax_val?;
    let inherits = inherits?;
    // Per CSS Properties & Values Level 1 §2.3, `initial-value` is required unless `syntax` is `*`.
    if syntax != "*" && initial_value.is_none() {
        return None;
    }
    Some(RegisteredProperty { name: name.to_owned(), syntax, inherits, initial_value })
}

/// Applies registered `@property` inheritance and initial-value rules onto an element's
/// inherited custom-property map before own declarations are resolved:
/// - `inherits: false`: removes any inherited parent value and seeds `initial-value` if present.
/// - `inherits: true`: seeds `initial-value` when not already inherited from an ancestor.
pub(crate) fn prepare_inherited_customs(
    registered: &FxHashMap<String, RegisteredProperty>,
    custom: &mut HashMap<String, String>,
) {
    for (name, prop) in registered {
        if !prop.inherits {
            match &prop.initial_value {
                Some(init) => {
                    custom.insert(name.clone(), init.clone());
                }
                None => {
                    custom.remove(name);
                }
            }
        } else if !custom.contains_key(name)
            && let Some(init) = &prop.initial_value
        {
            custom.insert(name.clone(), init.clone());
        }
    }
}

/// Restores the registered `initial-value` for any custom property explicitly set to `initial`
/// on this element (which `resolve_custom_properties` removes by default for unregistered props).
pub(crate) fn restore_registered_initials(
    registered: &FxHashMap<String, RegisteredProperty>,
    own_customs: &[(String, String)],
    custom: &mut HashMap<String, String>,
) {
    for (k, v) in own_customs {
        if text::lower(text::trim(v)) == "initial"
            && let Some(prop) = registered.get(k)
            && let Some(init) = &prop.initial_value
        {
            custom.insert(k.clone(), init.clone());
        }
    }
}

/// Validates a resolved custom property value against a CSS Properties & Values Level 1 `@property`
/// `syntax` descriptor (`*`, `<color>`, `<length>`, `<percentage>`, `<length-percentage>`,
/// `<number>`, `<integer>`, `<angle>`, `<custom-ident>`, and `|` combinators).
pub(crate) fn matches_syntax(syntax: &str, value: &str) -> bool {
    let syntax = text::trim(syntax);
    let value = text::trim(value);
    if syntax == "*" {
        return true;
    }
    if value.is_empty() {
        return false;
    }
    for alt in syntax.split('|') {
        let alt = text::trim(alt);
        if alt.is_empty() {
            continue;
        }
        let ok = match alt {
            "*" => true,
            "<color>" => crate::colors::parse(value).is_some() || text::lower(value) == "currentcolor",
            "<length>" => crate::lengths::parse_math_len(value).is_some_and(|e| !e.has_pct()),
            "<percentage>" => crate::lengths::parse_math_len(value).is_some_and(|e| e.has_pct()),
            "<length-percentage>" => crate::lengths::parse_math_len(value).is_some(),
            "<number>" => text::parse_double(value).is_some(),
            "<integer>" => value.parse::<i64>().is_ok(),
            "<angle>" => {
                let low = text::lower(value);
                ["deg", "rad", "grad", "turn"].iter().any(|u| {
                    low.strip_suffix(u).is_some_and(|n| text::parse_double(n).is_some())
                })
            }
            "<custom-ident>" => !value.chars().any(char::is_whitespace),
            literal if !literal.starts_with('<') => value == literal,
            _ => true,
        };
        if ok {
            return true;
        }
    }
    false
}

/// Enforces `@property` syntax validation on custom properties assigned on this element:
/// values that do not match the registered syntax fall back to their pre-own value
/// (inherited value for `inherits: true`, or `initial-value` for `inherits: false`).
pub(crate) fn validate_registered_customs(
    registered: &FxHashMap<String, RegisteredProperty>,
    fallbacks: &[(String, Option<String>)],
    custom: &mut HashMap<String, String>,
) {
    for (name, fallback) in fallbacks {
        let Some(prop) = registered.get(name) else { continue };
        let invalid = custom
            .get(name)
            .is_some_and(|val| !matches_syntax(&prop.syntax, val));
        if invalid {
            match fallback {
                Some(fb) => {
                    custom.insert(name.clone(), fb.clone());
                }
                None => {
                    custom.remove(name);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_property_rules_and_rejects_incomplete() {
        let p = parse_property_rule("--accent", "syntax: \"<color>\"; inherits: false; initial-value: rgb(10, 20, 30);").unwrap();
        assert_eq!(p.name, "--accent");
        assert!(!p.inherits);
        assert_eq!(p.initial_value.as_deref(), Some("rgb(10, 20, 30)"));

        let univ = parse_property_rule("--any", "syntax: \"*\"; inherits: false;").unwrap();
        assert_eq!(univ.initial_value, None);

        // Non-universal syntax requires initial-value.
        assert!(parse_property_rule("--len", "syntax: \"<length>\"; inherits: true;").is_none());
        // Must start with `--`.
        assert!(parse_property_rule("accent", "syntax: \"*\"; inherits: true;").is_none());
    }

    #[test]
    fn non_inheriting_registered_property_resets_to_initial_on_child() {
        let mut reg = FxHashMap::default();
        reg.insert(
            "--box-c".to_owned(),
            RegisteredProperty {
                name: "--box-c".to_owned(),
                syntax: "<color>".to_owned(),
                inherits: false,
                initial_value: Some("rgb(1, 2, 3)".to_owned()),
            },
        );
        let mut child_map = HashMap::from([("--box-c".to_owned(), "rgb(255, 0, 0)".to_owned())]);
        prepare_inherited_customs(&reg, &mut child_map);
        assert_eq!(child_map.get("--box-c").map(String::as_str), Some("rgb(1, 2, 3)"));
    }

    #[test]
    fn matches_syntax_validates_typed_custom_properties() {
        assert!(matches_syntax("<length>", "16px"));
        assert!(!matches_syntax("<length>", "50%"));
        assert!(!matches_syntax("<length>", "not-a-length"));
        assert!(matches_syntax("<length-percentage>", "50%"));
        assert!(matches_syntax("<color>", "rgb(10, 20, 30)"));
        assert!(!matches_syntax("<color>", "12px"));
        assert!(matches_syntax("<number>", "1.5"));
        assert!(!matches_syntax("<integer>", "1.5"));
        assert!(matches_syntax("<integer>", "-4"));
        assert!(matches_syntax("<angle>", "45deg"));
        assert!(matches_syntax("<length> | auto", "auto"));
    }
}
