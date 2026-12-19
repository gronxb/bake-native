use super::*;

impl<H: NativeHostConfig> Doc<H> {
    unsafe fn sticky_scrollport(&self, mut parent: *mut Node) -> ((f32, f32), [f32; 4]) {
        while !parent.is_null() && !(*parent).is_root {
            let n = &*parent;
            if matches!(n.effective_view_kind(), VIEW_KIND_SCROLL | VIEW_KIND_LIST) {
                let frame = n.applied.frame.unwrap_or_default();
                return ((frame.w, frame.h), self.layout.content_insets(n.layout_id));
            }
            parent = n.parent;
        }
        ((self.viewport_w, self.viewport_h), [0.0; 4])
    }

    pub(super) unsafe fn apply_tree(
        &mut self,
        node: *mut Node,
        layout_ran: bool,
        doc_origin: (f32, f32),
        snapped_origin: (f32, f32),
        scroll_origin: (f32, f32),
        parent_in_scroll: Frame,
        stats: &mut CommitStats,
    ) {
        self.apply_tree_inner(
            node,
            layout_ran,
            false,
            doc_origin,
            snapped_origin,
            scroll_origin,
            parent_in_scroll,
            stats,
        );
    }

    unsafe fn apply_tree_inner(
        &mut self,
        node: *mut Node,
        layout_ran: bool,
        recheck_lifts: bool,
        doc_origin: (f32, f32),
        snapped_origin: (f32, f32),
        scroll_origin: (f32, f32),
        parent_in_scroll: Frame,
        stats: &mut CommitStats,
    ) {
        let mut dirty = (*node).dirty;
        let lift_recheck = recheck_lifts
            && ((*node).applied.has_lift_candidate || crate::paint_order::can_lift(&*node));
        if !layout_ran && dirty == 0 && !lift_recheck {
            return;
        }

        // CSS Display §2.2: `display: none` generates no box for itself or its descendants.
        // Do not allocate host views for hidden subtrees (e.g. a closed Radix Select's hidden
        // item collection); detach cleanly if a previously visible node becomes `display: none`.
        // `NativeHeader` / `NativeTabBar` stay exempt because their hidden payload drives native
        // navigation/tab chrome visibility on iOS/Android.
        if !(*node).is_root
            && (*node).computed.display == DISPLAY_NONE
            && !matches!((*node).kind, Tag::NativeHeader | Tag::NativeTabBar)
        {
            (*node).applied.frame = Some(Frame {
                x: 0.0,
                y: 0.0,
                w: 0.0,
                h: 0.0,
            });
            stats.host_calls += self.detach_view(node);
            self.detach_lifted_descendants(node, stats);
            (*node).dirty = 0;
            return;
        }

        let vk = (*node).effective_view_kind();

        // Always update applied.frame even for Rust-direct hosts (like GPUI) that leave callbacks None.
        // For out-of-flow boxes (`absolute` / `fixed`), convert Taffy's containing-block-relative
        // coordinates into immediate-DOM-parent-relative coordinates for native subviews, then snap
        // edges in cumulative document space (matching Chromium's `ToPixelSnappedRect` at `self.dpr`).
        let is_list_slot = !(*node).parent.is_null()
            && (*(*node).parent).effective_view_kind() == VIEW_KIND_LIST;
        let (my_frame, my_doc_origin, my_snapped_origin, emit_frame) = if (*node).is_root {
            let rf = Frame {
                x: 0.0,
                y: 0.0,
                w: self.viewport_w,
                h: self.viewport_h,
            };
            (*node).applied.frame = Some(rf);
            (rf, (0.0, 0.0), (0.0, 0.0), rf)
        } else if layout_ran || (dirty & DIRTY_LAYOUT) != 0 {
            let is_top_layer = self.overlays.is_open(node);
            let mut rel = if let Some(ifc) = (*node).ifc_frame {
                ifc
            } else {
                let raw = self.layout.frame((*node).layout_id);
                let mut r = taffy_frame_relative_to_parent(node, raw, is_top_layer);
                if (*node).line_box {
                    r = self.line_box_frame(node, r);
                }
                r
            };
            if !(*node).parent.is_null()
                && (*(*node).parent).is_root
                && (*node).computed.position != POSITION_FIXED
                && !is_top_layer
                && self.root_rtl_shift > 0.0
            {
                rel.x += self.root_rtl_shift;
            }
            if is_list_slot {
                let sw = snap_edge(rel.w, self.dpr).max(0.0);
                let sh = snap_edge(rel.h, self.dpr).max(0.0);
                let ef = Frame { x: 0.0, y: 0.0, w: sw, h: sh };
                (rel, (0.0, 0.0), (0.0, 0.0), ef)
            } else {
                let ax = doc_origin.0 + rel.x;
                let ay = doc_origin.1 + rel.y;
                let sx = snap_edge(ax, self.dpr);
                let sy = snap_edge(ay, self.dpr);
                // SVG paths scale to the CSS viewport. Only snap its origin:
                // rounding its size also moves the paths inside the bitmap.
                let (w, h) = if vk == VIEW_KIND_SVG {
                    (rel.w, rel.h)
                } else {
                    ((snap_edge(ax + rel.w, self.dpr) - sx).max(0.0),
                     (snap_edge(ay + rel.h, self.dpr) - sy).max(0.0))
                };
                let ef = Frame { x: sx - snapped_origin.0, y: sy - snapped_origin.1, w, h };
                (rel, (ax, ay), (sx, sy), ef)
            }
        } else {
            let uf = (*node).applied.frame.unwrap_or_default();
            let sf = (*node).applied.snapped_frame.unwrap_or(uf);
            if is_list_slot {
                (uf, (0.0, 0.0), (0.0, 0.0), sf)
            } else {
                let ax = doc_origin.0 + uf.x;
                let ay = doc_origin.1 + uf.y;
                let sx = snapped_origin.0 + sf.x;
                let sy = snapped_origin.1 + sf.y;
                (uf, (ax, ay), (sx, sy), sf)
            }
        };

        // Recreate host view cleanly if effective view kind changed (e.g. `<input type="range">`
        // switching from INPUT -> CONTROL, or CSS `overflow: auto` switching VIEW -> SCROLL).
        let host_kind = host_values::kind(vk, (*node).control.as_ref());
        let mut recreated_view = false;
        if !(*node).is_root
            && !(*node).view.is_null()
            && ((*node).applied.view_kind.is_some_and(|prev_vk| prev_vk != vk)
                || (self.host.legacy().is_none() && (*node).host_kind != Some(host_kind)))
        {
            let old_view = (*node).view;
            for &c in &(*node).children {
                if (*c).applied.lifted.is_none() {
                    stats.host_calls += self.detach_view(c);
                }
            }
            self.detach_views_lifted_to(node, node, stats);
            stats.host_calls += self.detach_view(node);
            if self.host.supports(|h| h.release_view.is_some()) {
                self.host.release_view(H::view_from_raw(old_view));
                stats.host_calls += 1;
            }
            (*node).view = std::ptr::null_mut();
            (*node).applied = Applied::default();
            (*node).dirty |= DIRTY_INITIAL;
            dirty = (*node).dirty;
            recreated_view = true;
        }

        // Prewarm: create host view if missing (for non-root nodes).
        // RC-5: ONLY call `create_custom_view` for true custom views (`vk == VIEW_KIND_CUSTOM`),
        // never for built-in Select / NativeHeader / NativeTabBar / Input / Textarea / Video / Svg
        // that merely attach a `custom_payload`.
        if !(*node).is_root && (*node).view.is_null() {
            let custom_tid = (*node).custom_type_id();
            let use_custom = custom_tid != 0 && vk == VIEW_KIND_CUSTOM;
            if self.host.supports(|h| h.create_view.is_some() || (use_custom && h.create_custom_view.is_some())) {
                (*node).view = self.host.create_node_view(vk, custom_tid, host_kind);
                (*node).host_kind = Some(host_kind);
                stats.host_calls += 1;
            }
            (*node).applied.view_kind = Some(vk);
        }

        // Update frame record (exact float `applied.frame` + pixel-snapped `set_frame` callback)
        let exact_frame = if is_list_slot {
            Frame {
                x: 0.0,
                y: 0.0,
                w: my_frame.w,
                h: my_frame.h,
            }
        } else {
            my_frame
        };
        (*node).applied.snapped_origin = my_snapped_origin;
        if !(*node).is_root {
            self.sync_lifted_frame(node, my_snapped_origin, emit_frame, exact_frame, stats);
        }

        if !self.motion.animations.is_empty() && (layout_ran || dirty & DIRTY_STYLE != 0) {
            self.motion.apply_initial_paint(&mut *node);
            dirty |= (*node).dirty;
        }

        // Post-layout resolution of percentage CSS/inline `transform` / `translate` (or completed
        // `forwards`/`both` keyframe transforms) against the actual laid-out box.
        let mut transform_resolved_post_layout = false;
        if !(*node).is_root
            && (*node).direct_transform.is_none()
            && !self.motion.is_transform_animated(node)
        {
            if self.motion.has_completed_transform_fill(node) {
                if self.motion.resolve_completed_transform_fill(node, exact_frame.w, exact_frame.h) {
                    transform_resolved_post_layout = true;
                }
            } else if let Some(t) = resolve_inline_percent_transform(
                node,
                exact_frame.w,
                exact_frame.h,
                self.effective_root_font_size(),
            ) {
                (*node).computed.transform = t;
                transform_resolved_post_layout = true;
            } else if let Some(css) = (*node).css_computed.as_deref() {
                if crate::css_bridge::css_transform_has_percent(&css.transform)
                    && !crate::css_bridge::inline_has_transform(&(*node).style)
                {
                    let t = crate::css_bridge::transform_from_css_ops(
                        &css.transform,
                        exact_frame.w,
                        exact_frame.h,
                    );
                    (*node).computed.transform = t;
                    transform_resolved_post_layout = true;
                }
            }
        }

        // Compute scrollport-relative frame for sticky constraints & child traversal (RC-12)
        let my_in_scroll = if (*node).is_root {
            Frame {
                x: 0.0,
                y: 0.0,
                w: self.viewport_w,
                h: self.viewport_h,
            }
        } else {
            Frame {
                x: scroll_origin.0 + my_frame.x,
                y: scroll_origin.1 + my_frame.y,
                w: my_frame.w,
                h: my_frame.h,
            }
        };

        // A collapsed-border table: its parts' lines, and what of them each cell paints where it
        // is now (the table is applied before its parts).
        if (*node).kind == Tag::Table {
            for (part, lines) in crate::table::collapsed_sides(node) {
                if (*part).table_lines != lines {
                    (*part).table_lines = lines;
                    if part != node {
                        mark_dirty(part, DIRTY_VISUAL);
                    }
                }
            }
        }
        if let Some(lines) = (*node).table_lines {
            let (ax, ay) = my_doc_origin;
            let (sx, sy) = my_snapped_origin;
            let paint = crate::table::painted(
                lines,
                [ax, ay, ax + my_frame.w, ay + my_frame.h],
                [sx, sy, sx + emit_frame.w, sy + emit_frame.h],
                self.dpr,
            );
            if (*node).table_paint != Some(paint) {
                (*node).table_paint = Some(paint);
                dirty |= DIRTY_VISUAL;
            }
        } else if (*node).table_paint.is_some() {
            (*node).table_paint = None;
            dirty |= DIRTY_VISUAL;
        }

        self.update_balanced_text(node, vk, my_frame, &mut dirty);

        if !(*node).is_root && !(*node).view.is_null() {
            let view = (*node).view;
            // Compute sticky/fixed constraint upfront. Clear obsolete constraints BEFORE `set_visual`
            // so native hosts drop sticky Z floors before resetting `translationZ`/`zPosition` to 0.
            let sticky = if (*node).computed.position == POSITION_FIXED && has_fixed_cb_ancestor(node) {
                None
            } else {
                let sticky_limit = if (*node).computed.position == POSITION_FIXED {
                    Frame { x: 0.0, y: 0.0, w: self.viewport_w, h: self.viewport_h }
                } else {
                    parent_in_scroll
                };
                let (size, insets) = if (*node).computed.position == POSITION_STICKY {
                    self.sticky_scrollport((*node).parent)
                } else {
                    ((self.viewport_w, self.viewport_h), [0.0; 4])
                };
                StickyConstraint::from_computed(&(*node).computed, my_in_scroll, sticky_limit, size, insets)
            };
            if sticky.is_none() && (*node).applied.sticky.is_some() {
                if self.host.supports(|h| h.set_sticky.is_some()) {
                    self.host.set_sticky(H::view_from_raw(view), None);
                    stats.host_calls += 1;
                }
                (*node).applied.sticky = None;
            }

            // Visual
            if (dirty & (DIRTY_VISUAL | DIRTY_STYLE)) != 0 || (*node).applied.visual.is_none() {
                let mut vis = build_applied_visual(&*node);
                // HTML Top Layer / CSS Positioning 4: open top-layer overlays (popovers/dialogs)
                // paint above every non-top-layer sibling regardless of author z-index.
                if let Some(rank) = self.overlays.top_layer_rank(node) {
                    vis.z_index = 100_000 + (rank as i32) * 10;
                }
                if (*node).applied.visual != Some(vis) {
                    if self.host.supports(|h| h.set_visual.is_some()) {
                        self.host.set_visual(H::view_from_raw(view), &vis.into());
                        stats.host_calls += 1;
                    }
                    (*node).applied.visual = Some(vis);
                }
            }

            // CSS background-image: url(...)
            if (dirty & (DIRTY_VISUAL | DIRTY_STYLE | DIRTY_IMAGE | DIRTY_LAYOUT)) != 0 {
                let bg_img = (*node)
                    .css_computed
                    .as_deref()
                    .and_then(extract_background_image);
                if (*node).applied.background_image != bg_img {
                    if let Some(f) = self.host.callbacks().set_background_image {
                        match &bg_img {
                            Some((url, spec)) => {
                                let mut nul = url.clone();
                                nul.push('\0');
                                f(
                                    self.host.callbacks().ctx,
                                    view,
                                    nul.as_ptr(),
                                    url.len(),
                                    spec,
                                );
                            }
                            None => {
                                f(
                                    self.host.callbacks().ctx,
                                    view,
                                    b"\0".as_ptr(),
                                    0,
                                    std::ptr::null(),
                                );
                            }
                        }
                        stats.host_calls += 1;
                    }
                    (*node).applied.background_image = bg_img;
                }
            }

            // Transform
            if (dirty & (DIRTY_TRANSFORM | DIRTY_STYLE)) != 0 || transform_resolved_post_layout {
                let t = (*node).computed.transform;
                if (*node).applied.transform != Some(t)
                    && ((*node).applied.transform.is_some() || !t.is_identity())
                {
                    if self.host.supports(|h| h.set_transform.is_some()) {
                        let frame = (*node).applied.frame.unwrap_or_default();
                        let (ox, oy) = (*node).computed.transform_origin_pct(frame.w, frame.h);
                        self.host.set_transform(H::view_from_raw(view), &t.into(), ox, oy);
                        stats.host_calls += 1;
                    }
                    (*node).applied.transform = Some(t);
                }
            }

            self.apply_content(node, vk, dirty, my_in_scroll, stats);

            // Install active constraints after the visual and frame have been applied.
            if let Some(sc) = &sticky {
                if (*node).applied.sticky != sticky || !(*node).view_attached {
                    if self.host.supports(|h| h.set_sticky.is_some()) {
                        self.host.set_sticky(H::view_from_raw(view), Some(&(*sc).into()));
                        stats.host_calls += 1;
                    }
                    (*node).applied.sticky = sticky;
                }
            }

            // Handlers (OR touch-action bits so native pan/scroll hosts honor `touch-action`)
            let mut eff_handlers = (*node).handlers | (*node).computed.touch_action_handler_bits();
            if vk == VIEW_KIND_SCROLL && matches!((*node).computed.inherited.pointer_events, 1 | 2) {
                eff_handlers |= crate::style_keys::HANDLER_SCROLL_BOX_NONE;
            }
            if (dirty & (DIRTY_HANDLERS | DIRTY_STYLE | DIRTY_VISUAL)) != 0
                || (*node).applied.handlers != Some(eff_handlers)
            {
                if (*node).applied.handlers != Some(eff_handlers) || (dirty & DIRTY_HANDLERS) != 0 {
                    if self.host.supports(|h| h.set_handlers.is_some()) {
                        // Scroll hosts send their offsets through this binding even with no JS listener.
                        if (*node).applied.handlers.is_some() || eff_handlers != 0
                            || matches!(vk, VIEW_KIND_SCROLL | VIEW_KIND_LIST)
                        {
                            self.host.bind_handlers(node, eff_handlers);
                            stats.host_calls += 1;
                        }
                    }
                    (*node).applied.handlers = Some(eff_handlers);
                }
            }

            // Accessibility (RC-17)
            if (dirty
                & (DIRTY_A11Y
                    | DIRTY_TEXT
                    | DIRTY_CONTROL
                    | DIRTY_HANDLERS
                    | DIRTY_CHILDREN
                    | DIRTY_STYLE))
                != 0
                || (*node).applied.a11y.is_none()
            {
                let snap = compute_applied_a11y(node);
                let skip_trivial = (*node).applied.a11y.is_none() && snap.is_trivial();
                if skip_trivial {
                    (*node).applied.a11y = Some(snap);
                } else if (*node).applied.a11y.as_ref() != Some(&snap) {
                    if self.host.supports(|h| h.set_a11y.is_some()) {
                        self.host.set_a11y(H::view_from_raw(view), &bake_host::ResolvedA11y {
                            role: snap.role, heading_level: snap.heading_level, flags: snap.flags,
                            label_ptr: snap.label.as_ptr(), label_len: snap.label.len(),
                            value_ptr: snap.value.as_ptr(), value_len: snap.value.len(),
                            test_id_ptr: snap.test_id.as_ptr(), test_id_len: snap.test_id.len(),
                            ..Default::default()
                        });
                        stats.host_calls += 1;
                    }
                    (*node).applied.a11y = Some(snap);
                }
            }
        }

        // The root's handlers (HANDLER_POINTER while the document listens for pointerdown) go to the
        // host view the page is in, so a host that routes input by its views sends a press there.
        if (*node).is_root && !(*node).view.is_null() {
            let handlers = (*node).handlers;
            if (*node).applied.handlers != Some(handlers) {
                if self.host.supports(|h| h.set_handlers.is_some()) {
                    if (*node).applied.handlers.is_some() || handlers != 0 {
                        self.host.bind_handlers(node, handlers);
                        stats.host_calls += 1;
                    }
                }
                (*node).applied.handlers = Some(handlers);
            }
        }

        // Recurse into children first so every child has its frame/visuals ready BEFORE attach (prewarm).
        // Reset scrollport coordinates when entering a scroll container (`VIEW_KIND_SCROLL | VIEW_KIND_LIST`),
        // using the scrollable content extent as the sticky limit box so sticky headers/labels remain
        // stuck across the full scrollable range (not clipped to the viewport box).
        let (child_scroll_origin, child_parent_in_scroll) =
            if (*node).is_root || matches!(vk, VIEW_KIND_SCROLL | VIEW_KIND_LIST) {
                let (content_w, content_h) = self.layout.scrollable_size((*node).layout_id);
                (
                    (0.0, 0.0),
                    Frame {
                        x: 0.0,
                        y: 0.0,
                        w: content_w.max(my_frame.w),
                        h: content_h.max(my_frame.h),
                    },
                )
            } else {
                ((my_in_scroll.x, my_in_scroll.y), my_in_scroll)
            };

        let child_len = (*node).children.len();
        let child_recheck_lifts = recheck_lifts
            || recreated_view
            || ((dirty & (DIRTY_STYLE | DIRTY_VISUAL | DIRTY_TRANSFORM | DIRTY_HANDLERS)) != 0
                && (*node).applied.has_lift_candidate);
        let mut has_candidate = false;
        for idx in 0..child_len {
            let c = *(*node).children.as_ptr().add(idx);
            self.apply_tree_inner(
                c,
                layout_ran,
                child_recheck_lifts,
                my_doc_origin,
                my_snapped_origin,
                child_scroll_origin,
                child_parent_in_scroll,
                stats,
            );
            has_candidate |= (*c).applied.has_lift_candidate || crate::paint_order::can_lift(&*c);
        }
        (*node).applied.has_lift_candidate = has_candidate;
        self.attach_host_children(node, has_candidate, stats);

        (*node).dirty = 0;
    }
}
