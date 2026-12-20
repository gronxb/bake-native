//! Strict CSS Backgrounds & Borders Level 3 §3.10 `background` shorthand expansion.
//!
//! Enforces fail-closed grammar for single-layer backgrounds:
//! - Contiguous `<bg-position> [ / <bg-size> ]?` adjacency (`/` immediately follows `<bg-position>`,
//!   `<bg-size>` immediately follows `/`).
//! - At most one `<color>`, at most one `<bg-image>`, at most one contiguous `<repeat-style>`, and
//!   at most two `<box>` tokens.
//! - Rejects unsupported attachment keywords (`fixed` / `local`), unknown tokens, and unsupported
//!   `background-origin != padding-box` (native always positions background images in `padding-box`).
//! - Always emits all 6 `background-*` longhands so a later `background:` shorthand resets earlier
//!   `background-position`, `background-size`, `background-repeat`, and `background-clip` longhands.

use crate::colors;
use crate::properties::Prop;
use crate::text;

#[derive(Clone, Copy, PartialEq, Eq)]
enum PosSize {
    Idle,
    InPos,
    AfterSlash,
    InSize,
    Done,
}

struct ParsedLayer {
    color: String,
    image: Option<String>,
    position: String,
    size: String,
    repeat: String,
    clip: String,
}

fn is_image_token(lt: &str) -> bool {
    lt.starts_with("url(")
        || lt.contains("gradient(")
        || lt.starts_with("image-set(")
        || lt.starts_with("-webkit-image-set(")
}

fn parse_single_layer(layer: &str) -> Option<ParsedLayer> {
    let tokens = text::components_ex(layer, true);
    if tokens.is_empty() {
        return None;
    }

    let mut image: Option<String> = None;
    let mut saw_none = false;
    let mut color: Option<String> = None;
    let mut pos: Vec<String> = Vec::new();
    let mut size: Vec<String> = Vec::new();
    let mut pos_size = PosSize::Idle;
    let mut repeat: Vec<String> = Vec::new();
    let mut repeat_done = false;
    let mut boxes: Vec<String> = Vec::new();
    let mut saw_scroll = false;

    for tok in tokens {
        let lt = text::lower(&tok);

        if lt == "/" {
            if pos_size != PosSize::InPos {
                return None;
            }
            pos_size = PosSize::AfterSlash;
            continue;
        }

        if matches!(lt.as_str(), "auto" | "cover" | "contain") {
            let is_keyword_only = matches!(lt.as_str(), "cover" | "contain");
            match pos_size {
                PosSize::AfterSlash => {
                    size.push(lt);
                    pos_size = if is_keyword_only { PosSize::Done } else { PosSize::InSize };
                }
                PosSize::InSize if !is_keyword_only && size.len() < 2 => {
                    size.push(lt);
                    pos_size = PosSize::Done;
                }
                _ => return None,
            }
            continue;
        }

        let is_edge_kw = matches!(lt.as_str(), "left" | "right" | "top" | "bottom" | "center");
        let is_len = crate::lengths::parse_math_len(&lt).is_some();
        if is_edge_kw || is_len {
            if !repeat.is_empty() {
                repeat_done = true;
            }
            match pos_size {
                PosSize::Idle | PosSize::InPos => {
                    if pos.len() >= 4 {
                        return None;
                    }
                    pos.push(tok);
                    pos_size = PosSize::InPos;
                }
                PosSize::AfterSlash | PosSize::InSize => {
                    if is_edge_kw || size.len() >= 2 {
                        return None;
                    }
                    size.push(tok);
                    pos_size = if size.len() == 2 { PosSize::Done } else { PosSize::InSize };
                }
                PosSize::Done => return None,
            }
            continue;
        }

        // Any non-position/non-size token closes `<bg-position> [ / <bg-size> ]?`.
        match pos_size {
            PosSize::AfterSlash => return None,
            PosSize::InPos | PosSize::InSize => pos_size = PosSize::Done,
            PosSize::Idle | PosSize::Done => {}
        }

        if matches!(lt.as_str(), "repeat" | "no-repeat" | "repeat-x" | "repeat-y" | "space" | "round") {
            if repeat_done || repeat.len() >= 2 {
                return None;
            }
            repeat.push(lt);
            continue;
        }
        if !repeat.is_empty() {
            repeat_done = true;
        }

        if is_image_token(&lt) {
            if image.is_some() || saw_none {
                return None;
            }
            image = Some(tok);
            continue;
        }
        if lt == "none" {
            if image.is_some() || saw_none {
                return None;
            }
            saw_none = true;
            continue;
        }
        if lt == "scroll" {
            if saw_scroll {
                return None;
            }
            saw_scroll = true;
            continue;
        }
        if matches!(lt.as_str(), "border-box" | "padding-box" | "content-box" | "text") {
            if boxes.len() >= 2 {
                return None;
            }
            boxes.push(lt);
            continue;
        }
        if colors::parse(&tok).is_some() {
            if color.is_some() {
                return None;
            }
            color = Some(tok);
            continue;
        }

        // Unsupported attachment (`fixed` / `local`) or unknown token: fail closed.
        return None;
    }

    if pos_size == PosSize::AfterSlash {
        return None;
    }

    // CSS Backgrounds 3 §3.10: one `<box>` sets both `background-origin` and `background-clip`;
    // two `<box>` values set `origin` then `clip`. Native always positions images in `padding-box`,
    // so any non-`padding-box` origin on an image (or explicit 2-box origin != `padding-box`) fails closed.
    let clip = match boxes.as_slice() {
        [] => "border-box".to_owned(),
        [only] => {
            if image.is_some() && only == "border-box" {
                return None;
            }
            only.clone()
        }
        [origin, clip] => {
            if origin == "text" || (image.is_some() && origin != "padding-box") {
                return None;
            }
            clip.clone()
        }
        _ => return None,
    };

    Some(ParsedLayer {
        color: color.unwrap_or_else(|| "transparent".to_owned()),
        image,
        position: if pos.is_empty() { "0% 0%".to_owned() } else { pos.join(" ") },
        size: if size.is_empty() { "auto".to_owned() } else { size.join(" ") },
        repeat: if repeat.is_empty() { "repeat".to_owned() } else { repeat.join(" ") },
        clip,
    })
}

/// Expands CSS `background` into all 6 longhands (`BackgroundColor`, `BackgroundImage`,
/// `BackgroundPosition`, `BackgroundSize`, `BackgroundRepeat`, `BackgroundClip`).
pub(crate) fn expand_background(longs: &[Prop], value: &str) -> Option<Vec<(Prop, String)>> {
    let layers = text::split_top_level(value, b',');
    if layers.is_empty() || layers.iter().any(|l| text::trim(l).is_empty()) {
        return None;
    }

    if layers.len() == 1 {
        let parsed = parse_single_layer(&layers[0])?;
        let image = parsed.image.unwrap_or_else(|| "none".to_owned());
        return Some(
            longs
                .iter()
                .copied()
                .zip(vec![parsed.color, image, parsed.position, parsed.size, parsed.repeat, parsed.clip])
                .collect(),
        );
    }

    // Multiple layers: preserve final-layer color extraction for runtime fallback while passing
    // the comma-separated image list so the fail-closed lint rejects multi-layer backgrounds.
    let mut color = "transparent".to_owned();
    let mut images: Vec<String> = Vec::new();
    for (i, layer) in layers.iter().enumerate() {
        let mut layer_color = false;
        let mut layer_image = false;
        for tok in text::components(layer) {
            let lt = text::lower(&tok);
            if is_image_token(&lt) {
                layer_image = true;
                images.push(tok);
            } else if colors::parse(&tok).is_some() {
                // Only the final background layer may contain a color.
                if i + 1 != layers.len() || layer_color {
                    return None;
                }
                layer_color = true;
                color = tok;
            }
        }
        if !layer_image {
            images.push("none".to_owned());
        }
    }
    let image = images.join(", ");
    Some(
        longs
            .iter()
            .copied()
            .zip(vec![
                color,
                image,
                "0% 0%".to_owned(),
                "auto".to_owned(),
                "repeat".to_owned(),
                "border-box".to_owned(),
            ])
            .collect(),
    )
}
