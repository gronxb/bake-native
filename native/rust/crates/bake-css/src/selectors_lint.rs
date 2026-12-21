//! AST-driven selector linting backed directly by `selectors 0.44`.
//!
//! Replaces manual char-by-char colon/escape scanning in `lint.rs` with an exact traversal
//! over the parsed `SelectorList<BakeSelectorImpl>` AST so escaped Tailwind classes
//! (e.g. `.\:has\(x\)`), forgiving lists (`:is()`/`:where()`), pseudo-elements, and
//! document-element `:has()` checks follow W3C Selectors Level 4 syntax without string hacks.

use cssparser::ToCss;
use selectors::parser::{Combinator as SelCombinator, Component, Selector, SelectorList};

use crate::selectors_parse::{
    BakeNonTSPseudoClass, BakePseudoElement, BakeSelectorImpl, is_invalid_selector, parse_raw_list,
};

/// One fail-closed selector diagnostic discovered directly on the parsed `selectors 0.44` AST.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum SelectorLintIssue {
    HtmlOverlay,
    InvalidSelector,
    PseudoElement(String),
    InteractionPseudo { name: &'static str, on_generated: bool },
    HasOnDocumentElement,
    PseudoNever(String),
    ForgivingInvalid(String),
}

/// Parses `selector` with `selectors 0.44` and walks its AST to collect every fail-closed
/// native selector lint issue.
pub(crate) fn lint_selector_ast(selector: &str) -> Vec<SelectorLintIssue> {
    let Some(list) = parse_raw_list(selector, false) else {
        return vec![SelectorLintIssue::InvalidSelector];
    };
    let mut issues = Vec::new();
    for sel in list.slice() {
        walk_selector_lint(sel, &mut issues);
    }
    issues
}

fn walk_selector_lint(sel: &Selector<BakeSelectorImpl>, out: &mut Vec<SelectorLintIssue>) {
    let mut after_pseudo_element = false;
    let mut compound_is_doc_element = false;
    let mut compound_has_has = false;

    let flush_compound = |is_doc: bool, has_has: bool, out: &mut Vec<SelectorLintIssue>| {
        if is_doc && has_has {
            out.push(SelectorLintIssue::HasOnDocumentElement);
        }
    };

    for comp in sel.iter_raw_parse_order_from(0) {
        match comp {
            Component::Combinator(SelCombinator::PseudoElement) => {
                after_pseudo_element = true;
            }
            Component::Combinator(_) => {
                flush_compound(compound_is_doc_element, compound_has_has, out);
                compound_is_doc_element = false;
                compound_has_has = false;
                after_pseudo_element = false;
            }
            Component::LocalName(ln) if matches!(ln.lower_name.0.as_str(), "html" | "body") => {
                compound_is_doc_element = true;
            }
            Component::ID(id) if id.0.eq_ignore_ascii_case("root") => {
                compound_is_doc_element = true;
            }
            Component::Root => {
                compound_is_doc_element = true;
            }
            Component::AttributeInNoNamespaceExists { local_name_lower: name, .. }
            | Component::AttributeInNoNamespace { local_name: name, .. }
                if crate::support::overlay_attribute(&name.0) => out.push(SelectorLintIssue::HtmlOverlay),
            Component::AttributeOther(a) if crate::support::overlay_attribute(&a.local_name_lower.0) => {
                out.push(SelectorLintIssue::HtmlOverlay);
            }
            Component::PseudoElement(BakePseudoElement::Unsupported(name)) if name == "backdrop" => {
                out.push(SelectorLintIssue::HtmlOverlay);
            }
            Component::NonTSPseudoClass(BakeNonTSPseudoClass::Never(name))
                if matches!(name.as_str(), "popover-open" | "modal") => out.push(SelectorLintIssue::HtmlOverlay),
            Component::Empty => {
                out.push(SelectorLintIssue::PseudoNever(":empty".to_owned()));
            }
            Component::PseudoElement(BakePseudoElement::Unsupported(name)) => {
                out.push(SelectorLintIssue::PseudoElement(name.clone()));
            }
            Component::PseudoElement(BakePseudoElement::Supported(_)) => {}
            Component::NonTSPseudoClass(pc) => match pc {
                BakeNonTSPseudoClass::State(_, name) => {
                    out.push(SelectorLintIssue::InteractionPseudo {
                        name,
                        on_generated: after_pseudo_element,
                    });
                }
                BakeNonTSPseudoClass::InvalidDir(arg) => {
                    out.push(SelectorLintIssue::PseudoNever(format!(":dir({arg})")));
                }
                BakeNonTSPseudoClass::Never(name) => {
                    out.push(SelectorLintIssue::PseudoNever(format!(":{name}")));
                }
                _ => {}
            },
            Component::Negation(list) => {
                for s in list.slice() {
                    walk_selector_lint(s, out);
                }
            }
            Component::Is(list) => walk_forgiving_list("is", list, out),
            Component::Where(list) => walk_forgiving_list("where", list, out),
            Component::NthOf(data) => {
                for s in data.selectors() {
                    walk_selector_lint(s, out);
                }
            }
            Component::Has(rel_list) => {
                compound_has_has = true;
                for rel in rel_list.iter() {
                    walk_selector_lint(&rel.selector, out);
                }
            }
            _ => {}
        }
    }
    flush_compound(compound_is_doc_element, compound_has_has, out);
}

fn walk_forgiving_list(
    fn_name: &str,
    list: &SelectorList<BakeSelectorImpl>,
    out: &mut Vec<SelectorLintIssue>,
) {
    let mut had_invalid = false;
    for s in list.slice() {
        if is_invalid_selector(s) {
            had_invalid = true;
        } else {
            walk_selector_lint(s, out);
        }
    }
    if had_invalid {
        let mut serialized = String::new();
        let _ = list.to_css(&mut serialized);
        out.push(SelectorLintIssue::ForgivingInvalid(format!(":{fn_name}({serialized})")));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escaped_tailwind_class_is_not_mistaken_for_pseudo() {
        assert!(lint_selector_ast(r".\:has\(x\)").is_empty());
        assert_eq!(
            lint_selector_ast(r"html.\:has\(x\):has(.y)"),
            vec![SelectorLintIssue::HasOnDocumentElement]
        );
    }

    #[test]
    fn forgiving_lists_report_dropped_invalid_arguments() {
        let issues = lint_selector_ast(".a:where(.b, :bogus)");
        assert_eq!(issues.len(), 1);
        assert!(matches!(issues[0], SelectorLintIssue::ForgivingInvalid(_)));
    }

    #[test]
    fn generated_box_interaction_pseudo_and_unsupported_pseudo_elements() {
        assert_eq!(
            lint_selector_ast(".a::before:hover"),
            vec![SelectorLintIssue::InteractionPseudo { name: "hover", on_generated: true }]
        );
        assert_eq!(
            lint_selector_ast("::selection"),
            vec![SelectorLintIssue::PseudoElement("selection".to_owned())]
        );
        assert_eq!(
            lint_selector_ast(".a:dir(auto)"),
            vec![SelectorLintIssue::PseudoNever(":dir(auto)".to_owned())]
        );
    }
}
