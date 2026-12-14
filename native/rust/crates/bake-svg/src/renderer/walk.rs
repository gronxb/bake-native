//! SVG document tree walker (`Renderer`): viewports, transforms, `<use>`, `<clipPath>`,
//! `<mask>`, opacity groups, bounding boxes, and `<text>`.

use std::collections::HashSet;

use crate::{Path, Rect, Size, SvgElement, SvgRgba, Transform};

use super::paint::resolve_paint;
use super::shapes::{plain_rect, shape_path, transform_rect, view_box, view_box_transform};
use super::style::{Doc, Style, fraction, href, length, units};
use super::{FillRule, MaskKind, Paint, SvgCanvas, TextRun};

const MAX_USE_DEPTH: usize = 32;

pub(super) struct Renderer<'a, 'd, Canvas: ?Sized> {
    pub(super) canvas: &'a mut Canvas,
    pub(super) doc: &'d Doc<'d>,
    /// `<use>` targets being drawn (cycles draw nothing).
    pub(super) using: HashSet<*const SvgElement>,
}

impl<'d, Canvas: SvgCanvas + ?Sized> Renderer<'_, 'd, Canvas> {
    /// A new viewport: the outermost `<svg>`, a nested `<svg>`, or a `<symbol>` instance.
    /// `el` holds the viewBox / preserveAspectRatio, `styled` the style (the `<use>` for a
    /// symbol).
    pub(super) fn viewport(&mut self, el: &SvgElement, styled: &SvgElement, viewport: Rect, parent: &Style, pre: Option<Style>) {
        self.clipped_viewport(el, styled, viewport, viewport, parent, pre);
    }

    /// [`Self::viewport`] whose overflow clip is `clip` (the outermost SVG: its pixel-snapped box).
    pub(super) fn clipped_viewport(&mut self, el: &SvgElement, styled: &SvgElement, viewport: Rect, clip: Rect, parent: &Style, pre: Option<Style>) {
        let size = viewport.size();
        let style = pre.unwrap_or_else(|| self.doc.style(styled, parent, size));
        if !style.display || !viewport.standardized_size().is_positive() {
            return;
        }
        self.canvas.save();
        if !style.overflow_visible {
            self.canvas.clip(clip);
        }
        let content_size = if let Some(vb) = view_box(el) {
            if !vb.standardized_size().is_positive() {
                self.canvas.restore();
                return;
            }
            self.canvas.concatenate(view_box_transform(
                vb,
                viewport,
                el.attribute("preserveAspectRatio"),
            ));
            vb.size()
        } else {
            self.canvas
                .concatenate(Transform::translation(viewport.min_x(), viewport.min_y()));
            size
        };
        self.effects(el, &style, content_size, |r| r.children(el, &style, content_size));
        self.canvas.restore();
    }

    pub(super) fn render(&mut self, el: &SvgElement, parent: &Style, vp: Size) {
        if el.is_text() {
            return;
        }
        let tag = el.local_name();
        match tag.as_str() {
            "svg" => {
                let style = self.doc.style(el, parent, vp);
                let rect = self.nested_rect(el, vp, None);
                self.with_transform(el, |r| r.viewport(el, el, rect, parent, Some(style)));
            }
            "g" | "a" | "switch" => {
                let style = self.doc.style(el, parent, vp);
                if !style.display {
                    return;
                }
                self.with_transform(el, |r| {
                    r.effects(el, &style, vp, |r| r.children(el, &style, vp));
                });
            }
            "use" => self.use_element(el, parent, vp),
            "text" => {
                let style = self.doc.style(el, parent, vp);
                if !style.display {
                    return;
                }
                self.with_transform(el, |r| {
                    r.effects(el, &style, vp, |r| r.text(el, &style, vp));
                });
            }
            _ => {
                let Some(path) = shape_path(el, &tag, vp) else {
                    return;
                };
                let style = self.doc.style(el, parent, vp);
                if !style.display || !style.visible {
                    return;
                }
                let plain_rect = (tag == "rect").then(|| plain_rect(el, vp)).flatten();
                self.with_transform(el, |r| {
                    r.effects(el, &style, vp, |r| r.paint(&path, plain_rect, &style, vp));
                });
            }
        }
    }

    fn nested_rect(&self, el: &SvgElement, vp: Size, sized_by: Option<&SvgElement>) -> Rect {
        let len = |e: &SvgElement, name, reference| e.exact(name).and_then(|v| length(v, reference));
        let dim = |name, reference| {
            sized_by
                .and_then(|u| len(u, name, reference))
                .or_else(|| len(el, name, reference))
                .unwrap_or(reference)
        };
        Rect::new(
            len(el, "x", vp.width).unwrap_or(0.0),
            len(el, "y", vp.height).unwrap_or(0.0),
            dim("width", vp.width),
            dim("height", vp.height),
        )
    }

    fn with_transform(&mut self, el: &SvgElement, body: impl FnOnce(&mut Self)) {
        self.canvas.save();
        if let Some(transform) = el.exact("transform").and_then(Transform::parse) {
            self.canvas.concatenate(transform);
        }
        body(self);
        self.canvas.restore();
    }

    fn use_element(&mut self, el: &SvgElement, parent: &Style, vp: Size) {
        let Some(target) = href(el).and_then(|id| self.doc.get(id)) else {
            return;
        };
        let key = target as *const SvgElement;
        if self.using.contains(&key) || self.using.len() >= MAX_USE_DEPTH {
            return;
        }
        let style = self.doc.style(el, parent, vp);
        if !style.display {
            return;
        }
        let x = el.exact("x").and_then(|v| length(v, vp.width)).unwrap_or(0.0);
        let y = el.exact("y").and_then(|v| length(v, vp.height)).unwrap_or(0.0);
        self.using.insert(key);
        self.with_transform(el, |r| {
            r.canvas.concatenate(Transform::translation(x, y));
            r.effects(el, &style, vp, |r| match target.local_name().as_str() {
                "symbol" => {
                    let rect = r.nested_rect(target, vp, Some(el));
                    let rect = Rect::new(0.0, 0.0, rect.width, rect.height);
                    let symbol_style = r.doc.style(target, &style, vp);
                    r.with_transform(target, |r| r.viewport(target, target, rect, &style, Some(symbol_style)));
                }
                "svg" => {
                    let rect = r.nested_rect(target, vp, Some(el));
                    let rect = Rect::new(rect.x, rect.y, rect.width, rect.height);
                    let svg_style = r.doc.style(target, &style, vp);
                    r.with_transform(target, |r| r.viewport(target, target, rect, &style, Some(svg_style)));
                }
                _ => r.render(target, &style, vp),
            });
        });
        self.using.remove(&key);
    }

    fn children(&mut self, el: &SvgElement, style: &Style, size: Size) {
        for child in &el.children {
            self.render(child, style, size);
        }
    }

    /// Clip path, mask and group opacity around `body`.
    fn effects(&mut self, el: &SvgElement, style: &Style, vp: Size, body: impl FnOnce(&mut Self)) {
        let clip = style.clip_path.as_deref().map(|id| self.doc.get(id).filter(|c| c.local_name() == "clippath"));
        let mask = style.mask.as_deref().map(|id| self.doc.get(id).filter(|m| m.local_name() == "mask"));
        // A reference to nothing (or to the wrong element) draws nothing, as in Chrome.
        if matches!(clip, Some(None)) || matches!(mask, Some(None)) {
            return;
        }
        let clip = clip.flatten();
        let mask = mask.flatten();
        if clip.is_none() && mask.is_none() {
            self.with_opacity(style.opacity, body);
            return;
        }
        let bbox = if clip.is_some_and(|c| units(c, "clipPathUnits", true))
            || mask.is_some_and(|m| units(m, "maskUnits", false) || units(m, "maskContentUnits", true))
        {
            self.bbox(el, style, vp)
        } else {
            None
        };
        self.canvas.save();
        let clip_layer = match clip {
            Some(c) => match self.clip_paths(c, el, style, vp, bbox) {
                Some(layer) => layer,
                None => {
                    self.canvas.restore();
                    return;
                }
            },
            None => None,
        };
        if clip_layer.is_some() {
            self.canvas.begin_mask();
        }
        if let Some(m) = mask {
            self.canvas.begin_mask();
            self.with_opacity(style.opacity, body);
            self.mask_content(m, style, vp, bbox);
            self.canvas.end_mask();
        } else {
            self.with_opacity(style.opacity, body);
        }
        if let Some(shapes) = clip_layer {
            self.canvas.mask_content(MaskKind::Alpha);
            for (path, rule) in shapes {
                self.canvas.fill(&path, &Paint::Color(SvgRgba::BLACK), rule);
            }
            self.canvas.end_mask();
        }
        self.canvas.restore();
    }

    /// Applies a `<clipPath>`: one shape becomes a path clip (Some(None)); several come back as
    /// shapes to draw as an alpha mask. None: the clip region is empty.
    #[allow(clippy::type_complexity)]
    fn clip_paths(
        &mut self,
        clip: &SvgElement,
        target: &SvgElement,
        target_style: &Style,
        vp: Size,
        bbox: Option<Rect>,
    ) -> Option<Option<Vec<(Path, FillRule)>>> {
        let _ = target;
        let mut base = self.doc.context_style(clip, target_style);
        base.opacity = 1.0;
        let mut t = clip.exact("transform").and_then(Transform::parse).unwrap_or(Transform::IDENTITY);
        if units(clip, "clipPathUnits", true) {
            let b = bbox.filter(|b| b.width > 0.0 && b.height > 0.0)?;
            t = t.then(Transform::new(b.width, 0.0, 0.0, b.height, b.x, b.y));
        }
        let mut shapes = Vec::new();
        for child in &clip.children {
            self.clip_shapes(child, &base, vp, t, &mut shapes, 0);
        }
        match shapes.len() {
            0 => None,
            1 => {
                let (path, rule) = shapes.pop().unwrap();
                self.canvas.clip_path(&path, rule);
                Some(None)
            }
            _ => Some(Some(shapes)),
        }
    }

    fn clip_shapes(&mut self, el: &SvgElement, parent: &Style, vp: Size, t: Transform, out: &mut Vec<(Path, FillRule)>, depth: usize) {
        if el.is_text() || depth > MAX_USE_DEPTH {
            return;
        }
        let tag = el.local_name();
        let style = self.doc.style(el, parent, vp);
        if !style.display {
            return;
        }
        let t = el.exact("transform").and_then(Transform::parse).unwrap_or(Transform::IDENTITY).then(t);
        match tag.as_str() {
            "use" => {
                let Some(target) = href(el).and_then(|id| self.doc.get(id)) else { return };
                let x = el.exact("x").and_then(|v| length(v, vp.width)).unwrap_or(0.0);
                let y = el.exact("y").and_then(|v| length(v, vp.height)).unwrap_or(0.0);
                if matches!(target.local_name().as_str(), "use" | "text") || shape_path(target, &target.local_name(), vp).is_some() {
                    self.clip_shapes(target, &style, vp, Transform::translation(x, y).then(t), out, depth + 1);
                }
            }
            "text" => {
                if style.visible {
                    for run in self.text_runs(el, &style, vp) {
                        out.push((run.path.transformed(t), style.clip_rule));
                    }
                }
            }
            _ => {
                if style.visible
                    && let Some(path) = shape_path(el, &tag, vp)
                {
                    out.push((path.transformed(t), style.clip_rule));
                }
            }
        }
    }

    fn mask_content(&mut self, mask: &SvgElement, target_style: &Style, vp: Size, bbox: Option<Rect>) {
        let style = self.doc.context_style(mask, target_style);
        self.canvas.mask_content(style.mask_type);
        // The mask region.
        let user = !units(mask, "maskUnits", false);
        let get = |name: &str, default: &str| mask.exact(name).unwrap_or(default).to_owned();
        let (x, y, w, h) = (get("x", "-10%"), get("y", "-10%"), get("width", "120%"), get("height", "120%"));
        let region = if user {
            (|| {
                Some(Rect::new(
                    length(&x, vp.width)?,
                    length(&y, vp.height)?,
                    length(&w, vp.width)?,
                    length(&h, vp.height)?,
                ))
            })()
        } else {
            bbox.filter(|b| b.width > 0.0 && b.height > 0.0).and_then(|b| {
                Some(Rect::new(
                    b.x + fraction(&x)? * b.width,
                    b.y + fraction(&y)? * b.height,
                    fraction(&w)? * b.width,
                    fraction(&h)? * b.height,
                ))
            })
        };
        let Some(region) = region.filter(|r| r.width > 0.0 && r.height > 0.0) else {
            return;
        };
        self.canvas.save();
        self.canvas.clip(region);
        let mut content_vp = vp;
        if units(mask, "maskContentUnits", true) {
            let Some(b) = bbox.filter(|b| b.width > 0.0 && b.height > 0.0) else {
                self.canvas.restore();
                return;
            };
            self.canvas.concatenate(Transform::new(b.width, 0.0, 0.0, b.height, b.x, b.y));
            content_vp = Size::new(1.0, 1.0);
        }
        self.children(mask, &style, content_vp);
        self.canvas.restore();
    }

    fn with_opacity(&mut self, opacity: f64, body: impl FnOnce(&mut Self)) {
        if opacity >= 1.0 {
            body(self);
        } else if opacity > 0.0 {
            self.canvas.begin_layer(opacity);
            body(self);
            self.canvas.end_layer();
        }
    }

    fn paint(&mut self, path: &Path, rect: Option<Rect>, style: &Style, vp: Size) {
        let bbox = || path.bounding_box_of_path();
        if let Some(paint) = resolve_paint(self.doc, &style.fill, style.fill_opacity, style, &bbox, vp) {
            match rect {
                Some(r) => self.canvas.fill_rect(r, &paint.as_paint()),
                None => self.canvas.fill(path, &paint.as_paint(), style.fill_rule),
            }
        }
        if style.stroke_style.width > 0.0
            && let Some(paint) = resolve_paint(self.doc, &style.stroke, style.stroke_opacity, style, &bbox, vp)
        {
            self.canvas.stroke(path, &paint.as_paint(), &style.stroke_style);
        }
    }

    /// The object bounding box of `el` in its user space (fill geometry, no stroke).
    fn bbox(&self, el: &SvgElement, style: &Style, vp: Size) -> Option<Rect> {
        self.bbox_depth(el, style, vp, 0)
    }

    fn bbox_depth(&self, el: &SvgElement, style: &Style, vp: Size, depth: usize) -> Option<Rect> {
        if depth > MAX_USE_DEPTH || el.is_text() {
            return None;
        }
        let tag = el.local_name();
        match tag.as_str() {
            "g" | "a" | "switch" | "svg" | "symbol" => {
                let mut out: Option<Rect> = None;
                for c in &el.children {
                    if c.is_text() {
                        continue;
                    }
                    let cs = self.doc.style(c, style, vp);
                    if !cs.display {
                        continue;
                    }
                    if let Some(b) = self.bbox_depth(c, &cs, vp, depth + 1) {
                        let b = match c.exact("transform").and_then(Transform::parse) {
                            Some(t) => transform_rect(b, t),
                            None => b,
                        };
                        out = Some(out.map_or(b, |o| o.union(b)));
                    }
                }
                out
            }
            "use" => {
                let target = href(el).and_then(|id| self.doc.get(id))?;
                let x = el.exact("x").and_then(|v| length(v, vp.width)).unwrap_or(0.0);
                let y = el.exact("y").and_then(|v| length(v, vp.height)).unwrap_or(0.0);
                let ts = self.doc.style(target, style, vp);
                let b = self.bbox_depth(target, &ts, vp, depth + 1)?;
                let b = match target.exact("transform").and_then(Transform::parse) {
                    Some(t) if target.local_name() != "symbol" => transform_rect(b, t),
                    _ => b,
                };
                Some(Rect::new(b.x + x, b.y + y, b.width, b.height))
            }
            "text" => {
                let runs = self.text_runs(el, style, vp);
                runs.iter().map(|r| r.cell).reduce(Rect::union)
            }
            _ => shape_path(el, &tag, vp)?.bounding_box_of_path(),
        }
    }

    fn text(&mut self, el: &SvgElement, style: &Style, vp: Size) {
        for run in self.text_runs(el, style, vp) {
            if !run.style.visible {
                continue;
            }
            let cell = run.cell;
            let bbox = || Some(cell);
            if let Some(paint) = resolve_paint(self.doc, &run.style.fill, run.style.fill_opacity, &run.style, &bbox, vp) {
                match &run.glyphs {
                    Some(g) => self.canvas.fill_text(g, &run.path, &paint.as_paint()),
                    None => self.canvas.fill(&run.path, &paint.as_paint(), FillRule::Winding),
                }
            }
            if run.style.stroke_style.width > 0.0
                && let Some(paint) = resolve_paint(self.doc, &run.style.stroke, run.style.stroke_opacity, &run.style, &bbox, vp)
            {
                self.canvas.stroke(&run.path, &paint.as_paint(), &run.style.stroke_style);
            }
        }
    }

    fn text_runs(&self, el: &SvgElement, style: &Style, vp: Size) -> Vec<TextRun> {
        crate::text::layout(self.doc, el, style, vp)
    }
}
