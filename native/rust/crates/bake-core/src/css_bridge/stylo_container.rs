//! `@container` rule support for Stylo Servo mode.
//!
//! Upstream `stylo 0.26.0` gates `@container` parsing behind `cfg!(feature = "gecko")` in
//! `rule_parser.rs`. This module extracts `@container <name>? (<cond>) { ... }` blocks before
//! passing the stylesheet to Stylo, parses each block's inner CSS with Stylo itself into a
//! dedicated `Stylist`, and evaluates the container size condition against ancestor
//! `Node::container_size` so Tailwind v4 / shadcn `@container` rules work identically.

use bake_css::CssElement;
use selectors::matching::QuirksMode;
use servo_arc::Arc as ServoArc;
use style::device::Device;
use style::media_queries::MediaList;
use style::shared_lock::{SharedRwLock, StylesheetGuards};
use style::stylesheets::{
    AllowImportRules, DocumentStyleSheet, Origin, Stylesheet, UrlExtraData,
};
use style::stylist::Stylist;

use super::element::NodeCssHandle;
use crate::node::Node;

#[derive(Clone, Debug)]
enum Cmp {
    Ge,
    Gt,
    Le,
    Lt,
    Eq,
}

#[derive(Clone, Debug)]
struct SizeCond {
    is_height: bool,
    cmp: Cmp,
    px: f64,
}

pub(crate) struct ContainerBlock {
    name: Option<String>,
    conds: Vec<SizeCond>,
    pub(crate) stylist: Stylist,
}

impl ContainerBlock {
    pub(crate) fn matches_node(&self, node: *const Node) -> bool {
        let handle = NodeCssHandle(node);
        let Some((cw, ch, both_axes)) = handle.container_query_size(self.name.as_deref()) else {
            return false;
        };
        for c in &self.conds {
            if c.is_height && !both_axes {
                return false;
            }
            let val = if c.is_height { ch } else { cw };
            let ok = match c.cmp {
                Cmp::Ge => val >= c.px - 1e-4,
                Cmp::Gt => val > c.px + 1e-4,
                Cmp::Le => val <= c.px + 1e-4,
                Cmp::Lt => val < c.px - 1e-4,
                Cmp::Eq => (val - c.px).abs() <= 1e-4,
            };
            if !ok {
                return false;
            }
        }
        true
    }
}

/// Extracts top-level `@container ... { ... }` blocks from `css`, returning
/// `(css_without_container_blocks, Vec<(prelude, body)>)`.
pub(crate) fn extract_container_blocks(css: &str) -> (String, Vec<(String, String)>) {
    if !css.contains("@container") {
        return (css.to_owned(), Vec::new());
    }
    let mut rest = String::with_capacity(css.len());
    let mut blocks = Vec::new();
    let bytes = css.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if css[i..].starts_with("@container")
            && bytes.get(i + 10).is_some_and(|b| b.is_ascii_whitespace() || *b == b'(')
        {
            let after_at = i + 10;
            if let Some(open_rel) = css[after_at..].find('{') {
                let open = after_at + open_rel;
                let prelude = css[after_at..open].trim().to_owned();
                if let Some(close) = find_matching_brace(bytes, open) {
                    let body = css[open + 1..close].trim().to_owned();
                    blocks.push((prelude, body));
                    i = close + 1;
                    continue;
                }
            }
        }
        let ch = css[i..].chars().next().unwrap();
        rest.push(ch);
        i += ch.len_utf8();
    }
    (rest, blocks)
}

pub(crate) fn compile_container_block(
    prelude: &str,
    body: &str,
    root_font_size: f64,
    device: Device,
    url_data: UrlExtraData,
    shared_lock: SharedRwLock,
) -> Option<ContainerBlock> {
    let (name, conds) = parse_prelude(prelude, root_font_size)?;
    let mut stylist = Stylist::new(device, QuirksMode::NoQuirks);
    let sheet = Stylesheet::from_str(
        body,
        url_data,
        Origin::Author,
        ServoArc::new(shared_lock.wrap(MediaList::empty())),
        shared_lock.clone(),
        None,
        None,
        QuirksMode::NoQuirks,
        AllowImportRules::No,
    );
    {
        let guard = shared_lock.read();
        stylist.append_stylesheet(DocumentStyleSheet(ServoArc::new(sheet)), &guard);
        let guards = StylesheetGuards::same(&guard);
        stylist.flush(&guards);
    }
    Some(ContainerBlock { name, conds, stylist })
}

fn find_matching_brace(bytes: &[u8], open: usize) -> Option<usize> {
    let mut depth = 0i32;
    for (idx, &b) in bytes.iter().enumerate().skip(open) {
        match b {
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(idx);
                }
            }
            _ => {}
        }
    }
    None
}

fn parse_prelude(prelude: &str, rem_px: f64) -> Option<(Option<String>, Vec<SizeCond>)> {
    let s = prelude.trim();
    let paren_idx = s.find('(')?;
    let name_part = s[..paren_idx].trim();
    let name = if name_part.is_empty() { None } else { Some(name_part.to_owned()) };
    let mut conds = Vec::new();
    let mut rest = &s[paren_idx..];
    while let Some(open) = rest.find('(') {
        let after = &rest[open + 1..];
        let close = after.find(')')?;
        let expr = after[..close].trim();
        if let Some(c) = parse_size_cond(expr, rem_px) {
            conds.push(c);
        }
        rest = &after[close + 1..];
    }
    if conds.is_empty() {
        return None;
    }
    Some((name, conds))
}

fn parse_size_cond(expr: &str, rem_px: f64) -> Option<SizeCond> {
    let e = expr.trim();
    if let Some((k, v)) = e.split_once(':') {
        let px = parse_len_px(v.trim(), rem_px)?;
        return match k.trim().to_ascii_lowercase().as_str() {
            "min-width" | "min-inline-size" => Some(SizeCond { is_height: false, cmp: Cmp::Ge, px }),
            "max-width" | "max-inline-size" => Some(SizeCond { is_height: false, cmp: Cmp::Le, px }),
            "width" | "inline-size" => Some(SizeCond { is_height: false, cmp: Cmp::Eq, px }),
            "min-height" | "min-block-size" => Some(SizeCond { is_height: true, cmp: Cmp::Ge, px }),
            "max-height" | "max-block-size" => Some(SizeCond { is_height: true, cmp: Cmp::Le, px }),
            "height" | "block-size" => Some(SizeCond { is_height: true, cmp: Cmp::Eq, px }),
            _ => None,
        };
    }
    for (op_str, cmp) in [(">=", Cmp::Ge), ("<=", Cmp::Le), (">", Cmp::Gt), ("<", Cmp::Lt), ("=", Cmp::Eq)] {
        if let Some((lhs, rhs)) = e.split_once(op_str) {
            let l = lhs.trim().to_ascii_lowercase();
            let r = rhs.trim();
            if matches!(l.as_str(), "width" | "inline-size") {
                return Some(SizeCond { is_height: false, cmp, px: parse_len_px(r, rem_px)? });
            }
            if matches!(l.as_str(), "height" | "block-size") {
                return Some(SizeCond { is_height: true, cmp, px: parse_len_px(r, rem_px)? });
            }
        }
    }
    None
}

fn parse_len_px(raw: &str, rem_px: f64) -> Option<f64> {
    let s = raw.trim();
    if let Some(v) = s.strip_suffix("rem") {
        v.trim().parse::<f64>().ok().map(|n| n * rem_px)
    } else if let Some(v) = s.strip_suffix("em") {
        v.trim().parse::<f64>().ok().map(|n| n * rem_px)
    } else if let Some(v) = s.strip_suffix("px") {
        v.trim().parse::<f64>().ok()
    } else {
        s.parse::<f64>().ok()
    }
}
