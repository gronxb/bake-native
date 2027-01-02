//! Whether the layers of a stylesheet have the same order on every device.

use std::collections::HashSet;

use super::{At, at_rule};
use crate::layers::{parse_layer_name, parse_layer_statement};
use crate::nesting::{BodyItem, split_body};
use crate::text;

/// A layer has its place from where its name comes first. Where that is in a condition, a device without it gives the
/// layer another place.
pub(super) fn have_one_order(css: &str) -> bool {
    Order { css, known: HashSet::new() }.is_certain((0, css.len()), &[], true)
}

struct Order<'a> {
    css: &'a str,
    /// The layers that are there on every device, each with the ones around it.
    known: HashSet<Vec<String>>,
}

impl Order<'_> {
    /// `always`: no condition is around the block.
    fn is_certain(&mut self, (start, end): (usize, usize), around: &[String], always: bool) -> bool {
        split_body(self.css.as_bytes(), start, end).into_iter().all(|item| match item {
            BodyItem::Decl(start, end) => layer(&self.css[start..end])
                .is_none_or(|names| parse_layer_statement(names).iter().all(|name| self.is_known(&[around, name.as_slice()].concat(), always))),
            BodyItem::Rule { prelude: (start, end), body } => {
                let prelude = text::trim(&self.css[start..end]);
                let Some(name) = layer(prelude) else {
                    let at = at_rule(prelude);
                    return at == At::Data || self.is_certain(body, around, always && at == At::Group);
                };
                // No other block adds to a layer without a name.
                let name = if name.is_empty() { vec![format!("{start}")] } else { parse_layer_name(name).unwrap_or_default() };
                let path = [around, name.as_slice()].concat();
                !name.is_empty() && self.is_known(&path, always) && self.is_certain(body, &path, always)
            }
        })
    }

    fn is_known(&mut self, path: &[String], always: bool) -> bool {
        // With an escape, two names can be one layer.
        !path.iter().any(|name| name.contains('\\')) && (1..=path.len()).all(|end| {
            let layer = &path[..end];
            if always {
                self.known.insert(layer.to_vec());
            }
            always || self.known.contains(layer)
        })
    }
}

/// What is after `@layer`.
fn layer(rule: &str) -> Option<&str> {
    let (at, names) = text::trim(rule).split_at_checked(6)?;
    (at.eq_ignore_ascii_case("@layer") && !names.starts_with(|c: char| c.is_alphanumeric() || c == '-' || c == '_')).then(|| text::trim(names))
}
