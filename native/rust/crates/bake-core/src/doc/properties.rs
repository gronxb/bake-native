use super::*;

impl StyleComputed {
    pub(super) fn set_direct_origin(&mut self, (x, y): (f32, f32)) {
        self.transform_origin_x = x;
        self.transform_origin_y = y;
        self.transform_origin_px_x = 0.;
        self.transform_origin_px_y = 0.;
    }
}

impl DocCore {
    /// Resolve the complete generational ID emitted by bind_handlers, including the root.
    ///
    /// # Safety
    /// The root and registered nodes must be live and accessible on the document thread.
    pub unsafe fn node_by_id(&self, id: u64) -> *mut Node {
        let id = crate::layout::layout_node_id(bake_host::NodeId::from_bits(id));
        std::iter::once(self.root).chain(self.nodes.iter().copied())
            .find(|&ptr| {
                // SAFETY: the document owns its root and unregisters nodes before freeing them.
                let n = unsafe { &*ptr };
                !n.removed && n.layout_id == id
            })
            .unwrap_or(std::ptr::null_mut())
    }

    /// The node of a painted view, by the layout ID in its paint link. The layout knows the node of every box but
    /// the page's own three, so only a miss looks at the nodes that paint the page.
    ///
    /// # Safety
    /// The document tree must be stable on the calling thread.
    pub unsafe fn painted_node(&self, id: u64) -> Option<*mut Node> {
        let id = crate::layout::layout_node_id(bake_host::NodeId::from_bits(id));
        self.layout.node_context(id).or_else(|| {
            let root = &*self.root;
            root.children[..page_boxes(root)].iter().copied().find(|&node| (*node).layout_id == id)
        })
    }

    /// Tree references also exist inside unmounted subtrees. Follow the parent
    /// chain to distinguish those nodes from descendants of this document.
    ///
    /// # Safety
    /// The document tree must be stable on the calling thread.
    pub unsafe fn is_connected(&self, mut node: *mut Node) -> bool {
        if node.is_null() || !self.owns_node(node) {
            return false;
        }
        while !node.is_null() && (*node).attached_to_tree && !(*node).removed {
            if node == self.root {
                return true;
            }
            node = (*node).parent;
        }
        false
    }

    pub fn owns_node(&self, node: *mut Node) -> bool {
        self.root == node || self.nodes.contains(&node)
    }

    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_custom_type(&mut self, node: *mut Node, type_id: CustomViewTypeId) {
        if node.is_null() || (*node).removed {
            return;
        }
        let data = (*node).custom.get_or_insert_with(CustomViewData::default);
        if data.type_id != type_id {
            data.type_id = type_id;
            if (*node).kind == Tag::Custom {
                (*node).control = ControlState::for_custom_type(type_id);
                self.layout.mark_dirty((*node).layout_id);
                self.layout_state.invalidate();
                mark_dirty(node, DIRTY_INITIAL);
            } else {
                mark_dirty(node, DIRTY_CUSTOM);
            }
        }
    }

    /// Returns true when the caller must immediately publish the new background.
    ///
    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn update_style(&mut self, node: *mut Node, key: StyleKey, value: f64, unit: u8) -> bool {
        if node.is_null() || (*node).removed {
            return false;
        }
        let relative_size = (key == StyleKey::FontSize).then(|| (*node).style.relative_font_size());
        let changed = (*node).style.set(key, value, unit);
        if !changed {
            if key.is_transform() && (*node).direct_transform.is_some() {
                (*node).direct_transform = None;
                (*node).direct_transform_origin = None;
                mark_dirty(node, DIRTY_STYLE | DIRTY_TRANSFORM);
            } else if key == StyleKey::Opacity && (*node).direct_opacity.is_some() {
                (*node).direct_opacity = None;
                mark_dirty(node, DIRTY_STYLE | DIRTY_VISUAL);
            }
            return false;
        }
        // Direct color-only fast path for live `<Text>` nodes: update computed color without
        // forcing DIRTY_STYLE so an immediately following `set_text` can push both color and text
        // in one direct host call with zero tree commit (and if no `set_text` follows, DIRTY_TEXT
        // still flushes on commit).
        if unit == crate::style_keys::UNIT_POINT
            && key == StyleKey::Color
            && !(*node).is_root
            && !(*node).view.is_null()
            && (*node).children.is_empty()
            && (*node).effective_view_kind() == VIEW_KIND_TEXT
            && ((*node).dirty & (DIRTY_STYLE | DIRTY_LAYOUT)) == 0
            && (*node).applied.text_applied
            && !crate::css_bridge::node_uses_current_color(&*node)
        {
            (*node).computed.inherited.color = value as u32;
            mark_dirty(node, DIRTY_TEXT);
            return false;
        }
        // Direct lineColor fast path for live `<Chart>` nodes: update computed line_color without
        // DIRTY_STYLE so `set_custom_floats` can flush points + new color directly in one host call.
        if unit == crate::style_keys::UNIT_POINT
            && key == StyleKey::LineColor
            && !(*node).is_root
            && !(*node).view.is_null()
            && ((*node).dirty & (DIRTY_STYLE | DIRTY_LAYOUT)) == 0
        {
            (*node).computed.line_color = value as u32;
            mark_dirty(node, DIRTY_CUSTOM);
            return false;
        }
        // Direct background-color fast path for live views (e.g. avatar/badge recycling in lists):
        // update computed.background_color + push AppliedVisual directly with zero DIRTY_STYLE or tree commit.
        if unit == crate::style_keys::UNIT_POINT
            && key == StyleKey::BackgroundColor
            && !(*node).is_root
            && !(*node).view.is_null()
            && ((*node).dirty & (DIRTY_STYLE | DIRTY_LAYOUT)) == 0
            && (*node).applied.visual.is_some()
        {
            (*node).computed.background_color = value as u32;
            // A hidden view can still have an applied visual. Keep that record
            // equal to what the host actually received until the box returns.
            if hidden_box::is_cleared(&*node) {
                (*node).unheard |= DIRTY_VISUAL;
                return false;
            }
            let next_bg = painted_background(&*node);
            if let Some(mut vis) = (*node).applied.visual
                && vis.bg_argb != next_bg
            {
                vis.bg_argb = next_bg;
                (*node).applied.visual = Some(vis);
                self.page_painted(node, next_bg, vis.opacity, page_background::Change::DirectColor);
                return true;
            }
            return false;
        }
        let mut bits = DIRTY_STYLE;
        if key.is_layout_relevant() {
            bits |= DIRTY_LAYOUT;
            self.layout_state.invalidate();
        }
        if key.is_visual() {
            bits |= DIRTY_VISUAL;
        }
        if key.is_transform() {
            (*node).direct_transform = None;
            (*node).direct_transform_origin = None;
            bits |= DIRTY_TRANSFORM;
        }
        if key == StyleKey::Opacity {
            (*node).direct_opacity = None;
        }
        if key.is_text_prop() {
            bits |= DIRTY_TEXT;
        }
        if key == StyleKey::LineColor {
            bits |= DIRTY_CUSTOM;
        }
        // The children count from another size, also when this element keeps its px.
        if relative_size.is_some_and(|before| before != (*node).style.relative_font_size()) {
            bits |= DIRTY_RESTYLE_SUBTREE;
        }
        mark_dirty(node, bits);
        false
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_style(&mut self, node: *mut Node, key: StyleKey, value: f64, unit: u8) {
        if self.update_style(node, key, value, unit) {
            self.publish_background(node);
        }
    }

    /// # Safety
    /// Call only for a live node that requested a background update.
    pub unsafe fn publish_background(&mut self, node: *mut Node) {
        if self.host.supports(|h| h.set_visual.is_some())
            && let Some(vis) = (*node).applied.visual
        {
            let flat = (*node).paint_span.flat;
            self.submit_paint(&mut *node, &vis.into(), flat, false);
        }
    }

    /// Move an existing inline translation without changing who owns the transform.
    /// A refusal leaves both the specified style and the displayed value untouched.
    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn try_style_translate(&mut self, node: *mut Node, x: f64, y: f64) -> bool {
        if node.is_null() || (*node).removed || !(*node).view_attached
            || (*node).view.is_null() || self.layout_dirty() || (*self.root).dirty != 0
            || (*node).dirty != 0 || (*node).direct_transform.is_some() || hidden_box::is_cleared(&*node)
            || !(self.host.supports_direct_transform() || self.host.supports_transform())
            || !(*node).computed.has_transform
            || !self.motion.is_empty()
            || (*node).css_computed.as_ref().is_some_and(|css| {
                !css.transform.is_empty() || !css.motion.transitions.is_empty() || !css.motion.animations.is_empty()
            })
        {
            return false;
        }
        let style = &mut (*node).style;
        if style.get(StyleKey::TranslateX).is_none() || style.get(StyleKey::TranslateY).is_none() {
            return false;
        }
        style.set(StyleKey::TranslateX, x, UNIT_POINT);
        style.set(StyleKey::TranslateY, y, UNIT_POINT);
        let t = Transform2D { tx: x as f32, ty: y as f32, ..(*node).computed.transform };
        (*node).computed.transform = t;
        self.apply_view_transform(node, true);
        true
    }

    /// Returns whether a host write occurred. A host may track only hierarchy
    /// and consume computed transforms itself, with neither transform callback.
    pub(super) unsafe fn apply_view_transform(&mut self, node: *mut Node, direct: bool) -> bool {
        let n = &mut *node;
        let t = n.presented_transform();
        let fr = n.applied.frame.unwrap_or_default();
        let (ox, oy) = n.computed.transform_origin_pct(fr.w, fr.h);
        if (n.applied.transform == Some(t) && n.applied_transform_origin == Some((ox, oy)))
            || (n.applied.transform.is_none() && t.is_identity() && n.direct_transform_origin.is_none())
        {
            return false;
        }
        let view = H::view_from_raw(n.view);
        if direct && self.host.supports_direct_transform() {
            self.host.set_transform_direct(view, &t.into(), ox, oy);
        } else if self.host.supports_transform() {
            self.host.set_transform(view, &t.into(), ox, oy);
        } else {
            return false;
        }
        n.applied.transform = Some(t);
        n.applied_transform_origin = Some((ox, oy));
        true
    }

    /// Zero-layout direct transform write (for 60/120fps animations & Octane signal bindings).
    /// Returns `true` when no commit is needed (including hierarchy-only hosts),
    /// or `false` when deferred to the next `commit`.
    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_transform_direct(&mut self, node: *mut Node, t: Transform2D) -> bool {
        self.write_direct_transform(node, t, None)
    }

    /// Override both matrix and percentage pivot until the next declarative transform write.
    ///
    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_transform_direct_with_origin(
        &mut self, node: *mut Node, t: Transform2D, ox: f32, oy: f32,
    ) -> bool {
        ox.is_finite() && oy.is_finite() && self.write_direct_transform(node, t, Some((ox, oy)))
    }

    unsafe fn write_direct_transform(
        &mut self, node: *mut Node, t: Transform2D, origin: Option<(f32, f32)>,
    ) -> bool {
        if node.is_null() || (*node).removed {
            return false;
        }
        // A finite JS number may overflow when the bridge narrows it to a host float.
        if ![t.a, t.b, t.c, t.d, t.tx, t.ty].into_iter().all(f32::is_finite) {
            return false;
        }
        if (*node).direct_transform == Some(t)
            && (*node).computed.transform == t
            && (*node).applied.transform == Some(t)
            && origin.is_none_or(|o| {
                (*node).direct_transform_origin == Some(o) && (*node).applied_transform_origin == Some(o)
            })
            && ((*node).dirty & DIRTY_TRANSFORM) == 0
        {
            return true;
        }
        if let Some(pivot) = origin {
            (*node).direct_transform_origin = Some(pivot);
            (*node).computed.set_direct_origin(pivot);
        }
        let had_direct = (*node).direct_transform.is_some();
        (*node).direct_transform = Some(t);
        (*node).computed.transform = t;
        if hidden_box::is_cleared(&*node) {
            (*node).unheard |= DIRTY_TRANSFORM;
            return false;
        }
        if !(*node).is_root
            && !(*node).view.is_null()
            && ((*node).dirty & (DIRTY_STYLE | DIRTY_LAYOUT)) == 0
            // Legacy hierarchy observers may consume the computed value alone.
            // A partial native table without either setter must defer the write.
            && (self.host.supports_direct_transform() || self.host.supports_transform()
                || self.host.legacy().is_some())
            && ((had_direct && ((*node).dirty & DIRTY_TRANSFORM) == 0)
                || !(*node).applied.has_lift_candidate)
        {
            (*node).paint_span.flat = false;
            self.apply_view_transform(node, true);
            (*node).dirty &= !DIRTY_TRANSFORM;
            return true;
        }
        mark_dirty(node, DIRTY_TRANSFORM);
        false
    }

    /// Zero-layout direct opacity write (for 60/120fps animations & Octane signal bindings).
    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_opacity_direct(&mut self, node: *mut Node, opacity: f32) {
        if node.is_null() || (*node).removed {
            return;
        }
        let clamped = opacity.clamp(0.0, 1.0);
        if (*node).direct_opacity == Some(clamped) && ((*node).computed.opacity - clamped).abs() <= f32::EPSILON {
            return;
        }
        let n = &mut *node;
        let svg = n.effective_view_kind() == VIEW_KIND_SVG;
        let first_override = n.direct_opacity.is_none();
        let crosses_boundary = (n.computed.opacity < 1.0) != (clamped < 1.0);
        // The glass in a box that was transparent has no picture yet. A commit gives it one.
        let shows_glass = n.computed.opacity <= glass::UNSEEN_OPACITY && clamped > glass::UNSEEN_OPACITY
            && self.glasses.any_in(node);
        n.direct_opacity = Some(clamped);
        n.computed.opacity = clamped;
        // A display:none box reconciles its own visual mark at commit. Descendants
        // can wait for reveal. SVG still needs its first style pass.
        if !svg && hidden_box::is_cleared(n) && n.computed.display != DISPLAY_NONE {
            n.unheard |= DIRTY_VISUAL;
            return;
        }

        // A stacking change may reparent lifted descendants. Never bypass
        // an earlier pending reconciliation with a second animation tick.
        if !n.is_root && n.view_attached && !n.view.is_null()
            && n.dirty & (DIRTY_STYLE | DIRTY_VISUAL | DIRTY_LAYOUT) == 0
            && n.computed.display != DISPLAY_NONE && n.computed.inherited.visibility == 0
            && !n.computed.clip_path_empty && !svg
            && !(crosses_boundary && (crate::paint_order::can_lift(n) || !n.children.is_empty()))
            && !shows_glass
            && self.host.supports_direct_opacity()
            && let Some(vis) = n.applied.visual.as_mut()
        {
            n.paint_span.flat = false;
            self.host.set_opacity_direct(H::view_from_raw(n.view), clamped);
            vis.opacity = clamped;
            let bg_argb = vis.bg_argb;
            self.page_painted(node, bg_argb, clamped, page_background::Change::DirectOpacity);
            return;
        }
        // The first override transfers ownership of root SVG opacity to the host.
        let extra = if first_override && svg { DIRTY_STYLE } else { 0 };
        mark_dirty(node, DIRTY_VISUAL | extra);
    }

    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_text(&mut self, node: *mut Node, text: &str) {
        if node.is_null() || (*node).removed || (*node).text.as_deref() == Some(text) {
            return;
        }
        let surely_fits = self.surely_fits(node, text);
        let old = (*node).text.take().filter(|_| !surely_fits);
        (*node).text = Some(text.into());
        (*node).pending_text_width = self.absolute_text_width(node);
        let keeps_layout = surely_fits || self.text_keeps_layout(node, old.as_deref());
        if self.invalidate_text(node, keeps_layout) && self.host.supports(|h| h.set_text.is_some())
            && let Some(meta) = (*node).applied.text_meta
        {
            let s = text_breaks::format_host_display_text(&*node, text, meta.text_transform);
            let sent = meta.in_snapped_frame((*node).applied.snapped_insets);
            // No layout breaks this text into lines.
            (*node).applied.unbroken = false;
            self.host.apply_text((*node).view, &s, text_measure::run_font(&*node), sent, false);
        }
    }

    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_custom_floats(&mut self, node: *mut Node, data: &[f32]) -> bool {
        match self.update_custom_floats(node, data) {
            FloatUpdate::Deferred => false,
            FloatUpdate::Unchanged => true,
            FloatUpdate::Publish => {
                self.publish_custom_floats(node);
                true
            }
        }
    }

    /// # Safety
    /// Call only on the live node that requested a float update.
    pub unsafe fn publish_custom_floats(&mut self, node: *mut Node) {
        if self.host.supports(|h| h.set_custom_floats.is_some())
            && let Some(c) = &(*node).custom
        {
            let text = if self.host.legacy().is_some() {
                None
            } else {
                c.styled_svg.as_deref().or(c.payload.as_deref())
            };
            let payload = host_values::custom(c.type_id, text, c.floats.as_deref(), (*node).computed.line_color);
            self.host.set_custom(H::view_from_raw((*node).view), &payload);
        }
    }
}

pub enum FloatUpdate {
    Deferred,
    Unchanged,
    Publish,
}

impl DocCore {
    /// `keeps_layout`: what [`Doc::text_keeps_layout`] says of the new text.
    unsafe fn invalidate_text(&mut self, node: *mut Node, keeps_layout: bool) -> bool {
        (*node).unbroken_from.set(f32::INFINITY);
        let marked_a11y_anc = self.rename_outer(node);
        // A hidden fixed text leaf has no host work until reveal. Keep its update
        // for that layout without waking a commit or writing to a detached view.
        if keeps_layout
            && (*node).kind == Tag::Text
            && (*node).paragraph.is_none()
            && (*node).children.is_empty()
            && self.layout.has_no_size((*node).layout_id)
            && fixed_text::is_not_shown(node)
        {
            (*node).unheard |= DIRTY_TEXT | DIRTY_A11Y;
            return false;
        }
        // An empty string may resolve to a generic box. Clear the live text
        // view using its applied kind before considering the next view kind.
        // Direct zero-commit fast path for fixed-box `<Text>` ticks: push straight to the live host view
        // when no style/layout/a11y ancestor work is pending. A text that the host got as a name
        // (a heading, a press, `break-all`) takes the commit, which sends the new name.
        if keeps_layout
            && (*node).paragraph.is_none()
            && !marked_a11y_anc
            && ((*node).a11y.label.is_some() || crate::a11y::shown_text_is_name(&*node))
            && !(*node).is_root
            && !(*node).view.is_null()
            && (*node).applied.view_kind == Some(VIEW_KIND_TEXT)
            && (*node).children.is_empty()
            && ((*node).dirty & (DIRTY_STYLE | DIRTY_LAYOUT)) == 0
            && (*node).applied.text_applied
            && let Some(mut meta) = (*node).applied.text_meta
        {
            meta.argb = (*node).computed.inherited.color;
            (*node).applied.text_meta = Some(meta);
            (*node).dirty &= !DIRTY_TEXT;
            return true;
        }
        if keeps_layout {
            mark_dirty(node, DIRTY_TEXT | DIRTY_A11Y);
        } else {
            // A later viewport or style change must measure the new text.
            self.layout.mark_dirty((*node).layout_id);
            if (*node).pending_text_width.is_some() {
                mark_dirty(node, DIRTY_TEXT | DIRTY_A11Y);
            } else {
                self.layout_state.invalidate();
                mark_dirty(node, DIRTY_TEXT | DIRTY_LAYOUT | DIRTY_A11Y);
            }
        }
        false
    }

    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn update_custom_floats(&mut self, node: *mut Node, data: &[f32]) -> FloatUpdate {
        if node.is_null() || (*node).removed {
            return FloatUpdate::Deferred;
        }
        let c = (*node).custom.get_or_insert_with(|| CustomViewData {
            type_id: CUSTOM_TYPE_CHART,
            ..Default::default()
        });
        if c.floats.as_deref() == Some(data) {
            return FloatUpdate::Unchanged;
        }
        c.floats = Some(data.into());
        if hidden_box::is_cleared(&*node) {
            (*node).unheard |= DIRTY_CUSTOM;
            return FloatUpdate::Deferred;
        }
        if !(*node).is_root
            && !(*node).view.is_null()
            && ((*node).dirty & (DIRTY_STYLE | DIRTY_LAYOUT)) == 0
        {
            let color = (*node).computed.line_color;
            (*node).applied.chart_color = Some(color);
            (*node).applied.custom_floats_applied = true;
            (*node).dirty &= !DIRTY_CUSTOM;
            return FloatUpdate::Publish;
        }
        mark_dirty(node, DIRTY_CUSTOM);
        FloatUpdate::Deferred
    }

    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_custom_payload(&mut self, node: *mut Node, payload: &str) {
        if node.is_null() || (*node).removed {
            return;
        }
        let default_tid = match (*node).kind {
            Tag::Svg => CUSTOM_TYPE_SVG,
            Tag::WebView | Tag::Custom => 0,
            _ => CUSTOM_TYPE_CONTROL,
        };
        let c = (*node).custom.get_or_insert_with(|| CustomViewData {
            type_id: default_tid,
            ..Default::default()
        });
        if c.payload.as_deref() == Some(payload) {
            return;
        }
        c.payload = Some(payload.into());
        if (*node).kind == Tag::Svg && c.intrinsic_size.is_none()
            && let Some(vb_idx) = payload.find("viewBox=\"")
        {
            let rest = &payload[vb_idx + 9..];
            if let Some(end) = rest.find('"') {
                let nums: Vec<f32> = rest[..end]
                    .split(|ch: char| ch.is_whitespace() || ch == ',')
                    .filter(|s| !s.is_empty())
                    .filter_map(|s| s.parse::<f32>().ok())
                    .collect();
                if nums.len() >= 4 && nums[2] > 0.0 && nums[3] > 0.0 {
                    c.intrinsic_size = Some((nums[2], nums[3]));
                    self.layout.mark_dirty((*node).layout_id);
                    self.layout_state.invalidate();
                    mark_dirty(node, DIRTY_LAYOUT);
                }
            }
        }
        if (*node).is_chrome() || (*node).is_custom(crate::custom_view::CUSTOM_TYPE_SELECT) {
            self.layout.mark_dirty((*node).layout_id);
            self.layout_state.invalidate();
            mark_dirty(node, DIRTY_CUSTOM | DIRTY_STYLE | DIRTY_LAYOUT);
        } else {
            mark_dirty(node, DIRTY_CUSTOM);
        }
    }

    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_intrinsic_size(&mut self, node: *mut Node, w: f32, h: f32) {
        if node.is_null() || (*node).removed {
            return;
        }
        if (*node).kind == Tag::Image {
            if (*node).image_natural_size == Some((w, h)) {
                return;
            }
            (*node).image_natural_size = Some((w, h));
        } else if let Some(ctrl) = &mut (*node).control {
            if ctrl.measured_size == Some((w, h)) {
                return;
            }
            ctrl.measured_size = Some((w, h));
        } else {
            let c = (*node).custom.get_or_insert_with(CustomViewData::default);
            if c.intrinsic_size == Some((w, h)) {
                return;
            }
            c.intrinsic_size = Some((w, h));
        }
        self.layout.mark_dirty((*node).layout_id);
        self.layout_state.invalidate();
        mark_dirty(node, DIRTY_LAYOUT);
    }

    /// # Safety
    /// A non-null node must be live and owned by this exclusively accessed document.
    pub unsafe fn set_image_source(&mut self, node: *mut Node, src: &str) {
        if node.is_null() || (*node).removed {
            return;
        }
        if (*node).image_src.as_deref() == Some(src) {
            return;
        }
        (*node).image_src = Some(src.into());
        mark_dirty(node, DIRTY_IMAGE);
    }
}
