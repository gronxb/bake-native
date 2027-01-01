use super::*;

/// What the styles say about the position of a box that is not there (`display: contents`): it is placed nowhere.
fn said_position(n: &Node) -> u8 {
    let css = || n.css_computed.as_deref().map_or(POSITION_STATIC, |css| crate::css_bridge::position_code(css.position));
    n.style.get(StyleKey::Position).map_or_else(css, |said| said.value as u8)
}

impl DocCore {
    pub unsafe fn computed_style_prop(&self, node: *const Node, prop: &str) -> String {
        if node.is_null() || prop.is_empty() || prop == "-bake-unsupported" {
            return String::new();
        }
        let n = &*node;
        if prop.starts_with("--") {
            let raw = n
                .css_computed
                .as_deref()
                .and_then(|css| css.custom_properties.get(prop))
                .or_else(|| {
                    if n.is_root {
                        self.css
                            .root_style()
                            .and_then(|r| r.custom_properties.get(prop))
                    } else {
                        None
                    }
                });
            if let Some(v) = raw {
                let insets = if self.is_in_window_layer(node) {
                    self.overlays.modal_viewport().map_or(self.safe_insets, |vp| vp.insets)
                } else {
                    self.safe_insets
                };
                // Serialize env() in custom properties at the same precision as computed px lengths.
                let [top, right, bottom, left] = insets.map(css_number);
                let sa = bake_css::SafeAreaInsets { top, right, bottom, left };
                return bake_css::substitute_env(v, &sa).unwrap_or_else(|| v.clone());
            }
            return String::new();
        }
        let kebab = camel_to_kebab(prop);
        let c = &n.computed;
        // A ring is drawn as the border of a box that has none.
        let border = |width| format_px(if c.border_is_ring { 0. } else { width });
        match kebab.as_str() {
            "padding-top" => format_dim(c.padding_top),
            "padding-right" => format_dim(c.padding_right),
            "padding-bottom" => format_dim(c.padding_bottom),
            "padding-left" => format_dim(c.padding_left),
            "margin-top" => format_dim(c.margin_top),
            "margin-right" => format_dim(c.margin_right),
            "margin-bottom" => format_dim(c.margin_bottom),
            "margin-left" => format_dim(c.margin_left),
            "top" => format_dim(c.top),
            "right" => format_dim(c.right),
            "bottom" => format_dim(c.bottom),
            "left" => format_dim(c.left),
            "width" => {
                if let Some(f) = n.applied.frame {
                    format_px(f.w)
                } else {
                    format_dim(c.width)
                }
            }
            "height" => {
                if let Some(f) = n.applied.frame {
                    format_px(f.h)
                } else {
                    format_dim(c.height)
                }
            }
            "background-color" => format_argb(c.background_color),
            "color" => format_argb(c.inherited.color),
            "display" => match c.display {
                DISPLAY_FLEX => "flex",
                DISPLAY_BLOCK => "block",
                DISPLAY_GRID => "grid",
                DISPLAY_NONE => "none",
                DISPLAY_INLINE => "inline",
                DISPLAY_INLINE_BLOCK => "inline-block",
                DISPLAY_INLINE_FLEX => "inline-flex",
                DISPLAY_CONTENTS => "contents",
                _ => "block",
            }
            .to_owned(),
            "position" => match if c.display == DISPLAY_CONTENTS { said_position(n) } else { c.position } {
                POSITION_STATIC => "static",
                POSITION_RELATIVE => "relative",
                POSITION_ABSOLUTE => "absolute",
                POSITION_FIXED => "fixed",
                POSITION_STICKY => "sticky",
                _ => "static",
            }
            .to_owned(),
            "flex-direction" => match c.flex_direction {
                0 => "row",
                2 => "row-reverse",
                3 => "column-reverse",
                _ => "column",
            }
            .to_owned(),
            "direction" => if c.inherited.direction == 1 { "rtl" } else { "ltr" }.to_owned(),
            "opacity" => format_num(c.opacity),
            "transform" => {
                let active = n.direct_transform.or_else(|| c.has_transform.then_some(c.transform));
                match active {
                    Some(t) => format!(
                        "matrix({}, {}, {}, {}, {}, {})",
                        format_num(t.a),
                        format_num(t.b),
                        format_num(t.c),
                        format_num(t.d),
                        format_num(t.tx),
                        format_num(t.ty),
                    ),
                    None => "none".to_owned(),
                }
            }
            "animation-name" => {
                if let Some(css) = n.css_computed.as_deref() {
                    if !css.motion.animations.is_empty() {
                        return css
                            .motion
                            .animations
                            .iter()
                            .map(|a| a.name.as_str())
                            .collect::<Vec<_>>()
                            .join(", ");
                    }
                    if let Some(decl) = css.declared.get("animation-name") {
                        return decl.clone();
                    }
                }
                "none".to_owned()
            }
            "font-size" => format_px(c.inherited.font_size),
            "line-height" => {
                if c.inherited.line_height > 0.0 {
                    format_px(c.inherited.line_height)
                } else {
                    "normal".to_owned()
                }
            }
            "font-weight" => c.inherited.font_weight.to_string(),
            "font-family" => {
                if let Some(css) = n.css_computed.as_deref() {
                    if !css.font_family.is_empty() {
                        return css.font_family.join(", ");
                    }
                }
                "system-ui".to_owned()
            }
            "visibility" => if c.inherited.visibility == 1 { "hidden" } else { "visible" }.to_owned(),
            "z-index" => c.z_index.to_string(),
            "border-top-width" => border(c.border_width_top),
            "border-right-width" => border(c.border_width_right),
            "border-bottom-width" => border(c.border_width_bottom),
            "border-left-width" => border(c.border_width_left),
            "border-radius" => format_px(c.border_radius_tl),
            "overflow-x" => overflow_keywords(n).0.to_owned(),
            "overflow-y" => overflow_keywords(n).1.to_owned(),
            // CSSOM: one value if both axes agree, else `x y`.
            "overflow" => match overflow_keywords(n) {
                (x, y) if x == y => x.to_owned(),
                (x, y) => format!("{x} {y}"),
            },
            "scroll-margin-top" => format_css_length(
                n.css_computed.as_deref().map_or(bake_css::Length::Px(0.0), |css| css.c1.scroll_margin.top),
            ),
            "scroll-margin-right" => format_css_length(
                n.css_computed.as_deref().map_or(bake_css::Length::Px(0.0), |css| css.c1.scroll_margin.right),
            ),
            "scroll-margin-bottom" => format_css_length(
                n.css_computed.as_deref().map_or(bake_css::Length::Px(0.0), |css| css.c1.scroll_margin.bottom),
            ),
            "scroll-margin-left" => format_css_length(
                n.css_computed.as_deref().map_or(bake_css::Length::Px(0.0), |css| css.c1.scroll_margin.left),
            ),
            "scroll-padding-top" => format_css_length(
                n.css_computed.as_deref().map_or(bake_css::Length::Auto, |css| css.c1.scroll_padding.top),
            ),
            "scroll-padding-right" => format_css_length(
                n.css_computed.as_deref().map_or(bake_css::Length::Auto, |css| css.c1.scroll_padding.right),
            ),
            "scroll-padding-bottom" => format_css_length(
                n.css_computed.as_deref().map_or(bake_css::Length::Auto, |css| css.c1.scroll_padding.bottom),
            ),
            "scroll-padding-left" => format_css_length(
                n.css_computed.as_deref().map_or(bake_css::Length::Auto, |css| css.c1.scroll_padding.left),
            ),
            other => n
                .css_computed
                .as_deref()
                .and_then(|css| css.declared.get(other).cloned())
                .unwrap_or_default(),
        }
    }
}

/// `overflow-x` and `overflow-y` of the computed pair that layout and scrolling read. It has one number for `scroll` and
/// `auto`, and one for `clip` and `hidden`. CSS text says which of the two words it was, the element's style object does not.
fn overflow_keywords(n: &Node) -> (&'static str, &'static str) {
    let (x, y) = (n.computed.overflow_x, n.computed.overflow_y);
    let keyword = |axis: StyleKey, number: u8, css: fn(&bake_css::ComputedStyle) -> &'static str| {
        let own = [StyleKey::Overflow, axis].into_iter().any(|key| n.style.get(key).is_some());
        let text = n.css_computed.as_deref().filter(|_| !own).map(css);
        match number {
            1 if text == Some("clip") => "clip",
            1 => "hidden",
            2 if text == Some("scroll") => "scroll",
            2 => "auto",
            _ => "visible",
        }
    };
    (
        keyword(StyleKey::OverflowX, x, |css| css.overflow_x.as_str()),
        keyword(StyleKey::OverflowY, y, |css| css.overflow_y.as_str()),
    )
}

/// Whether `clip` takes the scroll range of each axis, also beside an axis that scrolls. A box with `clip` and no axis that
/// scrolls keeps its ranges and its offset, because it has the offset again when it scrolls later. Its host view may stay a scroll
/// view until then: that of a `ScrollView`, or of a box whose CSS names a scrolling axis that its style object took.
pub(super) fn clipped_axes(n: &Node) -> (bool, bool) {
    let (x, y) = overflow_keywords(n);
    let scrolls = |axis| !matches!(axis, "clip" | "visible");
    if !scrolls(x) && !scrolls(y) {
        return (false, false);
    }
    (x == "clip", y == "clip")
}

fn camel_to_kebab(prop: &str) -> String {
    let mut out = String::with_capacity(prop.len() + 4);
    for ch in prop.chars() {
        if ch.is_ascii_uppercase() {
            out.push('-');
            out.push(ch.to_ascii_lowercase());
        } else {
            out.push(ch);
        }
    }
    out
}

fn css_number(v: f32) -> f64 {
    if (v - v.round()).abs() < 1e-4 {
        (v.round() as i64) as f64
    } else {
        (f64::from(v) * 10_000.0).round_ties_even() / 10_000.0
    }
}

pub(super) fn format_num(v: f32) -> String {
    css_number(v).to_string()
}

fn format_px(v: f32) -> String {
    format!("{}px", format_num(v))
}

fn format_dim(d: Dim) -> String {
    match d {
        Dim::Auto => "auto".to_owned(),
        Dim::Point(v) => format_px(v),
        Dim::Percent(p) => format!("{}%", format_num(p)),
        Dim::Calc(px, pct) => format!("calc({}% + {}px)", format_num(pct), format_num(px)),
        Dim::Math(id) => id.format_css(),
    }
}

fn format_css_length(l: bake_css::Length) -> String {
    match l {
        bake_css::Length::Auto => "auto".to_owned(),
        bake_css::Length::None => "none".to_owned(),
        bake_css::Length::Px(v) => format_px(v as f32),
        bake_css::Length::Percent(p) => format!("{}%", format_num(p as f32)),
        bake_css::Length::Calc { px, percent } => {
            format!("calc({}% + {}px)", format_num(percent as f32), format_num(px as f32))
        }
        bake_css::Length::Math(id) => id.format_css(),
    }
}

fn format_argb(argb: u32) -> String {
    let a = (argb >> 24) & 0xFF;
    let r = (argb >> 16) & 0xFF;
    let g = (argb >> 8) & 0xFF;
    let b = argb & 0xFF;
    if a == 255 {
        format!("rgb({r}, {g}, {b})")
    } else if a == 0 {
        format!("rgba({r}, {g}, {b}, 0)")
    } else {
        let af = format_num((a as f32) / 255.0);
        format!("rgba({r}, {g}, {b}, {af})")
    }
}
