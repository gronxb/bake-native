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
}
