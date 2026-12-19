use super::presentation::{extract_svg_root_attr, parse_presentational_dim};
use super::*;
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

impl Doc {
    pub unsafe fn commit(&mut self, w: f32, h: f32) -> CommitStats {
        self.viewport_w = w;
        self.viewport_h = h;

        // 1. Drain release queue
        self.drain_release_queue();

        let mut stats = CommitStats::default();
        if self.layout_state.viewport_changed(w, h) {
            self.layout_state.invalidate();
            (*self.root).dirty |= DIRTY_LAYOUT;
            if self.css.set_environment(w, h, self.dark_mode, self.dpr) {
                self.mark_all_dirty();
            }
        } else if !self.layout_dirty() && (*self.root).dirty == 0 {
            return stats;
        }

        self.css.ensure_resolver();
        if let Some(vp) = self.overlays.modal_viewport() {
            if self.overlays.has_modal() {
                self.css.ensure_modal_resolver(vp.size, vp.insets);
            }
        }

        // 1b. Selector invalidation: restyle what a changed element's selectors reach beyond it.
        self.invalidate_selectors();

        // 2. Recompute computed styles (fast direct path or bake-css cascade + inline override)
        //    and sync changed styles/children to Taffy 0.16.0.
        let root = self.root;
        let mut root_inherited = InheritedStyle {
            font_size: self.root_font_size,
            ..InheritedStyle::default()
        };
        if self.rtl {
            root_inherited.direction = 1;
        }
        self.restyle_and_sync_layout(
            root,
            root_inherited,
            None,
            line_clamp::ClampContext::default(),
            false,
            false,
            false,
            false,
            None,
            w,
            h,
            &mut stats,
        );
        // After the restyle, which can show or hide a label.
        if self.labels_dirty {
            self.labels_dirty = false;
            mark_labelable_dirty(self.root);
        }

        // 3. Run Taffy 0.16.0 layout ONLY if layout_dirty or viewport changed
        //    (fixed-box `<Text>` updates skip this completely -> layout_ms = 0.0).
        if self.layout_dirty() {
            #[cfg(not(target_arch = "wasm32"))]
            let t0 = Instant::now();
            let host = self.host;
            let dpr = if self.dpr > 0.0 && self.dpr.is_finite() { self.dpr } else { 1.0 };
            let root_lid = (*root).layout_id;
            let text_items = std::cell::RefCell::new(Vec::new());
            let mut measure_node = text_measure::measurer(
                host,
                self.styled_measure,
                self.styled_font_metrics,
                dpr,
                &text_items,
            );
            self.layout.set_env(crate::layout::LayoutEnv {
                host,
                styled_font_metrics: self.styled_font_metrics,
                dpr: self.dpr,
                external_header: self.external_header,
                external_tabbar: self.external_tabbar,
            });

            // Reset any previous IFC paragraph height overrides before a fresh layout pass.
            self.reset_ifc_height_overrides(root);

            // CSS anchor positioning: lay out, resolve `anchor()` insets against the laid-out
            // anchor boxes, and lay out again with them (an anchor's box never depends on what is
            // anchored to it, so this settles; bounded for anchors chained through each other).
            self.resolve_intrinsic_limits(w, h, &mut measure_node);
            let mut anchor_passes = 0;
            loop {
                if let Some((mw, mh)) = self.modal_viewport() {
                    let modal_nodes: Vec<*mut Node> = self
                        .overlays
                        .entries
                        .iter()
                        .filter(|e| e.is_modal && !e.node.is_null() && !(*e.node).removed)
                        .map(|e| e.node)
                        .collect();
                    if modal_nodes.is_empty() {
                        self.layout.compute(root_lid, w, h, &mut measure_node);
                    } else {
                        let mut modal_parents: Vec<*mut Node> = Vec::new();
                        for &m in &modal_nodes {
                            let p = (*m).parent;
                            if !p.is_null() && !(*p).removed && !modal_parents.contains(&p) {
                                modal_parents.push(p);
                            }
                            self.layout.detach_from_parent((*m).layout_id);
                        }
                        self.layout.compute(root_lid, w, h, &mut measure_node);
                        for &m in &modal_nodes {
                            self.layout
                                .compute_overlay((*m).layout_id, mw, mh, &mut measure_node);
                        }
                        for p in modal_parents {
                            let child_lids = ordered_child_lids(p);
                            self.layout.set_children((*p).layout_id, &child_lids);
                        }
                    }
                } else {
                    self.layout.compute(root_lid, w, h, &mut measure_node);
                }
                anchor_passes += 1;
                let containers_changed = self.resolve_container_queries(w, h);
                let anchors_changed = self.resolve_anchor_insets(w, h);
                if !containers_changed && !anchors_changed {
                    let ifc_heights_changed = self.layout_inline_paragraphs();
                    if !ifc_heights_changed || anchor_passes > 4 {
                        break;
                    }
                } else if anchor_passes > 4 {
                    let _ = self.layout_inline_paragraphs();
                    break;
                }
            }
            // Place the text of each flex container Taffy measured (a cached one keeps its box: its
            // size and text are unchanged).
            let mut items = std::mem::take(&mut *text_items.borrow_mut());
            items.sort_unstable();
            items.dedup();
            for n in items {
                (*n).text_item_insets = self.text_item_insets(n, &mut measure_node);
            }
            self.layout_list_markers(root, &mut measure_node);
            #[cfg(not(target_arch = "wasm32"))]
            {
                stats.layout_ms = t0.elapsed().as_secs_f64() * 1000.0;
            }
            self.layout_state.finish(w, h);

            // An RTL root whose content overflows to the left (negative x in Taffy) shifts its
            // document coordinates right by `left_overflow` and advances `root.scroll_x` by the
            // same delta so the viewport stays pinned to the right end (matching Chromium).
            let new_rtl_shift = if (*root).computed.inherited.direction == 1 {
                self.layout.rtl_left_overflow((*root).layout_id)
            } else {
                0.0
            };
            let shift_delta = new_rtl_shift - self.root_rtl_shift;
            let mut sync_root_rtl_scroll = false;
            if shift_delta.abs() > 1e-4 {
                self.root_rtl_shift = new_rtl_shift;
                (*root).scroll_x = ((*root).scroll_x + shift_delta).max(0.0);
                sync_root_rtl_scroll = true;
            }

            // 4. Walk tree to apply frames, visuals, transforms, text, custom views, controls,
            //    sticky constraints, a11y, background images, handlers, and bottom-up attachments.
            self.apply_tree(
                root,
                true,
                (0.0, 0.0),
                (0.0, 0.0),
                (0.0, 0.0),
                Frame { x: 0.0, y: 0.0, w, h },
                &mut stats,
            );
            // Sync root RTL scroll offset *after* `apply_tree` so native scroll hosts (Android
            // `BakeScroll`, iOS `UIScrollView`) already have the updated `content_size` and do not
            // clamp `scroll_x` down to 0.
            if sync_root_rtl_scroll && !(*root).view.is_null() {
                if let Some(f) = self.host.set_scroll_to {
                    f(self.host.ctx, (*root).view, (*root).scroll_x, (*root).scroll_y, 0);
                }
            }
        } else if (*root).dirty != 0 {
            self.apply_tree(
                root,
                false,
                (0.0, 0.0),
                (0.0, 0.0),
                (0.0, 0.0),
                Frame { x: 0.0, y: 0.0, w, h },
                &mut stats,
            );
        }

        stats
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) unsafe fn restyle_and_sync_layout(
        &mut self,
        node: *mut Node,
        parent_inherited: InheritedStyle,
        parent_css: Option<&Arc<CssComputed>>,
        parent_clamp: line_clamp::ClampContext,
        force_inherit: bool,
        in_modal: bool,
        parent_old_display_none: bool,
        parent_new_display_none: bool,
        scope: Option<u16>,
        w: f32,
        h: f32,
        stats: &mut CommitStats,
    ) {
        let dirty = (*node).dirty;
        if dirty == 0 && !force_inherit {
            return;
        }
        stats.nodes_visited += 1;

        let old_self_display_none = !(*node).is_root && (*node).computed.display == DISPLAY_NONE;
        let old_in_display_none = parent_old_display_none || old_self_display_none;
        let mut new_in_display_none = parent_new_display_none || old_self_display_none;

        let in_modal = in_modal || self.overlays.is_modal(node);
        let modal = if in_modal { self.overlays.modal_viewport() } else { None };
        let (eff_w, eff_h) = modal.map_or((w, h), |vp| vp.size);
        let eff_safe_insets = modal.map_or(self.safe_insets, |vp| vp.insets);
        let use_modal_css = modal.is_some();
        // A style scope's root inherits nothing from outside it (`css_bridge::scope`).
        let scope_root = self.css.scope_root(node);
        let scope = scope_root.or(scope);
        let (parent_inherited, parent_css, parent_clamp) = if scope_root.is_some() {
            (
                InheritedStyle { font_size: self.root_font_size, ..InheritedStyle::default() },
                None,
                line_clamp::ClampContext::default(),
            )
        } else {
            (parent_inherited, parent_css, parent_clamp)
        };
        let cx = StyleContext { modal: use_modal_css, scope };
        let eff_root_font_size = self.css.html_font_size_for(cx).unwrap_or(self.root_font_size);

        let mut propagate_inherit = force_inherit || (dirty & DIRTY_RESTYLE_SUBTREE) != 0;
        let has_css = !self.css.is_empty();
        let node_has_style_attr = (*node)
            .get_attr("style")
            .is_some_and(|s| !s.trim().is_empty());
        let node_has_dir_attr = (*node)
            .get_attr("dir")
            .is_some_and(|s| !s.trim().is_empty());
        let use_css = !(*node).is_root
            && (has_css || parent_css.is_some() || node_has_style_attr || node_has_dir_attr);

        if force_inherit || (dirty & (DIRTY_STYLE | DIRTY_INHERIT)) != 0 {
            let old_computed = (*node).computed;
            let old_inherited = old_computed.inherited;
            let prev_css = (*node).css_computed.clone();
            let mut new_computed = if !use_css {
                (*node).css_computed = None;
                // Zero-CSS numeric fast path (RN & inline styles)
                let mut resolved = StyleComputed::resolve_with_dpr(
                    (*node).kind,
                    &(*node).style,
                    parent_inherited,
                    eff_w,
                    eff_h,
                    eff_root_font_size,
                    self.dpr,
                );
                // When CSS stylesheets are active, the document root behaves as a standard block
                // viewport container so page children (e.g. `<main class="app">`) are never
                // flex-shrunk to fit the viewport height.
                if (*node).is_root && has_css {
                    resolved.display = DISPLAY_BLOCK;
                    if (*node).style.get(StyleKey::BackgroundColor).is_none() {
                        let bg = self.css.root_background_argb();
                        if (bg >> 24) != 0 {
                            resolved.background_color = bg;
                        }
                    }
                    if (*node).style.get(StyleKey::Overflow).is_none()
                        && (*node).style.get(StyleKey::OverflowY).is_none()
                    {
                        if let Some(ov_y) = self.css.root_overflow_y() {
                            resolved.overflow_y = ov_y;
                        }
                    }
                    if self.css.root_direction() == 1 {
                        resolved.inherited.direction = 1;
                    }
                    if (*node).style.get(StyleKey::FontSize).is_none() {
                        if let Some(body_fs) = self.css.body_font_size() {
                            resolved.inherited.font_size = body_fs;
                        }
                    }
                    // `body`'s margin: Chromium lays the page out inside it (8px unless reset).
                    if let Some([t, r, bm, l]) = self.css.body_margin() {
                        let own = |k| (*node).style.get(k).is_some();
                        if !own(StyleKey::PaddingTop) {
                            resolved.padding_top = t;
                        }
                        if !own(StyleKey::PaddingRight) {
                            resolved.padding_right = r;
                        }
                        if !own(StyleKey::PaddingBottom) {
                            resolved.padding_bottom = bm;
                        }
                        if !own(StyleKey::PaddingLeft) {
                            resolved.padding_left = l;
                        }
                    }
                }
                resolved
            } else {
                // Full `bake-css` cascade (+ inline `style="..."` attr) + inline numeric override
                // CSS selectors never match `#text` runs (`is_text_run`: `AnonymousText` or
                // `data-bake-text`); they always inherit directly from `parent_inherited` without
                // matching element rules like `bake-text`.
                let css_arc = if is_text_run(&*node) {
                    (*node).css_computed = None;
                    None
                } else {
                    match (*node).generated {
                        Some(
                            crate::node::GeneratedKind::Before
                            | crate::node::GeneratedKind::After
                            | crate::node::GeneratedKind::Marker,
                        ) => {
                            let resolved = (*node)
                                .pending_pseudo_css
                                .take()
                                .or_else(|| (*node).css_computed.clone());
                            (*node).css_computed = resolved.clone();
                            resolved
                        }
                        Some(crate::node::GeneratedKind::AnonymousText) => None,
                        None => {
                            let resolved = self.css.resolve_node_with_direction(
                                node,
                                parent_css,
                                parent_inherited.direction == 1,
                                cx,
                            );
                            (*node).css_computed = resolved.clone();
                            resolved
                        }
                    }
                };
                if let Some(css_ref) = css_arc.as_deref() {
                    merge_css_and_inline(
                        (*node).kind,
                        css_ref,
                        &(*node).style,
                        parent_inherited,
                        eff_w,
                        eff_h,
                        eff_root_font_size,
                        self.dpr,
                    )
                } else {
                    StyleComputed::resolve_with_dpr(
                        (*node).kind,
                        &(*node).style,
                        parent_inherited,
                        eff_w,
                        eff_h,
                        eff_root_font_size,
                        self.dpr,
                    )
                }
            };

            // Propagate non-inherited clipping, line-clamp, and text-decoration onto inline descendants.
            line_clamp::apply_node_parent_clamp(&*node, &mut new_computed, parent_clamp);
            if is_text_run(&*node) {
                // Anonymous `#text` runs reuse `Tag::Text` for host text views, but per CSS 2.2
                // they are non-positioned inline text nodes — never RN `position: relative` boxes.
                new_computed.position = POSITION_STATIC;
                if !(*node).parent.is_null() {
                    paint::propagate_text_run_non_inherited(&(*(*node).parent).computed, &mut new_computed);
                }
            } else if !use_css && !(*node).parent.is_null() {
                paint::propagate_non_atomic_text_decoration(&(*(*node).parent).computed, &mut new_computed);
            }

            // HTML/SVG presentational `width` / `height` attributes act as zero-specificity
            // fallback hints so CSS rules (e.g. `.size-4`, `[&_svg:not([class*='size-'])]:size-4`)
            // and inline styles always take precedence over `<svg width="24" height="24">`.
            if matches!((*node).kind, Tag::Svg | Tag::Canvas | Tag::Img | Tag::Image) {
                // An explicit CSS auto also wins over the corresponding HTML hint.
                let specified = |key, name: &str| {
                    (*node).style.get(key).is_some()
                        || (*node).css_computed.as_ref().is_some_and(|css| css.declared.contains_key(name))
                };
                if new_computed.width == Dim::Auto && !specified(StyleKey::Width, "width") {
                    let raw = (*node).get_attr("width").or_else(|| {
                        if (*node).kind == Tag::Canvas { return Some("300"); }
                        if (*node).kind == Tag::Svg {
                            (*node)
                                .custom
                                .as_ref()
                                .and_then(|c| c.payload.as_deref())
                                .and_then(|xml| extract_svg_root_attr(xml, "width"))
                        } else {
                            None
                        }
                    });
                    if let Some(dim) = raw.and_then(parse_presentational_dim) {
                        new_computed.width = dim;
                    }
                }
                if new_computed.height == Dim::Auto && !specified(StyleKey::Height, "height") {
                    let raw = (*node).get_attr("height").or_else(|| {
                        if (*node).kind == Tag::Canvas { return Some("150"); }
                        if (*node).kind == Tag::Svg {
                            (*node)
                                .custom
                                .as_ref()
                                .and_then(|c| c.payload.as_deref())
                                .and_then(|xml| extract_svg_root_attr(xml, "height"))
                        } else {
                            None
                        }
                    });
                    if let Some(dim) = raw.and_then(parse_presentational_dim) {
                        new_computed.height = dim;
                    }
                }
            }

            // RC-14: Apply safe-area insets to `Tag::SafeAreaView` (not `doc.root`)
            if (*node).kind == Tag::SafeAreaView {
                self.layout_state.observe_safe_area_view();
                let edges = (*node).get_attr("edges");
                let edge_on = |name: &str| match edges {
                    None | Some("") => true,
                    Some(e) => e.split(',').any(|p| p.trim().eq_ignore_ascii_case(name)),
                };
                let [st, sr, sb, sl] = eff_safe_insets;
                if edge_on("top") && (*node).style.get(StyleKey::PaddingTop).is_none() && new_computed.padding_top == Dim::Point(0.0) {
                    new_computed.padding_top = Dim::Point(st);
                }
                if edge_on("right") && (*node).style.get(StyleKey::PaddingRight).is_none() && new_computed.padding_right == Dim::Point(0.0) {
                    new_computed.padding_right = Dim::Point(sr);
                }
                if edge_on("bottom") && (*node).style.get(StyleKey::PaddingBottom).is_none() && new_computed.padding_bottom == Dim::Point(0.0) {
                    new_computed.padding_bottom = Dim::Point(sb);
                }
                if edge_on("left") && (*node).style.get(StyleKey::PaddingLeft).is_none() && new_computed.padding_left == Dim::Point(0.0) {
                    new_computed.padding_left = Dim::Point(sl);
                }
            }

            // RC-7: Never let UA/controls.css `display: none` hide NativeHeader / NativeTabBar
            // unless their payload JSON explicitly sets `"hidden":true`.
            if matches!((*node).kind, Tag::NativeHeader | Tag::NativeTabBar)
                && new_computed.display == DISPLAY_NONE
            {
                let payload = (*node)
                    .custom
                    .as_ref()
                    .and_then(|c| c.payload.as_deref())
                    .unwrap_or("");
                if !payload.contains("\"hidden\":true") {
                    new_computed.display = DISPLAY_BLOCK;
                }
            }

            if let Some(dt) = (*node).direct_transform {
                new_computed.transform = dt;
            } else if let Some(prev_frame) = (*node).applied.frame {
                if let Some(t) =
                    resolve_inline_percent_transform(node, prev_frame.w, prev_frame.h, eff_root_font_size)
                {
                    new_computed.transform = t;
                } else if let Some(css_ref) = (*node).css_computed.as_deref() {
                    if crate::css_bridge::css_transform_has_percent(&css_ref.transform)
                        && !crate::css_bridge::inline_has_transform(&(*node).style)
                    {
                        new_computed.transform = crate::css_bridge::transform_from_css_ops(
                            &css_ref.transform,
                            prev_frame.w,
                            prev_frame.h,
                        );
                    }
                }
            }
            if let Some(do_) = (*node).direct_opacity {
                new_computed.opacity = do_;
            }

            new_in_display_none =
                parent_new_display_none || (!(*node).is_root && new_computed.display == DISPLAY_NONE);
            if new_in_display_none {
                if !old_in_display_none {
                    self.motion.cancel_subtree_transitions(node);
                } else {
                    self.motion.cancel_node_transitions(node);
                }
            }

            let color_before_motion = new_computed.inherited.color;
            // Wire CSS transitions & `@keyframes` animations into MotionEngine
            self.sync_node_motion(
                node,
                prev_css.as_deref(),
                &old_computed,
                &mut new_computed,
                old_in_display_none,
                new_in_display_none,
            );
            if let Some(c) = self.motion.initial_color(node) {
                new_computed.inherited.color = c;
            }
            if new_computed.inherited.color != color_before_motion {
                crate::css_bridge::re_resolve_node_current_color(
                    &mut new_computed,
                    &(*node).style,
                    (*node).css_computed.as_deref(),
                );
            }

            new_computed.border_width_top = snap_border_width(new_computed.border_width_top, self.dpr);
            new_computed.border_width_right = snap_border_width(new_computed.border_width_right, self.dpr);
            new_computed.border_width_bottom = snap_border_width(new_computed.border_width_bottom, self.dpr);
            new_computed.border_width_left = snap_border_width(new_computed.border_width_left, self.dpr);
            let inherited_changed = new_computed.inherited != old_inherited;
            let text_decoration_changed = new_computed.text_decoration != old_computed.text_decoration;
            let css_diff = crate::css_bridge::diff_css_computed(
                prev_css.as_deref(),
                (*node).css_computed.as_deref(),
            );
            let old_child_clamp = line_clamp::node_child_clamp_context(&*node, &old_computed, parent_clamp);
            let new_child_clamp = line_clamp::node_child_clamp_context(&*node, &new_computed, parent_clamp);
            let clamp_changed = new_computed.number_of_lines != old_computed.number_of_lines
                || new_computed.text_overflow != old_computed.text_overflow;
            let text_align_changed = new_computed.inherited.text_align != old_inherited.text_align
                || new_computed.inherited.white_space != old_inherited.white_space
                || prev_css.as_deref().map(|c| c.text_align)
                    != (*node).css_computed.as_deref().map(|c| c.text_align);
            let parent_align_changed =
                text_align_changed || new_computed.inherited.direction != old_inherited.direction;
            if new_computed != (*node).computed || css_diff.grid || text_align_changed {
                let layout_changed =
                    new_computed.layout_differs(&(*node).computed) || css_diff.grid || text_align_changed;
                // A label that shows or hides names its control or stops naming it (Chromium
                // reads no name from a hidden label).
                if new_computed.is_hidden() != (*node).computed.is_hidden() {
                    // Inherited visibility can change without a style mutation on this node.
                    (*node).dirty |= DIRTY_A11Y;
                    if touches_label((*node).parent, node, true) {
                        self.labels_dirty = true;
                    }
                }
                (*node).computed = new_computed;
                (*node).dirty |= DIRTY_VISUAL | DIRTY_TRANSFORM;
                if layout_changed {
                    (*node).dirty |= DIRTY_LAYOUT;
                    self.layout_state.invalidate();
                }
                if parent_align_changed {
                    mark_layout_children_dirty(node);
                }
            } else if css_diff.visual {
                (*node).dirty |= DIRTY_VISUAL;
            }
            if (*node).kind.is_text_host()
                && (inherited_changed || css_diff.font_family || text_decoration_changed || clamp_changed)
            {
                (*node).dirty |= DIRTY_TEXT;
                let text_metrics_changed =
                    paint::text_metrics_differ(&old_computed, &new_computed, css_diff.font_family);
                let fixed_box = matches!(new_computed.width, Dim::Point(_) | Dim::Percent(_))
                    && matches!(new_computed.height, Dim::Point(_));
                if text_metrics_changed && !fixed_box {
                    self.layout.mark_dirty((*node).layout_id);
                    self.layout_state.invalidate();
                }
            }
            if inherited_changed
                || text_align_changed
                || css_diff.propagates_to_children()
                || text_decoration_changed
                || new_child_clamp != old_child_clamp
            {
                propagate_inherit = true;
            }
        }

        let mut dirty_children = ((*node).dirty & DIRTY_CHILDREN) != 0;

        let my_inherited = (*node).computed.inherited;
        let my_clamp = line_clamp::node_child_clamp_context(&*node, &(*node).computed, parent_clamp);
        let my_css = match (*node).css_computed.as_deref() {
            Some(css) => {
                let with_inline = if !(*node).style.is_empty() {
                    crate::css_bridge::inherit_inline_style(css, &(*node).style, &my_inherited, parent_css.map(Arc::as_ref))
                } else {
                    None
                };
                let effective = with_inline.as_ref().unwrap_or(css);
                if let Some(with_motion) =
                    crate::css_bridge::inherit_motion_color(effective, my_inherited.color)
                {
                    Some(Arc::new(with_motion))
                } else if let Some(with_inline) = with_inline {
                    Some(Arc::new(with_inline))
                } else {
                    (*node).css_computed.clone()
                }
            }
            None => None,
        };
        if let Some(ref base_css) = my_css {
            if self.sync_pseudos(node, base_css, cx) {
                dirty_children = true;
            }
        }
        if matches!((*node).kind, Tag::Input | Tag::Textarea) {
            let next_ph = my_css.as_deref().and_then(|base_css| {
                let ph = self.css.resolve_pseudo_style(
                    node,
                    bake_css::PseudoElement::Placeholder,
                    base_css,
                    cx,
                )?;
                let has_color = ph.declared.contains_key("color");
                let has_opacity = ph.declared.contains_key("opacity");
                if !has_color && !has_opacity {
                    return None;
                }
                let c = if has_color {
                    ph.color
                } else {
                    // Chromium UA default placeholder gray (#757575) when only opacity is declared.
                    bake_css::Rgba::from_u8(117.0, 117.0, 117.0, 1.0)
                };
                let eff = bake_css::Rgba::new(c.r, c.g, c.b, (c.a * ph.opacity).clamp(0.0, 1.0));
                Some(crate::text_extras::rgba_to_argb_u32(eff))
            });
            if let Some(ctrl) = (*node).control.as_mut() {
                if ctrl.placeholder_color_argb != next_ph {
                    ctrl.placeholder_color_argb = next_ph;
                    (*node).dirty |= DIRTY_CONTROL | DIRTY_VISUAL;
                }
            }
        }
        let child_resync_ordinals = dirty_children
            && ((*node).kind == Tag::Ol
                || (*node)
                    .children
                    .iter()
                    .any(|&c| !c.is_null() && !(*c).is_generated() && super::list_marker::is_list_item_node(&*c)));
        if (*node).kind == Tag::Svg
            && (force_inherit || dirty & (DIRTY_CUSTOM | DIRTY_STYLE | DIRTY_INHERIT | DIRTY_TEXT) != 0)
        {
            self.css.sync_inline_svg(&mut *node, my_css.as_ref(), parent_css, cx, self.motion.is_opacity_animated(node));
        }
        let child_len = (*node).children.len();
        for idx in 0..child_len {
            let c = *(*node).children.as_ptr().add(idx);
            if propagate_inherit || child_resync_ordinals || (*c).dirty != 0 {
                self.restyle_and_sync_layout(
                    c,
                    my_inherited,
                    my_css.as_ref(),
                    my_clamp,
                    propagate_inherit || child_resync_ordinals,
                    in_modal,
                    old_in_display_none,
                    new_in_display_none,
                    scope,
                    w,
                    h,
                    stats,
                );
                if (*c).dirty != 0 {
                    (*node).dirty |= DIRTY_SUBTREE;
                }
            }
        }
        self.sync_list_marker_ordinals(node);

        // After the children: whether this box lays out its children as one line of text runs
        // (InlineRole::Paragraph) depends on their computed display, and flex/grid `order`
        // depends on each child's computed `order`.
        let children_relaid = (*node).children.iter().any(|&c| ((*c).dirty & DIRTY_LAYOUT) != 0);
        let is_ordered_container = matches!(
            (*node).computed.display,
            DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID
        );
        if dirty_children
            || (is_ordered_container
                && (((*node).dirty & DIRTY_LAYOUT) != 0 || children_relaid)
                && (*node).children.iter().any(|&c| (*c).computed.order != 0))
        {
            let child_lids = ordered_child_lids(node);
            self.layout.set_children((*node).layout_id, &child_lids);
        }
        if ((*node).dirty & DIRTY_LAYOUT) != 0 || children_relaid {
            let mut computed_for_layout = (*node).computed;
            if computed_for_layout.aspect_ratio.is_none() {
                let nat = if matches!((*node).kind, Tag::Img | Tag::Image) {
                    (*node).image_natural_size
                } else if (*node).kind == Tag::Svg {
                    (*node).custom.as_ref().and_then(|c| c.intrinsic_size)
                } else {
                    None
                };
                if let Some((iw, ih)) = nat {
                    if iw > 0.0 && ih > 0.0 {
                        computed_for_layout.aspect_ratio = Some(iw / ih);
                    }
                }
            }
            // An inline box of text in a line: its vertical padding and border take no room in the
            // line (apply_tree draws them around its content area).
            (*node).line_box =
                crate::layout::line_inline_box(node, self.host, self.styled_font_metrics);
            if (*node).line_box {
                computed_for_layout.padding_top = Dim::Point(0.0);
                computed_for_layout.padding_bottom = Dim::Point(0.0);
                computed_for_layout.margin_top = Dim::Point(0.0);
                computed_for_layout.margin_bottom = Dim::Point(0.0);
                computed_for_layout.border_width_top = 0.0;
                computed_for_layout.border_width_bottom = 0.0;
            }
            // A line includes its block's strut (CSS 2.2 §10.8.1): a zero-width box in the block's
            // own font and line-height that its inline boxes align with by baseline.
            self.apply_strut_room(node, &mut computed_for_layout);
            // A List scrolls its rows inside itself: for layout it is a scroll container along its
            // axis (automatic minimum size 0, its rows don't size it), as the web's List is.
            if (*node).effective_view_kind() == VIEW_KIND_LIST {
                if computed_for_layout.list_horizontal {
                    if computed_for_layout.overflow_x == 0 {
                        computed_for_layout.overflow_x = 2;
                    }
                } else if computed_for_layout.overflow_y == 0 {
                    computed_for_layout.overflow_y = 2;
                }
            }
            // Recycled slots of a `<List>` are positioned independently by the host recycler;
            // Taffy must lay out each slot at its natural (or declared) main-axis size without
            // flex-shrinking sibling slots to fit inside the list's finite viewport height.
            if !(*node).parent.is_null()
                && (*(*node).parent).effective_view_kind() == VIEW_KIND_LIST
            {
                computed_for_layout.flex_shrink = Some(0.0);
            }
            let is_top_layer = self.overlays.is_open(node);
            self.layout.set_style(
                (*node).layout_id,
                &computed_for_layout,
                (*node).css_computed.as_deref(),
                (*node).is_root,
                is_top_layer,
                crate::layout::inline_role(node),
                eff_w,
                eff_h,
            );
        }
    }
}

unsafe fn mark_layout_children_dirty(node: *mut Node) {
    for &c in &(*node).children {
        if !c.is_null() {
            (*c).dirty |= DIRTY_LAYOUT;
            if (*c).computed.display == DISPLAY_CONTENTS {
                mark_layout_children_dirty(c);
            }
        }
    }
}
