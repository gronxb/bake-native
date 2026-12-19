//! Validate the selector AST independently of the broader runtime parser.
//! Escaped punctuation in class names must never be treated as selector syntax.

use cssparser::ToCss;
use selectors::parser::Component;

use crate::selectors::PseudoElement;
use crate::selectors_parse::{BakeNonTSPseudoClass, BakePseudoElement, parse_raw_list};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum SelectorLintIssue {
    InvalidSelector,
    PseudoElement(String),
    PseudoNever(String),
}

fn check_pseudo_element(pe: &BakePseudoElement) -> Option<SelectorLintIssue> {
    let name = match pe {
        BakePseudoElement::Supported(PseudoElement::Placeholder) => return None,
        BakePseudoElement::Supported(pe) => pe.name().to_owned(),
        BakePseudoElement::Unsupported(name) => name.clone(),
    };
    Some(SelectorLintIssue::PseudoElement(name))
}

pub(crate) fn lint_selector_ast(selector: &str) -> Vec<SelectorLintIssue> {
    use SelectorLintIssue as Issue;
    let Some(list) = parse_raw_list(selector, false) else {
        return vec![Issue::InvalidSelector];
    };
    let mut issues = Vec::new();
    for sel in list.slice() {
        for comp in sel.iter_raw_parse_order_from(0) {
            match comp {
                Component::LocalName(_) | Component::ID(_) | Component::Class(_)
                | Component::ExplicitUniversalType | Component::Root | Component::Combinator(_) => {}
                Component::PseudoElement(pe) => issues.extend(check_pseudo_element(pe)),
                Component::NonTSPseudoClass(BakeNonTSPseudoClass::Disabled) => {}
                Component::NonTSPseudoClass(BakeNonTSPseudoClass::State(_, name))
                    if crate::support::INTERACTION_PSEUDOS.contains(name) => {}
                Component::NonTSPseudoClass(pc) => issues.push(Issue::PseudoNever(pc.to_css_string())),
                // Reject entire functional selectors, including forgiving lists.
                _ => {
                    issues.push(Issue::InvalidSelector);
                    break;
                }
            }
        }
    }
    issues
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn simple_selectors_and_escaped_class_names() {
        assert!(lint_selector_ast(r".\:has\(x\)").is_empty());
        assert!(lint_selector_ast("#a > .b:hover + input:disabled, input::placeholder").is_empty());
        for selector in [".a:where(.b, :bogus)", ".a:has(.b)", ".a:nth-child(2)", "a:visited"] {
            assert!(!lint_selector_ast(selector).is_empty(), "{selector}");
        }
    }

    #[test]
    fn only_placeholder_is_in_profile() {
        for name in ["before", "after", "backdrop", "marker", "first-letter", "first-line", "selection"] {
            assert_eq!(lint_selector_ast(&format!(".a::{name}")), [SelectorLintIssue::PseudoElement(name.into())]);
        }
    }
}
