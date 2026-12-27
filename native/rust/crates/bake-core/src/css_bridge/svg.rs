//! SVG descendants share one native view. Resolve their document CSS paint/color
//! rules, inherited HTML ancestor SVG properties, `var(--*)` custom properties,
//! and strip host-owned root opacity before sending XML to the host, keeping the
//! original payload for theme and style changes.
use super::backend::{CssBackend, CssBackendResolver, CssSvgSession};
use super::svg_xml::{
    apply_xml_edits, escape_xml_attr, format_css_number, format_hex_rgba, has_modern_color_fn, has_var_fn,
    inline_style_declares, kebab_attr_name, resolve_declared_paint, resolve_presentation_attr, rewrite_inline_style,
    strip_root_svg_opacity,
};
use super::{CssComputed, CssEngine, NodeCssHandle, StyleContext};
use crate::node::{DIRTY_CUSTOM, Node};
use crate::style_keys::{StyleKey, UNIT_PERCENT, UNIT_POINT};
use bake_css::{RareGroup, SvgStyle, is_valid_property_value};
use roxmltree::{Document, Node as XmlNode};
use std::borrow::Cow;
use std::fmt::Write;
use std::ops::Range;
use std::sync::Arc;

fn has_kebab_attr(node: XmlNode<'_, '_>, kebab_name: &str) -> bool {
    node.attributes()
        .any(|a| kebab_attr_name(a.name()).eq_ignore_ascii_case(kebab_name))
}

fn is_wide_inherit(raw: &str) -> bool {
    let t = raw.trim();
    t.eq_ignore_ascii_case("inherit")
        || t.eq_ignore_ascii_case("unset")
        || t.eq_ignore_ascii_case("revert")
        || t.eq_ignore_ascii_case("revert-layer")
}

fn collect_declared_overrides(style: &CssComputed, include_color: bool) -> Vec<(&'static str, String)> {
    let mut overrides = Vec::new();
    if include_color
        && let Some(raw) = style.declared.get("color")
    {
        let val = if is_wide_inherit(raw) || !is_valid_property_value("color", raw) {
            "inherit".to_owned()
        } else {
            format_hex_rgba(style.color)
        };
        overrides.push(("color", val));
    }
    if let Some(raw) = style.declared.get("fill")
        && let Some(val) = resolve_declared_paint(raw, style.svg.fill, true, style.color, style.color_scheme)
    {
        overrides.push(("fill", val));
    }
    if let Some(raw) = style.declared.get("stroke")
        && let Some(val) = resolve_declared_paint(raw, style.svg.stroke, false, style.color, style.color_scheme)
    {
        overrides.push(("stroke", val));
    }
    if let Some(raw) = style.declared.get("fill-opacity") {
        let val = if is_wide_inherit(raw) || !is_valid_property_value("fill-opacity", raw) {
            "inherit".to_owned()
        } else {
            format_css_number(style.svg.fill_opacity.clamp(0.0, 1.0))
        };
        overrides.push(("fill-opacity", val));
    }
    if let Some(raw) = style.declared.get("stroke-opacity") {
        let val = if is_wide_inherit(raw) || !is_valid_property_value("stroke-opacity", raw) {
            "inherit".to_owned()
        } else {
            format_css_number(style.svg.stroke_opacity.clamp(0.0, 1.0))
        };
        overrides.push(("stroke-opacity", val));
    }
    if let Some(raw) = style.declared.get("stroke-width") {
        let trimmed = raw.trim();
        let val = if is_wide_inherit(trimmed) || !is_valid_property_value("stroke-width", trimmed) {
            "inherit".to_owned()
        } else if trimmed.ends_with('%') {
            trimmed.to_owned()
        } else {
            format_css_number(style.svg.stroke_width.max(0.0))
        };
        overrides.push(("stroke-width", val));
    }
    overrides
}

fn collect_root_inherited_attrs(svg: XmlNode<'_, '_>, root_style: &CssComputed) -> Vec<(&'static str, String)> {
    if root_style.svg.is_initial_ptr() {
        return Vec::new();
    }
    let init = SvgStyle::initial();
    let inline = svg.attribute("style").unwrap_or("");
    let can_inherit = |prop: &str| {
        !root_style.declared.contains_key(prop)
            && !has_kebab_attr(svg, prop)
            && !inline_style_declares(inline, prop)
    };
    let mut attrs = Vec::new();
    if root_style.svg.fill != init.fill && can_inherit("fill") {
        let val = root_style.svg.fill.map_or_else(|| "none".to_owned(), format_hex_rgba);
        attrs.push(("fill", val));
    }
    if root_style.svg.stroke != init.stroke && can_inherit("stroke") {
        let val = root_style.svg.stroke.map_or_else(|| "none".to_owned(), format_hex_rgba);
        attrs.push(("stroke", val));
    }
    if (root_style.svg.fill_opacity - init.fill_opacity).abs() > 1e-6 && can_inherit("fill-opacity") {
        attrs.push(("fill-opacity", format_css_number(root_style.svg.fill_opacity.clamp(0.0, 1.0))));
    }
    if (root_style.svg.stroke_opacity - init.stroke_opacity).abs() > 1e-6 && can_inherit("stroke-opacity") {
        attrs.push(("stroke-opacity", format_css_number(root_style.svg.stroke_opacity.clamp(0.0, 1.0))));
    }
    if (root_style.svg.stroke_width - init.stroke_width).abs() > 1e-6 && can_inherit("stroke-width") {
        attrs.push(("stroke-width", format_css_number(root_style.svg.stroke_width.max(0.0))));
    }
    attrs
}

fn record_element_edits(
    xml: &str,
    node: XmlNode<'_, '_>,
    style: &CssComputed,
    overrides: &[(&str, String)],
    inherited_attrs: &[(&str, String)],
    edits: &mut Vec<(Range<usize>, Option<String>)>,
) {
    for attr in node.attributes() {
        let raw_name = attr.name();
        if raw_name.eq_ignore_ascii_case("style") {
            continue;
        }
        let kebab = kebab_attr_name(raw_name);
        if let Some(resolved) = resolve_presentation_attr(
            &kebab,
            attr.value(),
            &style.custom_properties,
            style.color,
            style.color_scheme,
        ) {
            edits.push((attr.range_value(), Some(escape_xml_attr(&resolved))));
        }
    }

    let mut insert_buf = String::new();
    for (name, val) in inherited_attrs {
        write!(insert_buf, " {name}=\"{}\"", escape_xml_attr(val)).unwrap();
    }

    if let Some(style_attr) = node.attribute_node("style") {
        if let Some(rewritten) = rewrite_inline_style(
            style_attr.value(),
            overrides,
            &style.custom_properties,
            style.color,
            style.color_scheme,
        ) {
            edits.push((style_attr.range_value(), Some(rewritten)));
        }
    } else if !overrides.is_empty() {
        let mut css = String::new();
        for (i, (name, val)) in overrides.iter().enumerate() {
            if i > 0 {
                css.push(';');
            }
            write!(css, "{name}:{val}").unwrap();
        }
        write!(insert_buf, " style=\"{}\"", escape_xml_attr(&css)).unwrap();
    }

    if !insert_buf.is_empty() {
        let start = node.range().start;
        if let Some(rel) = xml[start..].find([' ', '\t', '\r', '\n', '/', '>']) {
            let pos = start + rel;
            edits.push((pos..pos, Some(insert_buf)));
        }
    }
}

impl<B: CssBackend> CssEngine<B> {
    pub(crate) fn sync_inline_svg(
        &self,
        node: &mut Node,
        my_css: Option<&Arc<CssComputed>>,
        parent_css: Option<&Arc<CssComputed>>,
        cx: StyleContext,
        motion_opacity: bool,
    ) {
        let host_owns_opacity = motion_opacity
            || node.style.get(StyleKey::Opacity).is_some_and(|e| {
                matches!(e.unit, UNIT_POINT | UNIT_PERCENT) && (e.value as f32).is_finite()
            })
            || node.direct_opacity.is_some()
            || my_css.is_some_and(|c| c.declared.contains_key("opacity"));
        let host_svg = NodeCssHandle(node as *const Node);
        if let Some(custom) = node.custom.as_mut() {
            let styled = custom.payload.as_deref().and_then(|xml| {
                self.prepare_inline_svg(xml, Some(host_svg), my_css, parent_css, cx, host_owns_opacity)
            });
            if styled != custom.styled_svg {
                custom.styled_svg = styled;
                node.dirty |= DIRTY_CUSTOM;
            }
        }
    }

    pub(crate) fn prepare_inline_svg(
        &self,
        xml: &str,
        host_svg: Option<NodeCssHandle>,
        root: Option<&Arc<CssComputed>>,
        parent_css: Option<&Arc<CssComputed>>,
        cx: StyleContext,
        host_owns_opacity: bool,
    ) -> Option<Box<str>> {
        let colored = root.and_then(|r| self.svg_colors(xml, host_svg, r, parent_css, cx));
        if !host_owns_opacity {
            return colored;
        }
        let base = colored.as_deref().unwrap_or(xml);
        strip_root_svg_opacity(base).map(String::into_boxed_str).or(colored)
    }

    pub(crate) fn svg_colors(
        &self,
        xml: &str,
        host_svg: Option<NodeCssHandle>,
        root: &Arc<CssComputed>,
        parent_css: Option<&Arc<CssComputed>>,
        cx: StyleContext,
    ) -> Option<Box<str>> {
        if self.sheets.is_empty()
            && root.svg.is_initial_ptr()
            && root.custom_properties.is_empty()
            && !has_var_fn(xml)
            && !has_modern_color_fn(xml)
            && !xml.contains("style=")
        {
            return None;
        }
        let (resolver, doc_root) = self.pick(cx)?;
        let doc = Document::parse(xml).ok()?;
        let svg = doc.root_element();
        let mut session = resolver.begin_svg_session(svg.id().get_usize(), host_svg);

        let root_style = self.resolve_root_svg_style(svg, host_svg, root, parent_css.unwrap_or(doc_root), &mut session);
        let mut edits: Vec<(Range<usize>, Option<String>)> = Vec::new();

        let root_has_color =
            has_kebab_attr(svg, "color") || inline_style_declares(svg.attribute("style").unwrap_or(""), "color");
        let root_overrides = collect_declared_overrides(&root_style, root_has_color);
        let root_inherited = collect_root_inherited_attrs(svg, &root_style);
        record_element_edits(xml, svg, &root_style, &root_overrides, &root_inherited, &mut edits);

        let mut ancestors = vec![(svg, root_style)];
        for node in svg.descendants().skip(1).filter(XmlNode::is_element) {
            while ancestors.last()?.0 != node.parent_element()? {
                ancestors.pop();
            }
            let parent = &ancestors.last()?.1;
            let style = session.resolve_descendant(node, parent);
            let mut overrides = collect_declared_overrides(&style, true);
            // The host owns the outer SVG. Inside it, each shape or group composites
            // once. Leave presentation attributes alone unless CSS overrides them.
            if style.declared.contains_key("opacity") {
                overrides.push(("opacity", format_css_number(style.opacity)));
            }
            if style.declared.contains_key("display") {
                overrides.push(("display", style.display.as_str().to_owned()));
            }
            record_element_edits(xml, node, &style, &overrides, &[], &mut edits);
            if node.first_element_child().is_some() {
                ancestors.push((node, style));
            }
        }

        apply_xml_edits(xml, &mut edits).map(String::into_boxed_str)
    }

    fn resolve_root_svg_style<S: CssSvgSession>(
        &self,
        svg: XmlNode<'_, '_>,
        host_svg: Option<NodeCssHandle>,
        root: &Arc<CssComputed>,
        parent_style: &Arc<CssComputed>,
        session: &mut S,
    ) -> Arc<CssComputed> {
        let Some(xml_inline) = svg.attribute("style").map(str::trim).filter(|s| !s.is_empty()) else {
            return root.clone();
        };
        let node_inline = host_svg
            .and_then(|h| unsafe { (*h.0).get_attr("style") })
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if node_inline == Some(xml_inline) {
            return root.clone();
        }
        let combined: Cow<'_, str> = match node_inline {
            Some(ni) => Cow::Owned(format!("{xml_inline};{ni}")),
            None => Cow::Borrowed(xml_inline),
        };
        let mut computed = session.resolve_root_inline(svg, &combined, parent_style.as_ref());
        if !inline_style_declares(&combined, "color") && computed.color != root.color {
            computed.color = root.color;
        }
        Arc::new(computed)
    }
}
