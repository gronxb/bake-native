//! Shorthand expanders for `font` and `text-decoration` (`shorthands.rs` split).

use crate::colors;
use crate::lengths;
use crate::properties::{self, Prop};
use crate::text;

const SYSTEM_FONTS: [&str; 9] = [
    "caption", "icon", "menu", "message-box", "small-caption", "status-bar", "-webkit-small-control",
    "-webkit-control", "-webkit-mini-control",
];

const TEXT_DECORATION_STYLES: [&str; 5] = ["solid", "double", "dotted", "dashed", "wavy"];

fn zip(props: &[Prop], vals: Vec<String>) -> Vec<(Prop, String)> {
    props.iter().copied().zip(vals).collect()
}

/// Expands the CSS `font` shorthand (CSS Fonts 4 §4.1):
/// `[ [ <font-style> || <font-variant-css2> || <font-weight> || <font-stretch-css3> ]? <font-size> [ / <line-height> ]? <font-family> ]`
pub(crate) fn expand_font(c: &[String]) -> Option<Vec<(Prop, String)>> {
    let longs: &[Prop] = &[Prop::FontStyle, Prop::FontWeight, Prop::FontSize, Prop::LineHeight, Prop::FontFamily];
    if c.len() == 1 {
        let l = text::lower(&c[0]);
        if SYSTEM_FONTS.contains(&l.as_str()) || l.starts_with("-apple-system-") {
            let size = if l == "-webkit-small-control" { "11px" } else { "13px" };
            return Some(zip(
                longs,
                vec!["normal".into(), "normal".into(), size.into(), "normal".into(), "system-ui".into()],
            ));
        }
    }
    let mut style: Option<String> = None;
    let mut weight: Option<String> = None;
    let mut saw_variant = false;
    let mut saw_stretch = false;
    let mut normals = 0usize;
    let mut i = 0;
    while i < c.len() {
        let used = usize::from(style.is_some())
            + usize::from(weight.is_some())
            + usize::from(saw_variant)
            + usize::from(saw_stretch)
            + normals;
        if used >= 4 {
            break;
        }
        let l = text::lower(&c[i]);
        if l == "normal" {
            normals += 1;
            i += 1;
            continue;
        }
        if l == "small-caps" {
            if saw_variant {
                return None;
            }
            saw_variant = true;
            i += 1;
            continue;
        }
        if matches!(
            l.as_str(),
            "ultra-condensed"
                | "extra-condensed"
                | "condensed"
                | "semi-condensed"
                | "semi-expanded"
                | "expanded"
                | "extra-expanded"
                | "ultra-expanded"
        ) {
            if saw_stretch {
                return None;
            }
            saw_stretch = true;
            i += 1;
            continue;
        }
        if l == "italic" || l == "oblique" {
            if style.is_some() {
                return None;
            }
            style = Some(l);
            i += 1;
            continue;
        }
        if l == "bold" || l == "bolder" || l == "lighter" {
            if weight.is_some() {
                return None;
            }
            weight = Some(l);
            i += 1;
            continue;
        }
        if let Some(n) = text::number(&l)
            && (1.0..=1000.0).contains(&n)
        {
            if weight.is_some() {
                return None;
            }
            weight = Some(l);
            i += 1;
            continue;
        }
        break;
    }
    if !(i < c.len() && properties::font_size(&c[i]).is_some()) {
        return None;
    }
    let size = c[i].clone();
    i += 1;
    let mut lh = "normal".to_owned();
    if i < c.len() && c[i] == "/" {
        if i + 1 >= c.len() {
            return None;
        }
        lh = c[i + 1].clone();
        i += 2;
    }
    if i >= c.len() {
        return None;
    }
    let family = c[i..].join(" ").replace(" , ", ", ");
    Some(zip(
        longs,
        vec![
            style.unwrap_or_else(|| "normal".into()),
            weight.unwrap_or_else(|| "normal".into()),
            size,
            lh,
            family,
        ],
    ))
}

/// Expands CSS Text Decoration 4 `text-decoration`:
/// `<text-decoration-line> || <text-decoration-style> || <text-decoration-color> || <text-decoration-thickness>`.
pub(crate) fn expand_text_decoration(longs: &[Prop], c: &[String]) -> Option<Vec<(Prop, String)>> {
    let mut lines: Vec<String> = Vec::new();
    let mut line_done = false;
    let mut saw_none = false;
    let mut saw_style = false;
    let mut saw_color = false;
    let mut saw_thickness = false;

    for x in c {
        let lx = text::lower(x);
        if matches!(lx.as_str(), "underline" | "overline" | "line-through" | "blink") {
            if line_done || saw_none || lines.contains(&lx) {
                return None;
            }
            lines.push(lx);
            continue;
        }
        if matches!(lx.as_str(), "none" | "spelling-error" | "grammar-error") {
            if line_done || saw_none || !lines.is_empty() {
                return None;
            }
            saw_none = true;
            line_done = true;
            if lx != "none" {
                lines.push(lx);
            }
            continue;
        }
        if !lines.is_empty() {
            line_done = true;
        }
        if TEXT_DECORATION_STYLES.contains(&lx.as_str()) {
            if saw_style {
                return None;
            }
            saw_style = true;
            continue;
        }
        if matches!(lx.as_str(), "auto" | "from-font") || lengths::spec(x, lengths::ANY).is_some() {
            if saw_thickness {
                return None;
            }
            saw_thickness = true;
            continue;
        }
        if colors::parse(x).is_some() {
            if saw_color {
                return None;
            }
            saw_color = true;
            continue;
        }
        return None;
    }

    Some(zip(longs, vec![if lines.is_empty() { "none".to_owned() } else { lines.join(" ") }]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn toks(s: &str) -> Vec<String> {
        text::components(s)
    }

    #[test]
    fn font_shorthand_rejects_duplicate_pre_size_subproperties() {
        assert!(expand_font(&toks("italic bold 16px/1.5 sans-serif")).is_some());
        assert!(expand_font(&toks("normal normal 14px serif")).is_some());
        for bad in [
            "bold bolder xx-large/1.2 cursive",
            "italic oblique xx-small serif",
            "small-caps small-caps medium/normal sans-serif",
            "ultra-condensed extra-condensed larger/1.2 fantasy",
        ] {
            assert!(expand_font(&toks(bad)).is_none(), "expected invalid font: {bad}");
        }
    }

    #[test]
    fn text_decoration_rejects_duplicate_style_color_and_split_lines() {
        let longs = &[Prop::TextDecorationLine];
        assert!(expand_text_decoration(longs, &toks("underline line-through red dotted")).is_some());
        for bad in [
            "double overline underline dotted",
            "overline blue underline",
            "red line-through green",
            "underline underline",
        ] {
            assert!(expand_text_decoration(longs, &toks(bad)).is_none(), "expected invalid text-decoration: {bad}");
        }
    }
}
