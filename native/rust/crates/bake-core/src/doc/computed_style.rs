use super::*;

impl<H: NativeHostConfig> Doc<H> {
    /// Query a resolved CSS computed style property (including `--*` custom properties) for `getComputedStyle`.
    /// Why the hosts cannot draw `node` as Chromium does, if they cannot (fail closed: the
    /// signal driver reads it through `computedStyle(node, '-bake-unsupported')` after every
    /// commit and throws). A `<table>`: what [`crate::table`] does not lay out
    /// ([`crate::table::unsupported_reason`]). A `<fieldset>`:
    /// - a border style the hosts draw solid (`groove`, the user-agent `2px groove`, `ridge`,
    ///   `inset`, `outset`, `double`);
    /// - a painted box (background, border, box-shadow, outline) under a rendered legend:
    ///   Chromium paints it from the legend's middle and cuts the top border behind the legend.
    pub unsafe fn unsupported_reason(&self, node: *const Node) -> Option<String> {
        let n = &*node;
        if n.kind == Tag::Table {
            return crate::table::unsupported_reason(node);
        }
        if n.kind != Tag::Fieldset || n.removed || n.computed.is_hidden() {
            return None;
        }
        if let Some(css) = n.css_computed.as_deref() {
            let b = &css.border_style;
            let w = &css.border_width;
            for (style, width) in [(&b.top, w.top), (&b.right, w.right), (&b.bottom, w.bottom), (&b.left, w.left)] {
                let style = style.to_ascii_lowercase();
                if width > 0.0 && matches!(style.as_str(), "groove" | "ridge" | "inset" | "outset" | "double") {
                    return Some(format!(
                        "draws a `{style}` border (the user-agent fieldset border is `2px groove`), which native targets draw solid. Instead: reset the border (Tailwind's preflight does) or set a solid one"
                    ));
                }
            }
        }
        let rendered_legend = n.children.iter().any(|&c| {
            (*c).kind == Tag::Legend
                && !(*c).removed
                && (*c).computed.display != DISPLAY_NONE
                && !matches!((*c).computed.position, crate::sticky::POSITION_ABSOLUTE | crate::sticky::POSITION_FIXED)
        });
        if !rendered_legend {
            return None;
        }
        let c = &n.computed;
        let mut painted = Vec::new();
        if (c.background_color >> 24) != 0 || c.gradient.stop_count > 0
            || n.css_computed.as_deref().is_some_and(|css| {
                css.bg.background_image.is_some()
                    || css.bg.background_gradient.is_some()
                    || css.bg.background_radial.is_some()
                    || css.bg.background_conic.is_some()
            })
        {
            painted.push("a background");
        }
        if [c.border_width_top, c.border_width_right, c.border_width_bottom, c.border_width_left].iter().any(|&w| w > 0.0) {
            painted.push(if c.border_is_ring { "a ring" } else { "a border" });
        }
        if c.shadow.is_visible() {
            painted.push("a box-shadow");
        }
        if n.css_computed.as_deref().is_some_and(|css| css.used_outline_width() > 0.0) {
            painted.push("an outline");
        }
        (!painted.is_empty()).then(|| {
            format!(
                "paints {} under its rendered <legend>: Chromium paints the box from the legend's middle and cuts the top border behind the legend, which native targets do not draw. Instead: paint the box on a wrapper element, or use a heading instead of the <legend>",
                painted.join(", ")
            )
        })
    }

    pub unsafe fn computed_style_prop(&self, node: *const Node, prop: &str) -> String {
        if node.is_null() || prop.is_empty() {
            return String::new();
        }
        if prop == "-bake-unsupported" {
            return self.unsupported_reason(node).unwrap_or_default();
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
                let insets = if self.is_in_modal_subtree(node) {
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
            "position" => match c.position {
                POSITION_STATIC => "static",
                POSITION_RELATIVE => "relative",
                POSITION_ABSOLUTE => "absolute",
                POSITION_FIXED => "fixed",
                POSITION_STICKY => "sticky",
                _ => "static",
            }
            .to_owned(),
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
            "border-radius" => format_px(c.border_radius_tl),
            "overflow-x" => match c.overflow_x {
                1 => "hidden",
                2 => "auto",
                _ => "visible",
            }
            .to_owned(),
            "overflow-y" => match c.overflow_y {
                1 => "hidden",
                2 => "auto",
                _ => "visible",
            }
            .to_owned(),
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
