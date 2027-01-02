use super::*;

impl DocCore {
    /// The size and insets of the scrollport of a sticky box in `parent`, and the place in it of the
    /// nearest scroll container. That is zero, unless a box around the sticky one was lifted out of
    /// that container.
    unsafe fn sticky_scrollport(&self, mut parent: *mut Node) -> ((f32, f32), [f32; 4], (f32, f32)) {
        let mut host: *mut Node = std::ptr::null_mut();
        let (mut passed, mut x, mut y) = (false, 0., 0.);
        while !parent.is_null() && !(*parent).is_root {
            let n = &*parent;
            let frame = n.applied.frame.unwrap_or_default();
            if parent == host {
                host = std::ptr::null_mut();
            }
            if matches!(n.effective_view_kind(), VIEW_KIND_SCROLL | VIEW_KIND_LIST) {
                if host.is_null() {
                    return ((frame.w, frame.h), self.layout.content_insets(n.layout_id), (x, y));
                }
                passed = true;
            }
            if passed {
                x += frame.x;
                y += frame.y;
            }
            if host.is_null() {
                host = n.applied.lifted.map_or(host, |(p, _)| p);
            }
            parent = n.parent;
        }
        ((self.viewport_w, self.viewport_h), [0.0; 4], (x, y))
    }
}

impl DocCore {
    /// The device pixel at which a host draws `node` in the page, in CSS pixels.
    pub(super) unsafe fn snapped_origin(&self, node: *const Node) -> (f32, f32) {
        let (x, y) = (*node).applied.place.css(self.layout.grid());
        (snap::snap_sum(x, self.dpr), snap::snap_sum(y, self.dpr))
    }
}

impl<H: NativeHostConfig> Doc<H> {
    // CSS Display 3 §2.5. Clear retained geometry without creating views or
    // consuming pending style/content updates needed when the subtree returns.
    unsafe fn clear_hidden_frames(&mut self, node: *mut Node, stats: &mut CommitStats) {
        let lifted = (*node).applied.lifted.is_some();
        // A host puts native chrome outside the page, so it does not leave with the view over it either.
        if lifted || (*node).is_chrome() {
            stats.host_calls += self.detach_view(node);
        }
        self.end_overscroll(node);
        // Nothing in here is applied, so nothing else takes this mark away. The next change would stop at it and never
        // reach the boxes around this one (`mark_dirty`).
        (*node).dirty &= !DIRTY_SUBTREE;
        (*node).applied.place = PagePlace::ORIGIN;
        // The frame says "empty" from here on. The drawing does not: no ring equals this one, so a box that comes
        // back empty is drawn again.
        (*node).paint_ring.0 = f32::NAN;
        self.sync_frame(node, Frame::default(), Frame::default(), lifted, stats);
        self.clear_skipped_children(node, true, stats);
    }

    // Inline descendants are placed by their paragraph, outside the host walk.
    // Its line boxes omit display:none spans, including nested ones.
    unsafe fn clear_skipped_children(&mut self, node: *mut Node, hidden: bool, stats: &mut CommitStats) {
        for &child in &(*node).children {
            if hidden || (*child).computed.display == DISPLAY_NONE {
                self.clear_hidden_frames(child, stats);
            } else if (*child).paragraph.is_some() {
                self.clear_skipped_children(child, false, stats);
            }
        }
    }

    pub(super) unsafe fn apply_tree(
        &mut self,
        node: *mut Node,
        layout_ran: bool,
        snapped_origin: (f32, f32),
        scroll_origin: (f32, f32),
        parent_in_scroll: Frame,
        stats: &mut CommitStats,
    ) {
        self.apply_tree_inner(
            node,
            layout_ran,
            false,
            false,
            snapped_origin,
            scroll_origin,
            parent_in_scroll,
            (0., 0.),
            stats,
        );
    }

    /// Gives the page its end again when this commit changed a transform without a layout. One that starts at its right end
    /// can start elsewhere now, and then all in it gets a new place.
    pub(super) unsafe fn limit_moved_page(&mut self, stats: &mut CommitStats) {
        if !std::mem::take(&mut self.transform_changed) {
            return;
        }
        let root = self.root;
        if self.page_start_moved() {
            self.apply_page_again(stats);
        }
        self.limit_scroll(root, false, false);
        self.settle_page_holds(stats);
    }

    /// Gives all in the page its place again, without a layout.
    pub(super) unsafe fn apply_page_again(&mut self, stats: &mut CommitStats) {
        let page = Frame { x: 0., y: 0., w: self.viewport_w, h: self.viewport_h };
        self.apply_tree_inner(self.root, false, true, false, (0., 0.), (0., 0.), page, (0., 0.), stats);
    }

    /// Gives the host the transform of `node`. Whether it got one. Kept out of the walk over all boxes, which most leave at once.
    #[inline(never)]
    unsafe fn apply_new_transform(&mut self, node: *mut Node, layout_ran: bool) -> bool {
        let old = (*node).applied.transform.unwrap_or_default();
        let is_new = self.apply_view_transform(node, false);
        if is_new {
            note_in_ancestors(node);
        }
        // One that stays where an animation had it is not new, and the page has not asked for its end yet.
        if !layout_ran && (is_new || self.is_drawn_elsewhere(node)) {
            self.note_transform(node, old);
        }
        is_new
    }

    unsafe fn apply_tree_inner(
        &mut self,
        node: *mut Node,
        layout_ran: bool,
        // No layout ran, and the content around this box starts at another place now.
        moved: bool,
        recheck_lifts: bool,
        snapped_origin: (f32, f32),
        scroll_origin: (f32, f32),
        parent_in_scroll: Frame,
        parent_shift: (f64, f64),
        stats: &mut CommitStats,
    ) {
        let mut dirty = (*node).dirty;
        let text_width = (*node).pending_text_width.take();
        let lift_recheck = recheck_lifts
            && ((*node).applied.has_lift_candidate || crate::paint_order::can_lift(&*node));
        if !layout_ran && !moved && dirty == 0 && !lift_recheck {
            return;
        }

        // Chrome stays mounted to deliver its hidden payload to the native bars.
        let hidden = !(*node).is_root && (*node).computed.display == DISPLAY_NONE;
        if hidden && !(*node).is_chrome() {
            // The view leaves first. Android takes the focus from a view with an empty frame, and its keyboard
            // would stay: only the view that leaves with the focus closes it.
            stats.host_calls += self.detach_view(node);
            self.clear_hidden_frames(node, stats);
            // The host still has the old text. A stylesheet or a media query that shows this one again marks no text.
            (*node).applied.text_applied &= dirty & DIRTY_TEXT == 0;
            (*node).dirty = 0;
            return;
        }

        let vk = (*node).effective_view_kind();
        let (old_frame, old_place) = ((*node).applied.frame, (*node).applied.place);
        if !old_place.is_some() {
            // New, or drawn by its paragraph until now: a view of its own knows none of the changes since then.
            (*node).dirty |= DIRTY_INITIAL;
            dirty = (*node).dirty;
        }
        let grid = self.layout.grid();

        // Always update applied.frame even for Rust-direct hosts (like GPUI) that leave callbacks None.
        // For out-of-flow boxes (`absolute` / `fixed`), convert Taffy's containing-block-relative
        // coordinates into immediate-DOM-parent-relative coordinates for native subviews, then snap
        // edges in cumulative document space (matching Chromium's `ToPixelSnappedRect` at `self.dpr`).
        let is_list_slot = !(*node).parent.is_null()
            && (*(*node).parent).effective_view_kind() == VIEW_KIND_LIST;
        // The host reparents a modal, and each layer above it, into a window of its own. Its CSSOM frame stays
        // parent-relative, but the host frame and scroll origin start at the window.
        let window_modal = self.overlays.modal_viewport().is_some() && self.overlays.in_window(node);
        let snapped_origin = if window_modal { (0., 0.) } else { snapped_origin };
        let is_top_layer = self.overlays.is_open(node);
        // The parent has its place already.
        let place_at = |offset| if is_list_slot { PagePlace::ORIGIN } else { (*(*node).parent).applied.place.at(offset) };
        let (my_frame, my_place, my_snapped_origin, emit_frame) = if (*node).is_root {
            let rf = Frame {
                x: 0.0,
                y: 0.0,
                w: self.viewport_w,
                h: self.viewport_h,
            };
            (*node).applied.frame = Some(rf);
            let n = &(*node).computed;
            self.page_painted(node, n.background_color, n.opacity, page_background::Change::Paint);
            (rf, PagePlace::ORIGIN, (0.0, 0.0), rf)
        } else if hidden {
            (Frame::default(), PagePlace::ORIGIN, (0., 0.), Frame::default())
        } else if layout_ran || moved || (dirty & DIRTY_LAYOUT) != 0 || text_width.is_some() {
            let (mut raw, from_block) = self.layout.placed((*node).layout_id);
            // The layout does not know the width of a text that changed without one, in this commit or an earlier one.
            if !layout_ran && let Some(width) = text_width.or(old_frame.map(|f| f.w)) {
                raw.w = width;
            }
            let mut offset = offset_in_parent(node, from_block, self.page_offset_of(node, is_top_layer), is_top_layer, grid);
            let shift = match (*node).computed.position {
                _ if is_top_layer => (0., 0.),
                POSITION_ABSOLUTE | POSITION_FIXED => self.shift_of(node),
                _ => parent_shift,
            };
            offset = (offset.0 + shift.0, offset.1 + shift.1);
            let rel = Frame { x: grid.exact(offset.0) as f32, y: grid.exact(offset.1) as f32, ..raw };
            // A row of a List counts from its own corner, so the place of the parent cannot lead to the page.
            // A top layer needs no parent: its containing block is the page or the window.
            let place = if is_top_layer { PagePlace::ORIGIN.at(from_block) } else { place_at(offset) };
            if is_list_slot {
                let sw = snap_edge(rel.w, self.dpr).max(0.0);
                let sh = snap_edge(rel.h, self.dpr).max(0.0);
                let ef = Frame { x: 0.0, y: 0.0, w: sw, h: sh };
                (rel, place, (0.0, 0.0), ef)
            } else {
                let (ax, ay) = place.css(grid);
                let sx = snap::snap_sum(ax, self.dpr);
                let sy = snap::snap_sum(ay, self.dpr);
                // SVG paths scale to the CSS viewport. Only snap its origin:
                // rounding its size also moves the paths inside the bitmap.
                let (w, h) = if vk == VIEW_KIND_SVG {
                    (rel.w, rel.h)
                } else {
                    ((snap::snap_sum(ax + f64::from(rel.w), self.dpr) - sx).max(0.0),
                     (snap::snap_sum(ay + f64::from(rel.h), self.dpr) - sy).max(0.0))
                };
                // The view of a layer without a window starts in its parent.
                let (vx, vy) = if is_top_layer && !window_modal {
                    let (x, y) = place_at(offset).css(grid);
                    (snap::snap_sum(x, self.dpr), snap::snap_sum(y, self.dpr))
                } else {
                    (sx, sy)
                };
                let ef = Frame { x: vx - snapped_origin.0, y: vy - snapped_origin.1, w, h };
                (rel, place, (sx, sy), ef)
            }
        } else {
            let uf = (*node).applied.frame.unwrap_or_default();
            let sf = (*node).applied.snapped_frame.unwrap_or(uf);
            if is_list_slot {
                (uf, old_place, (0.0, 0.0), sf)
            } else {
                // A lifted view is relative to another host parent. Adding the rounded local
                // displacement back to its parent can lose bits before we subtract that host origin.
                let corner = if is_top_layer || crate::paint_order::can_lift(&*node) {
                    self.snapped_origin(node)
                } else {
                    (snapped_origin.0 + sf.x, snapped_origin.1 + sf.y)
                };
                (uf, old_place, corner, sf)
            }
        };

        if dirty & DIRTY_HANDLERS != 0 {
            inline_text::refresh_handlers(node);
        }
        // `onLayout` tells the place in the page, where a box moves with its ancestors. `onParentLayout` tells the
        // place inside the parent. Rows of a List start at the origin: scrolling places them.
        let at_origin = (*node).is_root || is_list_slot;
        let handlers = (*node).handlers | (*node).paragraph.as_ref().map_or(0, |p| p.handlers);
        if !hidden && handlers & crate::style_keys::SILENT_HANDLERS != 0 {
            let resized = old_frame.is_none_or(|f| (f.w, f.h) != (my_frame.w, my_frame.h));
            // A box that was in a line of text had no place, and no place equals none: it counts as moved.
            let moved_in_page = my_place.is_some() && old_place != my_place;
            let moved = !at_origin && old_frame.is_some_and(|f| (f.x, f.y) != (my_frame.x, my_frame.y));
            self.note_layout_box(handlers, resized || moved_in_page, resized || moved);
        }

        let did_scroll = (*node).applied.view_kind == Some(VIEW_KIND_SCROLL);
        let (new_limit, moves_content) = if layout_ran { (true, false) } else { self.clip_moves(node, did_scroll) };

        // Recreate host view cleanly if effective view kind changed (e.g. `<input type="range">`
        // switching from INPUT -> CONTROL, or CSS `overflow: auto` switching VIEW -> SCROLL).
        let args = host_values::view_args((*node).kind, vk, (*node).control.as_ref(), (*node).custom_type_id());
        let mut recreated_view = false;
        let mut new_view = false;
        if !(*node).is_root
            && !(*node).view.is_null()
            && ((*node).applied.view_kind.is_some_and(|prev_vk| prev_vk != vk)
                || (self.host.legacy().is_none() && (*node).host_view_args != Some(args)))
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
            self.page_box_changed(node, page_background::Change::Kind);
            (*node).applied = Applied::default();
            self.end_overscroll(node);
            (*node).dirty |= DIRTY_INITIAL;
            dirty = (*node).dirty;
            recreated_view = true;
        }

        // Prewarm: create host view if missing (for non-root nodes).
        // RC-5: ONLY call `create_custom_view` for true custom views (`vk == VIEW_KIND_CUSTOM`),
        // never for built-in Select / NativeHeader / NativeTabBar / Input / Textarea / Video / Svg
        // that merely attach a `custom_payload`.
        if !(*node).is_root && (*node).view.is_null() {
            let use_custom = args.1 != 0 && vk == VIEW_KIND_CUSTOM;
            if self.host.supports(|h| h.create_view.is_some() || (use_custom && h.create_custom_view.is_some())) {
                (*node).view = self.host.create_node_view(vk, args.1, args.0);
                (*node).host_view_args = Some(args);
                // A first view still needs its frame when it opens at zero size.
                (*node).applied.snapped_frame = None;
                new_view = true;
                stats.host_calls += 1;
                if (*node).kind.is_scroll_or_list() {
                    self.note_new_scroller(node);
                }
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
        // The host retains percentage pivots, even for CSS lengths in pixels.
        let resized = (*node).applied.frame.is_some_and(|old| {
            old.w != exact_frame.w || old.h != exact_frame.h
        });
        let paint_resized = (*node).applied.snapped_frame.is_none_or(|old| {
            old.w != emit_frame.w || old.h != emit_frame.h
        }) || (*node).paint_ring.0.is_nan();
        (*node).applied.place = my_place;
        if !(*node).is_root {
            self.sync_lifted_frame(node, my_snapped_origin, emit_frame, exact_frame, stats);
        }

        // The page has asked for its start before this box had a size or the first frame of its animation.
        let mut asked_early = false;
        if !self.motion.animations.is_empty() && (layout_ran || dirty & DIRTY_STYLE != 0) {
            let asked_with = (*node).computed.transform;
            self.motion.apply_initial_paint(&mut *node);
            dirty |= (*node).dirty;
            asked_early = layout_ran && asked_with != (*node).computed.transform;
        }

        // Post-layout resolution of percentage CSS/inline `transform` / `translate` (or completed
        // `forwards`/`both` keyframe transforms) against the actual laid-out box.
        let mut transform_resolved_post_layout = false;
        if !(*node).is_root
            && (*node).direct_transform.is_none()
            && !self.motion.is_transform_animated(node)
        {
            if self.motion.has_completed_transform_fill(node) {
                let asked_with = (*node).computed.transform;
                if self.motion.resolve_completed_transform_fill(node, exact_frame.w, exact_frame.h) {
                    asked_early |= layout_ran && asked_with != (*node).computed.transform;
                    transform_resolved_post_layout = true;
                }
            } else if let Some(t) = resolve_inline_percent_transform(
                node,
                exact_frame.w,
                exact_frame.h,
                self.effective_root_font_size(),
            ) {
                asked_early |= layout_ran && t != (*node).computed.transform;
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
                    asked_early |= layout_ran && t != (*node).computed.transform;
                    (*node).computed.transform = t;
                    transform_resolved_post_layout = true;
                }
            }
        }
        if asked_early && self.reads_from_right() {
            self.transform_changed = true;
        }

        // Compute scrollport-relative frame for sticky constraints & child traversal (RC-12)
        let my_in_scroll = if window_modal {
            let (x, y) = my_place.css(grid);
            Frame { x: x as f32, y: y as f32, ..my_frame }
        } else if (*node).is_root {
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

        let mut inline_changed = false;
        if layout_ran || dirty & DIRTY_TEXT != 0 || recreated_view {
            self.settle_narrow_text(node, vk, my_frame, &mut dirty);
        }
        if (*node).paragraph.is_some() {
            // The core breaks these lines. Balanced ones are of a wider box, and Chromium balances no text that overflows.
            (*node).balanced_text = None;
            let changes = if layout_ran || dirty & DIRTY_TEXT != 0 || recreated_view {
                self.place_paragraph(node, my_frame, stats)
            } else if dirty & (DIRTY_VISUAL | DIRTY_SUBTREE | DIRTY_STYLE) != 0 {
                self.refresh_paragraph_visuals(node, my_frame)
            } else {
                Default::default()
            };
            inline_changed = changes.paint;
            if changes.runs {
                dirty |= DIRTY_TEXT;
            }
        } else {
            self.update_balanced_text(node, vk, my_frame, &mut dirty);
        }

        if !(*node).is_root && !(*node).view.is_null() {
            let view = (*node).view;
            // Each visit computes them, also one without a layout: the text may only have moved.
            let snapped_insets = if H::DRAWS_IN_SNAPPED_FRAMES && vk == VIEW_KIND_TEXT {
                snap::snapped_insets(my_place.css(grid), (my_frame.w, my_frame.h), self.dpr)
            } else {
                [0.0; 4]
            };
            let old_insets = std::mem::replace(&mut (*node).applied.snapped_insets, snapped_insets);
            let insets_moved = old_insets != snapped_insets;
            // Inline boxes are rounded from the snapped corner, so they follow its top and left. Pieces of text do
            // not: the host adds the insets, which it gets anyway.
            inline_changed |= insets_moved
                && (*node).paragraph.as_ref().is_some_and(|p| !p.box_paint.is_empty())
                && (old_insets[0], old_insets[3]) != (snapped_insets[0], snapped_insets[3]);
            // An obsolete constraint goes first.
            let mut sticky = if window_modal
                || ((*node).computed.position == POSITION_FIXED && has_fixed_cb_ancestor(node))
            {
                None
            } else {
                let sticky_limit = if (*node).computed.position == POSITION_FIXED {
                    Frame { x: 0.0, y: 0.0, w: self.viewport_w, h: self.viewport_h }
                } else if (*node).computed.position == POSITION_STICKY && (*node).parent.as_ref().is_some_and(|parent| parent.is_root) {
                    self.layout.room_for((*node).layout_id, parent_in_scroll)
                } else {
                    parent_in_scroll
                };
                let (size, insets, (x, y)) = if (*node).computed.position == POSITION_STICKY {
                    self.sticky_scrollport((*node).parent)
                } else {
                    ((self.viewport_w, self.viewport_h), [0.0; 4], (0., 0.))
                };
                let in_port = |f: Frame| Frame { x: f.x + x, y: f.y + y, ..f };
                StickyConstraint::from_computed(
                    &(*node).computed, in_port(my_in_scroll), in_port(sticky_limit), size, insets,
                )
            };
            if self.page_holds.is_some() && !window_modal {
                sticky = self.hold_on_page(node, sticky, my_in_scroll);
            }
            if sticky.is_none() {
                stats.host_calls += self.clear_sticky(node);
            }

            if dirty & (DIRTY_STYLE | DIRTY_VISUAL | DIRTY_INHERIT | DIRTY_A11Y |
                DIRTY_TRANSFORM | DIRTY_HANDLERS | DIRTY_CHILDREN) != 0
                || (*node).applied.visual.is_none() || paint_resized || inline_changed {
                stats.host_calls += self.update_paint(node, paint_resized || inline_changed);
            }

            // CSS background-image: url(...)
            if (dirty & (DIRTY_VISUAL | DIRTY_STYLE | DIRTY_IMAGE | DIRTY_LAYOUT)) != 0 {
                let bg_img = (*node)
                    .css_computed
                    .as_deref()
                    .and_then(extract_background_image);
                if (*node).applied.background_image != bg_img {
                    let hooks = self.hooks;
                    if let Some(f) = hooks.set_background_image {
                        match &bg_img {
                            Some((url, spec)) => {
                                let mut nul = url.clone();
                                nul.push('\0');
                                f(
                                    hooks.ctx,
                                    view,
                                    nul.as_ptr(),
                                    url.len(),
                                    spec,
                                );
                            }
                            None => {
                                f(
                                    hooks.ctx,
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
            if ((dirty & (DIRTY_TRANSFORM | DIRTY_STYLE)) != 0 || transform_resolved_post_layout
                || (resized && ((*node).computed.transform_origin_px_x != 0.
                    || (*node).computed.transform_origin_px_y != 0.)))
                && self.apply_new_transform(node, layout_ran)
            {
                stats.host_calls += 1;
            }

            self.apply_content(node, vk, dirty, my_in_scroll, insets_moved, stats);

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
            if let Some(p) = &(*node).paragraph {
                eff_handlers |= p.handlers;
            }
            if vk == VIEW_KIND_SCROLL && matches!((*node).computed.inherited.pointer_events, 1 | 2) {
                eff_handlers |= crate::style_keys::HANDLER_SCROLL_BOX_NONE;
            }
            if vk == VIEW_KIND_SCROLL && self.keyboard.scrolls(node) {
                eff_handlers |= crate::style_keys::HANDLER_KEYBOARD_SCROLL;
            }
            eff_handlers &= !crate::style_keys::HANDLER_BUTTON;
            if vk == VIEW_KIND_SCROLL && (*node).holds_scroll() {
                eff_handlers |= crate::style_keys::HOST_SCROLL_HELD;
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

        // The root's handlers go to the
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

        let hidden = hidden || (*node).is_root && self.layout.page_hidden();
        if hidden || (*node).paragraph.is_some() {
            if (*node).is_root {
                for idx in 0..(*node).children.len() {
                    stats.host_calls += self.detach_view(*(*node).children.as_ptr().add(idx));
                }
            }
            self.clear_skipped_children(node, hidden, stats);
            (*node).dirty = 0;
            return;
        }
        // Recurse into children first so every child has its frame/visuals ready BEFORE attach (prewarm).
        // Reset scrollport coordinates when entering a scroll container (`VIEW_KIND_SCROLL | VIEW_KIND_LIST`),
        // using the scrollable content extent as the sticky limit box so sticky headers/labels remain
        // stuck across the full scrollable range (not clipped to the viewport box).
        let (child_scroll_origin, child_parent_in_scroll) =
            if (*node).is_root {
                let mut page = self.layout.page_sticky_frame((self.viewport_w, self.viewport_h));
                page.x += self.layout.grid().exact(self.content_shift(node).0) as f32;
                ((0.0, 0.0), page)
            } else if matches!(vk, VIEW_KIND_SCROLL | VIEW_KIND_LIST) {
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
                // A sticky box stays in the box around one that has none.
                let holder = if (*node).computed.display == DISPLAY_CONTENTS { parent_in_scroll } else { my_in_scroll };
                ((my_in_scroll.x, my_in_scroll.y), holder)
            };

        let child_shift = if (*node).is_root || vk == VIEW_KIND_SCROLL { self.content_shift(node) } else { (0., 0.) };
        let child_len = (*node).children.len();
        let child_recheck_lifts = recheck_lifts
            || recreated_view
            || ((dirty & (DIRTY_STYLE | DIRTY_VISUAL | DIRTY_TRANSFORM | DIRTY_HANDLERS)) != 0
                && (*node).applied.has_lift_candidate);
        let child_moved = moved || moves_content;
        let can_skip = !layout_ran && !child_moved && !child_recheck_lifts;
        let notes_page = layout_ran && (*node).is_root;
        let mut has_candidate = false;
        for idx in 0..child_len {
            let c = *(*node).children.as_ptr().add(idx);
            // Most boxes have nothing new, and one look here is less than a call.
            if can_skip && (*c).dirty == 0 && (*c).pending_text_width.is_none() {
                has_candidate |= (*c).applied.has_lift_candidate || crate::paint_order::can_lift(&*c);
                continue;
            }
            self.apply_tree_inner(
                c,
                layout_ran,
                child_moved,
                child_recheck_lifts,
                my_snapped_origin,
                child_scroll_origin,
                child_parent_in_scroll,
                child_shift,
                stats,
            );
            has_candidate |= (*c).applied.has_lift_candidate || crate::paint_order::can_lift(&*c);
            if notes_page {
                self.note_page_child(c);
            }
        }
        (*node).applied.has_lift_candidate = has_candidate;
        self.attach_host_children(node, stats);
        // The children have their new places, so the host knows its content too.
        if new_limit && (vk == VIEW_KIND_SCROLL || (*node).is_root) {
            if notes_page {
                self.page_flow_is_known();
            }
            self.limit_scroll(node, layout_ran, new_view);
            if notes_page {
                self.forget_page_flow();
            }
        } else if new_view && vk == VIEW_KIND_SCROLL {
            self.tell_scroll_range(node, None);
        }
        // A new view stands at 0. Nobody scrolled, so this is no `scroll` event.
        if recreated_view
            && vk == VIEW_KIND_SCROLL
            && !(*node).view.is_null()
            && ((*node).scroll_x, (*node).scroll_y) != (0.0, 0.0)
            && !self.will_move_host(node)
        {
            self.host.restore_scroll(H::view_from_raw((*node).view), (*node).scroll_x, (*node).scroll_y);
            stats.host_calls += 1;
        }

        (*node).dirty = 0;
    }
}
