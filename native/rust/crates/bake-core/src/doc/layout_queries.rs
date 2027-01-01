use super::*;
use crate::layout::{KnownGrids, PlacedFrom};

mod container_room;
mod grid_columns;
mod offsets;
mod query_container;
mod text_widths;

pub(super) use text_widths::TextWidths;

impl DocCore {
    /// What the layout's place of `node` leaves out, in device pixels: a box that no other box of the document
    /// contains is placed from a box of the page. Zero for every other box.
    pub(super) unsafe fn page_offset_of(&self, node: *const Node, is_top_layer: bool) -> (f64, f64) {
        if let Some(i) = (*node).page_box() {
            return self.layout.page_box_origin(i);
        }
        let position = (*node).computed.position;
        let from = match position {
            _ if is_top_layer => return (0., 0.),
            POSITION_ABSOLUTE => PlacedFrom::Absolute,
            POSITION_FIXED => PlacedFrom::Fixed,
            _ => PlacedFrom::Flow,
        };
        let block = if from == PlacedFrom::Flow { (*node).parent } else { containing_block_of(node, position) };
        if block.is_null() || !(*block).is_root { (0., 0.) } else { self.layout.page_offset(from) }
    }

    /// A box's layout (border) box in viewport coordinates, from the Taffy frames and the scroll
    /// offsets of what contains it; transforms and sticky offsets are not applied (CSS Anchor
    /// Positioning uses the anchor's layout box).
    unsafe fn layout_viewport_rect(&self, node: *mut Node) -> Frame {
        if (*node).is_root || (*node).parent.is_null() {
            return Frame { x: 0.0, y: 0.0, w: self.viewport_w, h: self.viewport_h };
        }
        let raw = self.layout.frame((*node).layout_id);
        if self.overlays.is_open(node) {
            return raw;
        }
        let pos = (*node).computed.position;
        let origin_of = |doc: &Self, c: *mut Node| {
            let r = doc.layout_viewport_rect(c);
            let scroll = (*c).shown_from_start();
            (r.x - scroll.0, r.y - scroll.1)
        };
        let (ox, oy) = if pos == POSITION_FIXED && !has_fixed_cb_ancestor(node) {
            (0.0, 0.0)
        } else if pos == POSITION_ABSOLUTE || pos == POSITION_FIXED {
            origin_of(self, containing_block_of(node, pos))
        } else {
            origin_of(self, (*node).parent)
        };
        let (px, py) = self.page_offset_of(node, false);
        let css = |device: f64| self.layout.grid().exact(device) as f32;
        Frame { x: ox + css(px) + raw.x, y: oy + css(py) + raw.y, w: raw.w, h: raw.h }
    }

    /// Resolve the `anchor()` insets and `anchor-size()` sizes of every positioned box against its
    /// anchor's laid-out box (the last box in tree order whose `anchor-name` has the name, outside
    /// the anchored box), trying its `position-try-fallbacks` flips in order when the base insets
    /// overflow the containing block, and write them as px for the next layout. A function with no
    /// such anchor, or a side of the other axis, keeps its fallback. Returns whether any changed.
    /// CSS Container Queries Level 1: update each query container's laid-out content-box size
    /// (`container-type: inline-size | size`), and when any changed, re-resolve its descendants'
    /// styles and sync their Taffy styles so the next layout pass sees the matched `@container` rules.
    pub(super) unsafe fn resolve_container_queries(&mut self, host: &mut impl NativeHostConfig, known: &mut KnownGrids, vw: f32, vh: f32) -> bool {
        if !self.css.has_container_queries() || self.root.is_null() {
            self.text_widths = TextWidths::default();
            return false;
        }
        let mut changed: Vec<*mut Node> = Vec::new();
        let mut stack = vec![self.root];
        let mut rooms = container_room::Rooms::new(host, known);
        while let Some(n) = stack.pop() {
            if n.is_null() || (*n).removed {
                continue;
            }
            let is_container = (*n)
                .css_computed
                .as_deref()
                .is_some_and(|css| css.c1.container_type != bake_css::CssContainerType::Normal);
            if is_container {
                let size = self.query_size(n, &mut rooms);
                let same = match ((*n).container_size, size) {
                    (Some((pw, ph)), Some((cw, ch))) => (pw - cw).abs() <= 0.01 && (ph - ch).abs() <= 0.01,
                    (before, now) => before == now,
                };
                if !same {
                    (*n).container_size = size;
                    changed.push(n);
                }
            }
            stack.extend((*n).children.iter().copied());
        }
        self.text_widths.end_pass();
        if changed.is_empty() {
            return false;
        }
        let mut dummy_stats = CommitStats::default();
        for c in changed {
            // Mark descendants dirty so restyle_and_sync_layout re-evaluates `@container` rules.
            let mut sub: Vec<*mut Node> = (*c).children.clone();
            while let Some(d) = sub.pop() {
                if d.is_null() || (*d).removed {
                    continue;
                }
                mark_dirty(d, DIRTY_STYLE);
                sub.extend((*d).children.iter().copied());
            }
            let parent_inh = (*c).computed.inherited;
            let parent_clamp = self.clamp_for_children_of(&*c);
            let in_modal = self.is_in_window_layer(c);
            let scope = self.css.scope_of(c);
            let window = if in_modal { self.overlays.modal_viewport() } else { None };
            let parent_css = self.css_for_children_of(c, window.is_some(), scope);
            let kids = (*c).children.clone();
            let mut parent_hidden = false;
            let mut ancestor = c;
            while !ancestor.is_null() && !(*ancestor).is_root {
                if (*ancestor).computed.display == DISPLAY_NONE {
                    parent_hidden = true;
                    break;
                }
                ancestor = (*ancestor).parent;
            }
            for kid in kids {
                if !kid.is_null() && !(*kid).removed {
                    self.restyle_and_sync_layout(
                        kid,
                        parent_inh,
                        parent_css.as_ref(),
                        parent_clamp,
                        true,
                        in_modal,
                        parent_hidden,
                        parent_hidden,
                        scope,
                        vw,
                        vh,
                        &mut dummy_stats,
                    );
                }
            }
            // As after every restyle, the boxes around the restyled ones follow, from the inside out: the container, and
            // each text around it, because its parts are parts of their text.
            let (w, h) = window.map_or((vw, vh), |window| window.size);
            let mut around = c;
            loop {
                self.sync_layout_box(around, false, w, h);
                around = (*around).parent;
                if around.is_null() || !(*around).kind.is_text_host() {
                    break;
                }
            }
        }
        true
    }

    pub(super) unsafe fn resolve_anchor_insets(&mut self, vw: f32, vh: f32) -> bool {
        let mut named: Vec<(*mut Node, Arc<CssComputed>)> = Vec::new();
        let mut anchored: Vec<(*mut Node, Arc<CssComputed>)> = Vec::new();
        let mut stack = vec![self.root];
        while let Some(n) = stack.pop() {
            if n.is_null() || (*n).removed {
                continue;
            }
            if let Some(css) = (*n).css_computed.as_ref() {
                if !css.c1.anchor_name.is_empty() {
                    named.push((n, css.clone()));
                }
                let positioned = matches!((*n).computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
                    || self.overlays.is_open(n);
                if positioned && css.c1.anchors.as_ref().is_some_and(|a| !a.is_empty()) {
                    anchored.push((n, css.clone()));
                }
            }
            stack.extend((*n).children.iter().rev().copied());
        }
        self.layout_state.set_has_anchored(!anchored.is_empty());
        let mut changed = false;
        for (n, css) in anchored {
            let refs = css.c1.anchors.as_ref().unwrap();
            let cb = if self.overlays.is_open(n)
                || ((*n).computed.position == POSITION_FIXED && !has_fixed_cb_ancestor(n))
            {
                Frame { x: 0.0, y: 0.0, w: vw, h: vh }
            } else {
                // The padding box of the containing block, as the content in it scrolls.
                let c = containing_block_of(n, (*n).computed.position);
                let r = if (*c).is_root {
                    let from = if (*n).computed.position == POSITION_FIXED { PlacedFrom::Fixed } else { PlacedFrom::Absolute };
                    self.layout.page_frame(from, (vw, vh))
                } else {
                    self.layout_viewport_rect(c)
                };
                let s = &(*c).computed;
                let scroll = (*c).shown_from_start();
                Frame {
                    x: r.x + s.border_width_left - scroll.0,
                    y: r.y + s.border_width_top - scroll.1,
                    w: r.w - s.border_width_left - s.border_width_right,
                    h: r.h - s.border_width_top - s.border_width_bottom,
                }
            };
            // The anchor box an `anchor()` / `anchor-size()` names (or the `position-anchor`).
            let anchor_box = |doc: &Self, name: Option<&str>| -> Option<Frame> {
                let name = name.or(css.c1.position_anchor.as_deref())?;
                let &(a, _) = named.iter().rev().find(|(a, acss)| {
                    *a != n && !contains_node(n, *a) && acss.c1.anchor_name.iter().any(|x| x == name)
                })?;
                Some(doc.layout_viewport_rect(a))
            };
            let mut next = (*n).computed;

            // anchor-size(): the anchor's width or height (width, height, min-, max-).
            for (k, f) in refs.sizes.iter().enumerate() {
                let Some(f) = f else { continue };
                let Some(ar) = anchor_box(self, f.name.as_deref()) else { continue };
                let horizontal = match f.what {
                    bake_css::AnchorDim::Same => k % 2 == 0,
                    bake_css::AnchorDim::Width => true,
                    bake_css::AnchorDim::Height => false,
                };
                let v = Dim::Point(if horizontal { ar.w } else { ar.h } + f.offset as f32);
                match k {
                    0 => next.width = v,
                    1 => next.height = v,
                    2 => next.min_width = v,
                    3 => next.min_height = v,
                    4 => next.max_width = v,
                    _ => next.max_height = v,
                }
            }

            // The four insets under a `position-try-fallbacks` option (FLIP_BLOCK / FLIP_INLINE
            // bits; 0 is the base style): a flip moves each inset to the opposite property and
            // flips the side its `anchor()` takes. An inset without `anchor()`, or whose anchor
            // is missing, takes its specified value (an `anchor()`'s fallback).
            // Numeric inline styles win over the stylesheet here as in the initial cascade.
            // In particular, top:auto clears [popover]'s inset:0 for a bottom-anchored tooltip.
            let ctx = crate::style::ResolveCtx {
                viewport_w: vw,
                viewport_h: vh,
                root_font_size: self.effective_root_font_size(),
                font_size: next.inherited.font_size,
            };
            let inline_insets = [StyleKey::Top, StyleKey::Right, StyleKey::Bottom, StyleKey::Left]
                .map(|key| (*n).style.get(key));
            let specified = [css.top, css.right, css.bottom, css.left];
            let insets_for = |doc: &Self, flags: u8| -> [Dim; 4] {
                let block = flags & bake_css::FLIP_BLOCK != 0;
                let inline = flags & bake_css::FLIP_INLINE != 0;
                let mut out = [Dim::Auto; 4];
                for (j, slot) in out.iter_mut().enumerate() {
                    let src = match j {
                        0 | 2 if block => 2 - j,
                        1 | 3 if inline => 4 - j,
                        _ => j,
                    };
                    if inline_insets[src].is_some() {
                        *slot = Dim::from_entry(inline_insets[src], Dim::Auto, ctx);
                        continue;
                    }
                    let resolved = refs.insets[src].as_ref().and_then(|f| {
                        let ar = anchor_box(doc, f.name.as_deref())?;
                        let frac = f.what.flipped(block, inline).fraction(j)? as f32;
                        let v = if j == 0 || j == 2 {
                            let at = ar.y + frac * ar.h;
                            if j == 0 { at - cb.y } else { cb.y + cb.h - at }
                        } else {
                            let at = ar.x + frac * ar.w;
                            if j == 3 { at - cb.x } else { cb.x + cb.w - at }
                        };
                        Some(Dim::Point(v + f.offset as f32))
                    });
                    *slot = resolved.unwrap_or_else(|| crate::css_bridge::len_to_dim(specified[src], Dim::Auto));
                }
                out
            };
            // Whether the box, at its laid-out size, stays inside its containing block with these
            // insets (unknown when neither inset of an axis is a length: assumed to fit).
            let size = self.layout.frame((*n).layout_id);
            let fits = |ins: &[Dim; 4]| -> bool {
                let px = |d: Dim, base: f32| match d {
                    Dim::Point(v) => Some(v),
                    Dim::Percent(p) => Some(p / 100.0 * base),
                    Dim::Calc(v, p) => Some(v + p / 100.0 * base),
                    Dim::Math(id) => Some(id.eval(f64::from(base)) as f32),
                    Dim::Auto => None,
                };
                let m = |d: Dim| px(d, cb.w).unwrap_or(0.0);
                let axis = |start: Dim, end: Dim, origin: f32, len: f32, own: f32, ms: f32, me: f32| {
                    let at = match (px(start, len), px(end, len)) {
                        (Some(t), _) => origin + t + ms,
                        (None, Some(b)) => origin + len - b - own - me,
                        _ => return true,
                    };
                    at >= origin - 0.5 && at + own <= origin + len + 0.5
                };
                let c = &(*n).computed;
                axis(ins[0], ins[2], cb.y, cb.h, size.h, m(c.margin_top), m(c.margin_bottom))
                    && axis(ins[3], ins[1], cb.x, cb.w, size.w, m(c.margin_left), m(c.margin_right))
            };
            let base = insets_for(self, 0);
            let chosen = if css.c1.position_try.is_empty() || fits(&base) {
                base
            } else {
                css.c1
                    .position_try
                    .iter()
                    .map(|&flags| insets_for(self, flags))
                    .find(|ins| fits(ins))
                    .unwrap_or(base)
            };
            next.top = chosen[0];
            next.right = chosen[1];
            next.bottom = chosen[2];
            next.left = chosen[3];

            let same = |a: Dim, b: Dim| match (a, b) {
                (Dim::Point(x), Dim::Point(y)) => (x - y).abs() < 0.001,
                _ => a == b,
            };
            let c = &mut (*n).computed;
            let moved = [
                (c.top, next.top), (c.right, next.right), (c.bottom, next.bottom), (c.left, next.left),
                (c.width, next.width), (c.height, next.height), (c.min_width, next.min_width),
                (c.min_height, next.min_height), (c.max_width, next.max_width), (c.max_height, next.max_height),
            ]
            .iter()
            .any(|&(a, b)| !same(a, b));
            if moved {
                *c = next;
                changed = true;
                let is_top_layer = self.overlays.is_open(n);
                self.layout.set_style((*n).layout_id, &(*n).computed, (*n).css_computed.as_deref(), (*n).is_root, is_top_layer, vw, vh);
                mark_dirty(n, DIRTY_LAYOUT);
            }
        }
        changed
    }

    /// `min-width` / `max-width: min-content | max-content`: measure the box's own intrinsic
    /// width (its content, without its width limits) and lay it out with that as the limit, as
    /// Chromium does. Taffy's min and max sizes take only lengths.
    /// Collect line-clamp roots in the same walk for sharing after line wrapping.
    /// Share the same Taffy solver as layout_pass for intrinsic-width probes.
    #[inline(never)]
    pub(super) unsafe fn prepare_layout_limits(
        layout: &mut TaffyLayout,
        root: *mut Node,
        overlays: &OverlayStack,
        vw: f32,
        vh: f32,
        measure: &mut dyn FnMut(*mut Node, MeasureWidth) -> (f32, f32),
        first: bool,
    ) -> Vec<*mut Node> {
        let keyword = |css: &CssComputed, prop: &str| {
            let v = css.declared.get(prop)?.trim();
            let v = v.strip_prefix("-webkit-").unwrap_or(v);
            if v.eq_ignore_ascii_case("min-content") {
                Some(true)
            } else if v.eq_ignore_ascii_case("max-content") {
                Some(false)
            } else {
                None
            }
        };
        let mut clamps = Vec::new();
        let mut found: Vec<(*mut Node, Option<bool>, Option<bool>)> = Vec::new();
        let mut stack = vec![root];
        while let Some(n) = stack.pop() {
            if n.is_null() || (*n).removed {
                continue;
            }
            // Recompute sibling budgets from natural placement after resizes and edits.
            if (*n).shared_line_limit.take().is_some() {
                layout.mark_dirty((*n).layout_id);
            }
            if (*n).computed.number_of_lines > 0 && !(*n).children.is_empty()
                && line_clamp::declares_clamp(&*n)
            {
                clamps.push(n);
            }
            if first && let Some(css) = (*n).css_computed.as_deref() {
                let (min, mut max) = (keyword(css, "min-width"), keyword(css, "max-width"));
                let parent = (*n).parent;
                if max.is_none()
                    && (*n).computed.field_sizing_content
                    && (*n).kind == Tag::TextInput
                    && (*n).computed.width == Dim::Auto
                    && !matches!((*n).computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
                    && !css.declared.contains_key("max-width")
                    && (*n).style.get(StyleKey::MaxWidth).is_none()
                    && !parent.is_null()
                    && matches!((*parent).computed.display, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK)
                {
                    max = Some(false);
                }
                if min.is_some() || max.is_some() {
                    found.push((n, min, max));
                }
            }
            stack.extend((*n).children.iter().copied());
        }
        // Innermost first: an outer box's content includes the limited inner boxes.
        for (n, min, max) in found.into_iter().rev() {
            let lid = (*n).layout_id;
            let mut limit = |content_min: bool| {
                let content_box = (*n).computed.box_sizing == 0;
                Dim::Point(layout.intrinsic_width(lid, content_min, content_box, &mut *measure))
            };
            let next_min = min.map(|m| limit(m));
            let next_max = max.map(|m| limit(m));
            let c = &mut (*n).computed;
            let mut changed = false;
            if let Some(v) = next_min.filter(|v| *v != c.min_width) {
                c.min_width = v;
                changed = true;
            }
            if let Some(v) = next_max.filter(|v| *v != c.max_width) {
                c.max_width = v;
                changed = true;
            }
            // The probe laid the subtree out; the box itself is laid out again either way.
            let is_top_layer = overlays.is_open(n);
            layout.set_style(lid, &(*n).computed, (*n).css_computed.as_deref(), (*n).is_root, is_top_layer, vw, vh);
            if changed {
                mark_dirty(n, DIRTY_LAYOUT);
            }
        }
        clamps
    }
}
