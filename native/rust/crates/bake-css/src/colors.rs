//! Colors (port of `Values/Colors.swift`).

use std::collections::HashMap;
use std::sync::OnceLock;

use crate::lengths::parse_number;
use crate::text::{self, smax, smin};
use crate::types::{ColorScheme, Rgba};

/// Specified color.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum ColorSpec {
    Rgba(Rgba),
    CurrentColor,
    CurrentColorAlpha(f64),
    System(String),
    LightDark(Box<ColorSpec>, Box<ColorSpec>),
    Mix {
        space: crate::colors_modern::MixSpace,
        c1: Box<ColorSpec>,
        p1: f64,
        c2: Box<ColorSpec>,
        p2: f64,
    },
    Relative(Box<crate::colors_modern::RelativeColorSpec>),
}

impl ColorSpec {
    pub fn resolve(&self, current: Rgba, scheme: ColorScheme) -> Rgba {
        match self {
            ColorSpec::Rgba(c) => *c,
            ColorSpec::CurrentColor => current,
            ColorSpec::CurrentColorAlpha(factor) => {
                if *factor <= 0.0 {
                    Rgba::TRANSPARENT
                } else {
                    Rgba::new(current.r, current.g, current.b, clamp01(current.a * *factor))
                }
            }
            ColorSpec::System(name) => system_color(name, scheme).unwrap_or(current),
            ColorSpec::LightDark(l, d) => {
                if scheme == ColorScheme::Dark { d.resolve(current, scheme) } else { l.resolve(current, scheme) }
            }
            ColorSpec::Mix { space, c1, p1, c2, p2 } => {
                crate::colors_modern::mix_rgba(*space, c1.resolve(current, scheme), *p1, c2.resolve(current, scheme), *p2)
            }
            ColorSpec::Relative(spec) => crate::colors_modern::eval_relative(spec, current, scheme).unwrap_or(current),
        }
    }
}

fn u8c(r: f64, g: f64, b: f64) -> Rgba {
    Rgba::from_u8(r, g, b, 1.0)
}

/// Set when a test replays the frozen Swift engine ([`replay_webkit_system_colors`]).
static WEBKIT_PALETTE: OnceLock<bool> = OnceLock::new();

/// Makes this process resolve system colors with the frozen Swift engine's WebKit (macOS) values
/// in place of Chromium's. Only for tests that replay bytes that engine wrote (with
/// `StyleSheet::replay_user_agent(WEBKIT_USER_AGENT_CSS)`); call it before the first style is
/// resolved.
#[doc(hidden)]
pub fn replay_webkit_system_colors() {
    assert!(*WEBKIT_PALETTE.get_or_init(|| true), "the system colors are already in use");
}

/// The system colors the core resolves: Chromium's (every platform is compared against Chromium,
/// parity5).
pub(crate) fn system_color(name: &str, s: ColorScheme) -> Option<Rgba> {
    if *WEBKIT_PALETTE.get_or_init(|| false) { webkit_system_color(name, s) } else { chromium_system_color(name, s) }
}

/// Chromium's own system colors (normal mode, not forced colors), with no OS mapping: the same
/// values on every platform, as Chromium on Linux reports them.
///
/// - Blink's defaults: `ui/color/color_provider_utils.cc` `CompleteDefaultCssSystemColorDefinition`
///   (what Chromium resolves through its color provider; ButtonBorder is ButtonText there) and
///   `LayoutTheme::DefaultSystemColor` in `core/layout/layout_theme.cc`.
/// - Chrome on Windows and macOS takes some light-mode colors from the OS instead
///   (`ui/color/win/css_system_color_mixer_win.cc`: ButtonFace #F0F0F0, GrayText #6D6D6D, LinkText /
///   VisitedText / ActiveText #0066CC on Windows 11's default theme, Highlight #0078D7 in Chromium
///   159), so it can differ there. The core does not follow it: one platform's settings would
///   decide every platform's pixels.
/// - SelectedItem / SelectedItemText: Blink's list box selection colors (`layout_theme.cc`).
/// - `-webkit-link` / `-webkit-activelink` (the UA sheet's link colors) are the document link
///   colors (`core/dom/text_link_colors.cc`), not LinkText.
/// - AccentColor is Blink's default #0075FF (no OS accent is exposed to the page).
fn chromium_system_color(name: &str, s: ColorScheme) -> Option<Rgba> {
    let dark = s == ColorScheme::Dark;
    Some(match name {
        "canvas" | "-apple-system-background" | "window" => {
            if dark { u8c(18.0, 18.0, 18.0) } else { Rgba::WHITE }
        }
        "field" | "-apple-system-control-background" => {
            if dark { u8c(59.0, 59.0, 59.0) } else { Rgba::WHITE }
        }
        "canvastext" | "text" | "windowtext" | "-apple-system-label" | "fieldtext" | "buttontext" | "buttonborder" => {
            if dark { Rgba::WHITE } else { Rgba::BLACK }
        }
        "linktext" => {
            if dark { u8c(158.0, 158.0, 255.0) } else { u8c(0.0, 0.0, 238.0) }
        }
        "visitedtext" => {
            if dark { u8c(208.0, 173.0, 240.0) } else { u8c(85.0, 26.0, 139.0) }
        }
        "activetext" => u8c(255.0, 0.0, 0.0),
        "-webkit-link" => {
            if dark { u8c(158.0, 158.0, 255.0) } else { u8c(0.0, 0.0, 238.0) }
        }
        "-webkit-activelink" => {
            if dark { u8c(255.0, 158.0, 158.0) } else { u8c(255.0, 0.0, 0.0) }
        }
        "buttonface" | "threedface" => {
            if dark { u8c(107.0, 107.0, 107.0) } else { u8c(239.0, 239.0, 239.0) }
        }
        "graytext" | "-apple-system-secondary-label" => u8c(128.0, 128.0, 128.0),
        "highlight" | "-apple-system-selected-text-background" => u8c(25.0, 103.0, 210.0),
        "highlighttext" => Rgba::WHITE,
        "selecteditem" => {
            if dark { u8c(153.0, 200.0, 255.0) } else { u8c(25.0, 103.0, 210.0) }
        }
        "selecteditemtext" => {
            if dark { u8c(59.0, 59.0, 59.0) } else { Rgba::WHITE }
        }
        "mark" => u8c(255.0, 255.0, 0.0),
        "marktext" => Rgba::BLACK,
        "accentcolor" | "-apple-system-blue" => u8c(0.0, 117.0, 255.0),
        "accentcolortext" => Rgba::WHITE,
        // LayoutTheme::FocusRingColor (author CSS cannot name the keyword in Chromium).
        "-webkit-focus-ring-color" => u8c(229.0, 151.0, 0.0),
        _ => return None,
    })
}

/// The frozen Swift engine's system colors: WebKit (macOS), measured with getComputedStyle in
/// WKWebView. Only the tests that replay its bytes use them ([`replay_webkit_system_colors`]).
fn webkit_system_color(name: &str, s: ColorScheme) -> Option<Rgba> {
    let dark = s == ColorScheme::Dark;
    Some(match name {
        "canvas" | "-apple-system-background" | "window" => {
            if dark { u8c(30.0, 30.0, 30.0) } else { Rgba::WHITE }
        }
        "canvastext" | "text" | "windowtext" | "-apple-system-label" => {
            if dark { Rgba::WHITE } else { Rgba::BLACK }
        }
        "linktext" | "-webkit-link" => {
            if dark { u8c(158.0, 158.0, 255.0) } else { u8c(0.0, 0.0, 238.0) }
        }
        "visitedtext" => {
            if dark { u8c(208.0, 173.0, 240.0) } else { u8c(85.0, 26.0, 139.0) }
        }
        "activetext" | "-webkit-activelink" => u8c(255.0, 0.0, 0.0),
        "buttonface" | "buttonborder" | "threedface" => {
            if dark { Rgba::new(1.0, 1.0, 1.0, 0.247) } else { u8c(192.0, 192.0, 192.0) }
        }
        "buttontext" => {
            if dark { Rgba::new(1.0, 1.0, 1.0, 0.847) } else { Rgba::new(0.0, 0.0, 0.0, 0.847) }
        }
        "field" | "-apple-system-control-background" => {
            if dark { u8c(30.0, 30.0, 30.0) } else { Rgba::WHITE }
        }
        "fieldtext" => {
            if dark { Rgba::WHITE } else { Rgba::BLACK }
        }
        "graytext" | "-apple-system-secondary-label" => u8c(128.0, 128.0, 128.0),
        "highlight" | "-apple-system-selected-text-background" => {
            if dark { u8c(63.0, 99.0, 139.0) } else { u8c(179.0, 215.0, 255.0) }
        }
        "highlighttext" | "selecteditemtext" => {
            if dark { Rgba::WHITE } else { Rgba::BLACK }
        }
        "mark" => u8c(255.0, 255.0, 0.0),
        "marktext" => Rgba::BLACK,
        "accentcolor" | "-apple-system-blue" | "-webkit-focus-ring-color" | "selecteditem" => u8c(0.0, 122.0, 255.0),
        "accentcolortext" => Rgba::WHITE,
        _ => return None,
    })
}

const SYSTEM_NAMES: &[&str] = &[
    "canvas", "-apple-system-background", "window", "canvastext", "text", "windowtext", "-apple-system-label",
    "linktext", "-webkit-link", "visitedtext", "activetext", "-webkit-activelink", "buttonface", "buttonborder",
    "threedface", "buttontext", "field", "-apple-system-control-background", "fieldtext", "graytext",
    "-apple-system-secondary-label", "highlight", "-apple-system-selected-text-background", "highlighttext",
    "selecteditemtext", "mark", "marktext", "accentcolor", "-apple-system-blue", "-webkit-focus-ring-color",
    "selecteditem", "accentcolortext",
];

pub(crate) fn parse(raw: &str) -> Option<ColorSpec> {
    let t = text::lower(raw);
    if let Some(h) = t.strip_prefix('#') {
        return hex(h).map(ColorSpec::Rgba);
    }
    if t == "currentcolor" {
        return Some(ColorSpec::CurrentColor);
    }
    if t == "transparent" {
        return Some(ColorSpec::Rgba(Rgba::TRANSPARENT));
    }
    if let Some(c) = named_colors().get(t.as_str()) {
        return Some(ColorSpec::Rgba(*c));
    }
    if SYSTEM_NAMES.contains(&t.as_str()) {
        return Some(ColorSpec::System(t));
    }
    let (name, args) = text::function(&t)?;
    match name.as_str() {
        "rgb" | "rgba" => crate::colors_modern::parse_relative_color(&name, args)
            .or_else(|| rgb_function(args).map(ColorSpec::Rgba)),
        "hsl" | "hsla" => crate::colors_modern::parse_relative_color(&name, args)
            .or_else(|| hsl_function(args).map(ColorSpec::Rgba)),
        "hwb" => hwb_function(args).map(ColorSpec::Rgba),
        "oklch" | "oklab" => crate::colors_modern::parse_relative_color(&name, args)
            .or_else(|| crate::colors_modern::parse_css4_color(&t).map(ColorSpec::Rgba)),
        "lab" | "lch" => crate::colors_modern::parse_css4_color(&t).map(ColorSpec::Rgba),
        "light-dark" => {
            let parts = text::split_top_level(args, b',');
            if parts.len() != 2 {
                return None;
            }
            let l = parse(&parts[0])?;
            let d = parse(&parts[1])?;
            Some(ColorSpec::LightDark(Box::new(l), Box::new(d)))
        }
        "color-mix" => crate::colors_modern::parse_color_mix(args),
        "color" => {
            // color(srgb r g b / a) — CSS Color 4 space syntax only
            let (mut comps, alpha, is_legacy) = split_modern(args)?;
            if is_legacy || !(comps.len() == 4 && (comps[0] == "srgb" || comps[0] == "display-p3")) {
                return None;
            }
            comps.remove(0);
            let ch: Vec<Option<f64>> = comps
                .iter()
                .map(|c| {
                    if c == "none" {
                        return Some(0.0);
                    }
                    if let Some(p) = c.strip_suffix('%') {
                        return text::number(p).map(|v| v / 100.0);
                    }
                    text::number(c)
                })
                .collect();
            if !ch.iter().all(|c| c.is_some()) {
                return None;
            }
            let a = match alpha {
                Some(al) => alpha_value(&al, false)?,
                None => 1.0,
            };
            Some(ColorSpec::Rgba(Rgba::new(
                clamp01(ch[0].unwrap()),
                clamp01(ch[1].unwrap()),
                clamp01(ch[2].unwrap()),
                a,
            )))
        }
        _ => None,
    }
}

pub(crate) fn hex(h: &str) -> Option<Rgba> {
    fn v(c: u8) -> Option<i64> {
        match c {
            48..=57 => Some((c - 48) as i64),
            97..=102 => Some((c - 87) as i64),
            65..=70 => Some((c - 55) as i64),
            _ => None,
        }
    }
    let mut n: Vec<i64> = Vec::with_capacity(8);
    for &c in h.as_bytes() {
        n.push(v(c)?);
    }
    match n.len() {
        3 | 4 => {
            let a = if n.len() == 4 { (n[3] * 17) as f64 / 255.0 } else { 1.0 };
            Some(Rgba::from_u8((n[0] * 17) as f64, (n[1] * 17) as f64, (n[2] * 17) as f64, a))
        }
        6 | 8 => {
            let a = if n.len() == 8 { (n[6] * 16 + n[7]) as f64 / 255.0 } else { 1.0 };
            Some(Rgba::from_u8((n[0] * 16 + n[1]) as f64, (n[2] * 16 + n[3]) as f64, (n[4] * 16 + n[5]) as f64, a))
        }
        _ => None,
    }
}

/// Splits function arguments into `(channels, optional_alpha, is_legacy_comma)`.
/// Handles both legacy comma syntax and modern space syntax with `/ alpha`.
fn split_modern(args: &str) -> Option<(Vec<String>, Option<String>, bool)> {
    let comma_parts = text::split_top_level(args, b',');
    if comma_parts.len() > 1 {
        if !(comma_parts.len() == 3 || comma_parts.len() == 4) || comma_parts.iter().any(|p| p.is_empty()) {
            return None;
        }
        let mut parts = comma_parts;
        let alpha = if parts.len() == 4 { parts.pop() } else { None };
        return Some((parts, alpha, true));
    }
    let comps = text::components(args);
    if let Some(slash) = comps.iter().position(|c| c == "/") {
        if slash + 2 != comps.len() || comps[slash + 1] == "/" {
            return None;
        }
        return Some((comps[..slash].to_vec(), Some(comps[slash + 1].clone()), false));
    }
    Some((comps, None, false))
}

fn clamp01(v: f64) -> f64 {
    smin(1.0, smax(0.0, v))
}

fn alpha_value(s: &str, is_legacy: bool) -> Option<f64> {
    if s == "none" {
        return (!is_legacy).then_some(0.0);
    }
    if let Some(p) = s.strip_suffix('%') {
        return text::number(p).map(|v| clamp01(v / 100.0));
    }
    parse_number(s).map(clamp01)
}

fn rgb_function(args: &str) -> Option<Rgba> {
    let (c, alpha, is_legacy) = split_modern(args)?;
    if c.len() != 3 {
        return None;
    }
    let mut ch: Vec<f64> = Vec::with_capacity(3);
    let mut saw_pct = false;
    let mut saw_num = false;
    for s in &c {
        if s == "none" {
            if is_legacy {
                return None;
            }
            ch.push(0.0);
            continue;
        }
        if let Some(p) = s.strip_suffix('%')
            && let Some(p) = text::number(p)
        {
            saw_pct = true;
            ch.push(clamp01(p / 100.0));
            continue;
        }
        let n = parse_number(s)?;
        saw_num = true;
        ch.push(clamp01(n / 255.0));
    }
    if is_legacy && saw_pct && saw_num {
        return None;
    }
    let mut a = 1.0;
    if let Some(al) = alpha {
        a = alpha_value(&al, is_legacy)?;
    }
    Some(Rgba::new(ch[0], ch[1], ch[2], a))
}

fn hue(s: &str, is_legacy: bool) -> Option<f64> {
    if s == "none" {
        return (!is_legacy).then_some(0.0);
    }
    let (v, u) = text::dimension(s)?;
    match u.as_str() {
        "" | "deg" => Some(v),
        "turn" => Some(v * 360.0),
        "rad" => Some(v * 180.0 / std::f64::consts::PI),
        "grad" => Some(v * 0.9),
        _ => None,
    }
}

fn percentish(s: &str, require_pct: bool, is_legacy: bool) -> Option<f64> {
    if s == "none" {
        return (!is_legacy).then_some(0.0);
    }
    if let Some(p) = s.strip_suffix('%') {
        return text::number(p).map(|v| v / 100.0);
    }
    if require_pct {
        return None;
    }
    text::number(s).map(|v| v / 100.0)
}

fn hsl_function(args: &str) -> Option<Rgba> {
    let (c, alpha, is_legacy) = split_modern(args)?;
    if c.len() != 3 {
        return None;
    }
    let h = hue(&c[0], is_legacy)?;
    let s = percentish(&c[1], is_legacy, is_legacy)?;
    let l = percentish(&c[2], is_legacy, is_legacy)?;
    let mut a = 1.0;
    if let Some(al) = alpha {
        a = alpha_value(&al, is_legacy)?;
    }
    let (r, g, b) = hsl_to_rgb(h, clamp01(s), clamp01(l));
    Some(Rgba::new(r, g, b, a))
}

fn hwb_function(args: &str) -> Option<Rgba> {
    let (c, alpha, is_legacy) = split_modern(args)?;
    if is_legacy || c.len() != 3 {
        return None;
    }
    let h = hue(&c[0], false)?;
    let mut w = percentish(&c[1], false, false)?;
    let mut bl = percentish(&c[2], false, false)?;
    let a = match alpha {
        Some(al) => alpha_value(&al, false)?,
        None => 1.0,
    };
    if w + bl >= 1.0 {
        let g = w / (w + bl);
        return Some(Rgba::new(g, g, g, a));
    }
    w = clamp01(w);
    bl = clamp01(bl);
    let (r, g, b) = hsl_to_rgb(h, 1.0, 0.5);
    let f = |x: f64| x * (1.0 - w - bl) + w;
    Some(Rgba::new(f(r), f(g), f(b), a))
}

fn hsl_to_rgb(h_deg: f64, s: f64, l: f64) -> (f64, f64, f64) {
    // Swift `truncatingRemainder(dividingBy:)` == fmod == Rust `%`.
    let mut h = h_deg % 360.0;
    if h < 0.0 {
        h += 360.0;
    }
    let f = |n: f64| {
        let k = (n + h / 30.0) % 12.0;
        let a = s * smin(l, 1.0 - l);
        // Swift variadic min(k - 3, 9 - k, 1)
        let mut m = smin(k - 3.0, 9.0 - k);
        if 1.0 < m {
            m = 1.0;
        }
        l - a * smax(-1.0, m)
    };
    (f(0.0), f(8.0), f(4.0))
}

const NAMED_TABLE: &str = "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 \
black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 \
cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc \
crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 \
darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f \
darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f \
darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 \
deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 \
floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 \
goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 \
indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 \
lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff \
lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 \
lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 \
lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff \
maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db \
mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc \
mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 \
navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 \
orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee \
palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd \
powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 \
saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d \
silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa \
springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 \
turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 \
yellowgreen 9acd32";

/// The 148 CSS named colors.
pub fn named_colors() -> &'static HashMap<&'static str, Rgba> {
    static MAP: OnceLock<HashMap<&'static str, Rgba>> = OnceLock::new();
    MAP.get_or_init(|| {
        let parts: Vec<&str> = NAMED_TABLE.split([' ', '\n']).filter(|p| !p.is_empty()).collect();
        let mut d = HashMap::with_capacity(parts.len() / 2);
        let mut i = 0;
        while i + 1 < parts.len() {
            d.insert(parts[i], hex(parts[i + 1]).unwrap());
            i += 2;
        }
        d
    })
}

/// Parses one CSS color (`#rrggbb`, `rgb()`, `hsl()`, named and system colors) outside a
/// stylesheet, e.g. a color prop of a native component. `currentColor` has no context: None.
pub fn parse_color(raw: &str, scheme: ColorScheme) -> Option<Rgba> {
    let spec = parse(text::trim(raw))?;
    if matches!(spec, ColorSpec::CurrentColor | ColorSpec::CurrentColorAlpha(_)) {
        return None;
    }
    Some(spec.resolve(Rgba::rgb(0.0, 0.0, 0.0), scheme))
}

/// Parses one CSS color using `current` for `currentColor` and relative/mixed forms.
pub fn parse_color_with_current(raw: &str, current: Rgba, scheme: ColorScheme) -> Option<Rgba> {
    let spec = parse(text::trim(raw))?;
    Some(spec.resolve(current, scheme))
}
