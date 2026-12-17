use super::*;

impl Doc {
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

    unsafe fn detach_lifted_descendants(&self, node: *mut Node, stats: &mut CommitStats) {
        if (*node).applied.has_lift_candidate {
            for &child in &(*node).children {
                if (*child).applied.lifted_origin.is_some() {
                    stats.host_calls += self.detach_view(child);
                }
                self.detach_lifted_descendants(child, stats);
            }
        }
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
        let mut dirty = (*node).dirty;
        if !layout_ran && dirty == 0 {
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
        if !(*node).is_root
            && !(*node).view.is_null()
            && (*node).applied.view_kind.is_some_and(|prev_vk| prev_vk != vk)
        {
            let old_view = (*node).view;
            for &c in &(*node).children {
                if (*c).applied.lifted_origin.is_none() {
                    stats.host_calls += self.detach_view(c);
                }
            }
            stats.host_calls += self.detach_view(node);
            if let Some(release_fn) = self.host.release_view {
                release_fn(self.host.ctx, old_view);
                stats.host_calls += 1;
            }
            (*node).view = std::ptr::null_mut();
            (*node).applied = Applied::default();
            (*node).dirty |= DIRTY_INITIAL;
            dirty = (*node).dirty;
        }

        // Prewarm: create host view if missing (for non-root nodes).
        // RC-5: ONLY call `create_custom_view` for true custom views (`vk == VIEW_KIND_CUSTOM`),
        // never for built-in Select / NativeHeader / NativeTabBar / Input / Textarea / Video / Svg
        // that merely attach a `custom_payload`.
        if !(*node).is_root && (*node).view.is_null() {
            let custom_tid = (*node).custom_type_id();
            let use_custom = custom_tid != 0 && vk == VIEW_KIND_CUSTOM;
            if use_custom {
                if let Some(create_custom) = self.host.create_custom_view {
                    (*node).view = create_custom(self.host.ctx, vk, custom_tid);
                    stats.host_calls += 1;
                } else if let Some(create_fn) = self.host.create_view {
                    (*node).view = create_fn(self.host.ctx, vk);
                    stats.host_calls += 1;
                }
            } else if let Some(create_fn) = self.host.create_view {
                (*node).view = create_fn(self.host.ctx, vk);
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
        if !(*node).is_root {
            let lifted = if !self.root.is_null() && !(*self.root).view.is_null()
                && (*node).parent != self.root && crate::events::lifts_to_root(node, &self.overlays)
            {
                Some(my_snapped_origin)
            } else {
                None
            };
            let previous = (*node).applied.lifted_origin;
            if previous.is_some() != lifted.is_some() {
                stats.host_calls += self.detach_view(node);
            }
            (*node).applied.lifted_origin = lifted;
            if (*node).applied.snapped_frame != Some(emit_frame) || previous != lifted {
                if !(*node).view.is_null() {
                    if let Some(f) = self.host.set_frame {
                        f(
                            self.host.ctx,
                            (*node).view,
                            lifted.map_or(emit_frame.x, |origin| origin.0),
                            lifted.map_or(emit_frame.y, |origin| origin.1),
                            emit_frame.w,
                            emit_frame.h,
                        );
                        stats.host_calls += 1;
                    }
                }
                (*node).applied.snapped_frame = Some(emit_frame);
            }
            if (*node).applied.frame != Some(exact_frame) {
                (*node).applied.frame = Some(exact_frame);
            }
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

        // CSS Text 4 `text-wrap: balance | pretty`: compute display-only balanced line breaks for
        // wrapping text nodes using the host's font metrics while keeping DOM `node.text` untouched
        // (for `textContent` and a11y). Runs for both Rust-direct (GPUI) and C ABI (UIKit/Android) hosts.
        if !(*node).is_root
            && vk == VIEW_KIND_TEXT
            && matches!((*node).computed.inherited.text_wrap, 2 | 3)
            && (*node).computed.inherited.white_space == 0
            && (*node).computed.number_of_lines == 0
        {
            let bal_insets = self.text_insets(node);
            let avail_w = (my_frame.w - bal_insets[1] - bal_insets[3]).max(0.0);
            let next_bal: Option<Box<str>> = if avail_w > 1.0 {
                let raw = (*node).text.as_deref().unwrap_or("");
                let s = apply_text_transform(raw, (*node).computed.inherited.text_transform);
                let s = flex_trimmed_text(&*node, s.as_ref());
                if !s.contains('\n') {
                    let font_size = (*node).computed.inherited.font_size;
                    let weight = (*node).computed.inherited.font_weight;
                    let letter_spacing = (*node).computed.inherited.letter_spacing;
                    let mode = (*node).computed.inherited.text_wrap;
                    let host = self.host;
                    balance_text_lines(s, avail_w, mode, |line| {
                        let extra_w = if letter_spacing.abs() > 0.001 {
                            (line.chars().count() as f32) * letter_spacing
                        } else {
                            0.0
                        };
                        if let Some(measure_fn) = host.measure_text {
                            let mut out_w = 0.0f32;
                            let mut out_h = 0.0f32;
                            measure_fn(
                                host.ctx,
                                line.as_ptr(),
                                line.len(),
                                font_size,
                                weight,
                                1,
                                f32::INFINITY,
                                &mut out_w,
                                &mut out_h,
                            );
                            (out_w + extra_w).max(0.0)
                        } else {
                            ((line.chars().count() as f32) * font_size * 0.55 + extra_w).max(0.0)
                        }
                    })
                    .map(String::into_boxed_str)
                } else {
                    None
                }
            } else {
                None
            };
            if (*node).balanced_text != next_bal {
                (*node).balanced_text = next_bal;
                dirty |= DIRTY_TEXT;
            }
        } else if (*node).balanced_text.is_some() {
            (*node).balanced_text = None;
            dirty |= DIRTY_TEXT;
        }

        if !(*node).is_root && !(*node).view.is_null() {
            let view = (*node).view;

            // Visual
            if (dirty & (DIRTY_VISUAL | DIRTY_STYLE)) != 0 || (*node).applied.visual.is_none() {
                let mut vis = build_applied_visual(&*node);
                // HTML Top Layer / CSS Positioning 4: open top-layer overlays (popovers/dialogs)
                // paint above every non-top-layer sibling regardless of author z-index.
                if let Some(rank) = self.overlays.top_layer_rank(node) {
                    vis.z_index = 100_000 + (rank as i32) * 10;
                }
                if (*node).applied.visual != Some(vis) {
                    if let Some(f) = self.host.set_visual {
                        f(self.host.ctx, view, &vis);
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
                    if let Some(f) = self.host.set_background_image {
                        match &bg_img {
                            Some((url, spec)) => {
                                let mut nul = url.clone();
                                nul.push('\0');
                                f(
                                    self.host.ctx,
                                    view,
                                    nul.as_ptr(),
                                    url.len(),
                                    spec,
                                );
                            }
                            None => {
                                f(
                                    self.host.ctx,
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
                    if let Some(f) = self.host.set_transform {
                        f(
                            self.host.ctx,
                            view,
                            &t,
                            (*node).computed.transform_origin_pct((*node).applied.frame.unwrap_or_default().w, (*node).applied.frame.unwrap_or_default().h).0,
                            (*node).computed.transform_origin_pct((*node).applied.frame.unwrap_or_default().w, (*node).applied.frame.unwrap_or_default().h).1,
                        );
                        stats.host_calls += 1;
                    }
                    (*node).applied.transform = Some(t);
                }
            }

            let insets = if vk == VIEW_KIND_TEXT || vk == VIEW_KIND_IMAGE {
                self.text_insets(node)
            } else if matches!(vk, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA) {
                self.layout.content_insets((*node).layout_id)
            } else {
                [0.0; 4]
            };

            // CustomView (Chart / Video / SVG / SwiftUI / User CustomViews). Before the text: the host
            // learns from the payload's type that a select is the author's before its label comes.
            if matches!(vk, VIEW_KIND_CUSTOM | VIEW_KIND_SVG | VIEW_KIND_VIDEO)
                || (*node).custom.is_some()
            {
                if let Some(custom) = &(*node).custom {
                    let color = (*node).computed.line_color;
                    if let (Some(frame), Some(present)) = (&custom.canvas, self.present_canvas) {
                        if dirty & DIRTY_CUSTOM != 0 || !(*node).applied.custom_payload_applied {
                            present(self.host.ctx, view, frame.width, frame.height, frame.rgba.as_ptr());
                            (*node).applied.custom_payload_applied = true;
                            stats.host_calls += 1;
                        }
                    }
                    let need_floats = custom.floats.is_some()
                        && ((dirty & DIRTY_CUSTOM) != 0
                            || !(*node).applied.custom_floats_applied
                            || (*node).applied.chart_color != Some(color));
                    if need_floats {
                        if let Some(f) = self.host.set_custom_floats {
                            let pts = custom.floats.as_deref().unwrap_or(&[]);
                            f(self.host.ctx, view, custom.type_id, pts.as_ptr(), pts.len(), color);
                            stats.host_calls += 1;
                        }
                        (*node).applied.chart_color = Some(color);
                        (*node).applied.custom_floats_applied = true;
                    }

                    // For VIEW_KIND_SVG, pass inherited text `color` ARGB in the u32 3rd arg
                    // so iOS & Android rasterizers receive exact `currentColor` with zero ABI change.
                    // A select whose box is the author's goes with CUSTOM_TYPE_AUTHOR_CONTROL: the
                    // host draws its label as text, not the platform's control.
                    let payload_arg = if vk == VIEW_KIND_SVG {
                        (*node).computed.inherited.color
                    } else if custom.type_id == CUSTOM_TYPE_CONTROL && author_select(&*node) {
                        CUSTOM_TYPE_AUTHOR_CONTROL
                    } else {
                        custom.type_id
                    };
                    let need_payload = custom.payload.is_some()
                        && ((dirty & DIRTY_CUSTOM) != 0
                            || !(*node).applied.custom_payload_applied
                            || (*node).applied.payload_arg != Some(payload_arg));
                    if need_payload {
                        if let Some(f) = self.host.set_custom_payload {
                            let s = custom.styled_svg.as_deref().or(custom.payload.as_deref()).unwrap_or("");
                            f(self.host.ctx, view, payload_arg, s.as_ptr(), s.len());
                            stats.host_calls += 1;
                        }
                        (*node).applied.payload_arg = Some(payload_arg);
                        (*node).applied.custom_payload_applied = true;
                    }
                }
            }

            // Text. A select whose box is the author's shows its selected option's label as text.
            let select_label = if vk == VIEW_KIND_CONTROL {
                author_select_options(&*node).map(|o| {
                    let value = (*node).control.as_ref().map_or("", |c| c.value.as_str());
                    o.selected_label(value).to_owned()
                })
            } else {
                None
            };
            let spinner = (*node).kind == Tag::ActivityIndicator;
            if vk == VIEW_KIND_CONTROL && select_label.is_none() && !spinner {
                (*node).applied.text_meta = None;
                (*node).applied.text_applied = false;
            }
            if vk == VIEW_KIND_TEXT || select_label.is_some() {
                let insets = if select_label.is_some() { self.select_label_insets(node) } else { insets };
                let meta = build_applied_text_meta(&*node, insets);
                let label_dirty = if select_label.is_some() { DIRTY_CUSTOM | DIRTY_CONTROL } else { 0 };
                let need_text = (dirty & (DIRTY_TEXT | label_dirty)) != 0
                    || !(*node).applied.text_applied
                    || (*node).applied.text_meta != Some(meta);
                if need_text {
                    if let Some(f) = self.host.set_text {
                        let balanced = if select_label.is_none() {
                            (*node).balanced_text.as_deref()
                        } else {
                            None
                        };
                        if let Some(bal) = balanced {
                            f(self.host.ctx, view, bal.as_ptr(), bal.len(), &meta);
                        } else {
                            let raw = select_label.as_deref().or((*node).text.as_deref()).unwrap_or("");
                            let s = apply_text_transform(raw, meta.text_transform);
                            let s = expand_tabs(
                                s.as_ref(),
                                (*node).computed.inherited.white_space,
                                (*node).computed.inherited.tab_size,
                            );
                            let s = flex_trimmed_text(&*node, s.as_ref());
                            let s = apply_word_break_opportunities(
                                s,
                                (*node).computed.inherited.word_break,
                            );
                            f(self.host.ctx, view, s.as_ptr(), s.len(), &meta);
                        }
                        stats.host_calls += 1;
                    }
                    (*node).applied.text_meta = Some(meta);
                    (*node).applied.text_applied = true;
                }
            }

            // A text field draws its text and caret in its content box, in its text style, as
            // Chromium does: the host gets them as a text view's meta. Its value goes with
            // set_control, so the text is empty.
            // A spinner (RN ActivityIndicator) draws in its CSS `color`, inherited as text's is:
            // the host gets it the same way, as a text view's meta with no text.
            if matches!(vk, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA) || spinner {
                let meta = build_applied_text_meta(&*node, insets);
                if (*node).applied.text_meta != Some(meta) {
                    if let Some(f) = self.host.set_text {
                        f(self.host.ctx, view, "".as_ptr(), 0, &meta);
                        stats.host_calls += 1;
                    }
                    (*node).applied.text_meta = Some(meta);
                }
            }

            // Image
            if vk == VIEW_KIND_IMAGE {
                if let Some(src) = (*node).image_src.as_deref() {
                    let below_fold =
                        self.viewport_h > 0.0 && my_in_scroll.y >= self.viewport_h * 1.35;
                    let object_fit =
                        ((*node).computed.object_fit & 0x7F) | if below_fold { 0x80 } else { 0 };
                    let spec = AppliedImageSpec {
                        object_fit,
                        pos_x_pct: (*node).computed.object_pos_x_pct,
                        pos_x_px: (*node).computed.object_pos_x_px,
                        pos_y_pct: (*node).computed.object_pos_y_pct,
                        pos_y_px: (*node).computed.object_pos_y_px,
                        inset_top: insets[0],
                        inset_right: insets[1],
                        inset_bottom: insets[2],
                        inset_left: insets[3],
                    };
                    let changed = (dirty & DIRTY_IMAGE) != 0
                        || !(*node)
                            .applied
                            .image_spec
                            .as_ref()
                            .is_some_and(|(s, sp)| s == src && *sp == spec);
                    if changed {
                        if let Some(f) = self.host.set_image {
                            f(self.host.ctx, view, src.as_ptr(), src.len(), &spec);
                            stats.host_calls += 1;
                        }
                        (*node).applied.image_spec = Some((src.to_owned(), spec));
                    }
                }
            }

            // Controls & Inputs
            if matches!(vk, VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA)
                && (dirty & DIRTY_CONTROL) != 0
            {
                if let Some(ctrl) = &(*node).control {
                    if let Some(f) = self.host.set_control {
                        f(
                            self.host.ctx,
                            view,
                            ctrl.kind as u8,
                            ctrl.value.as_ptr(),
                            ctrl.value.len(),
                            u8::from(ctrl.checked),
                            u8::from(ctrl.disabled),
                            ctrl.numeric_value,
                        );
                        stats.host_calls += 1;
                    }
                }
            }

            // Native virtualized List config
            if vk == VIEW_KIND_LIST {
                let cfg = (
                    (*node).computed.list_item_count,
                    (*node).computed.list_item_height,
                    (*node).computed.list_horizontal,
                    (*node).computed.list_flags,
                );
                if (*node).applied.list_config != Some(cfg) && cfg.1 > 0.0 {
                    if let Some(f) = self.host.set_list_config {
                        f(self.host.ctx, view, cfg.0, cfg.1, u8::from(cfg.2));
                        stats.host_calls += 1;
                    }
                    (*node).applied.list_config = Some(cfg);
                }
            }

            // Sticky / Fixed constraint (scrollport-relative coordinates, RC-12 / RC-13).
            // A `position: fixed` node inside a transformed/filtered ancestor scrolls with that
            // containing block rather than pinning to the viewport.
            let sticky = if (*node).computed.position == POSITION_FIXED
                && has_fixed_cb_ancestor(node)
            {
                None
            } else {
                let sticky_limit = if (*node).computed.position == POSITION_FIXED {
                    Frame {
                        x: 0.0,
                        y: 0.0,
                        w: self.viewport_w,
                        h: self.viewport_h,
                    }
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
            if (*node).applied.sticky != sticky || (!(*node).view_attached && sticky.is_some()) {
                if let Some(f) = self.host.set_sticky {
                    match &sticky {
                        Some(sc) => f(self.host.ctx, view, sc),
                        None => f(self.host.ctx, view, std::ptr::null()),
                    }
                    stats.host_calls += 1;
                }
                (*node).applied.sticky = sticky;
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
                    if let Some(f) = self.host.set_handlers {
                        // Scroll hosts send their offsets through this binding even with no JS listener.
                        if (*node).applied.handlers.is_some() || eff_handlers != 0
                            || matches!(vk, VIEW_KIND_SCROLL | VIEW_KIND_LIST)
                        {
                            f(self.host.ctx, view, node, eff_handlers);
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
                    if let Some(f) = self.host.set_a11y {
                        let mut lbl_z = snap.label.clone();
                        lbl_z.push('\0');
                        let mut val_z = snap.value.clone();
                        val_z.push('\0');
                        let mut tid_z = snap.test_id.clone();
                        tid_z.push('\0');
                        let props = BakeA11yProps {
                            role: snap.role,
                            heading_level: snap.heading_level,
                            flags: snap.flags,
                            label: lbl_z.as_ptr(),
                            label_len: snap.label.len(),
                            value: val_z.as_ptr(),
                            value_len: snap.value.len(),
                            test_id: tid_z.as_ptr(),
                            test_id_len: snap.test_id.len(),
                        };
                        f(self.host.ctx, view, &props);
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
                if let Some(f) = self.host.set_handlers {
                    if (*node).applied.handlers.is_some() || handlers != 0 {
                        f(self.host.ctx, (*node).view, node, handlers);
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
        let mut has_candidate = false;
        for idx in 0..child_len {
            let c = *(*node).children.as_ptr().add(idx);
            self.apply_tree(
                c,
                layout_ran,
                my_doc_origin,
                my_snapped_origin,
                child_scroll_origin,
                child_parent_in_scroll,
                stats,
            );
            has_candidate |= (*c).applied.has_lift_candidate || crate::events::can_lift(&*c);
        }
        (*node).applied.has_lift_candidate = has_candidate;

        // Attach any unattached children to `node.view` in exact order (counting only visible
        // host views so `display: none` siblings never shift host subview indices).
        if !(*node).view.is_null() {
            let ordered = ((*node).is_root && has_candidate)
                .then(|| crate::events::paint_children(node, &self.overlays));
            let children = ordered.as_deref().unwrap_or(&(*node).children);
            let mut attach_idx = 0i32;
            for &c in children {
                if !(*node).is_root && (*c).applied.lifted_origin.is_some() {
                    continue;
                }
                if ((*c).computed.display == DISPLAY_NONE
                    && !matches!((*c).kind, Tag::NativeHeader | Tag::NativeTabBar))
                    || (*c).view.is_null()
                {
                    continue;
                }
                if !(*c).view_attached {
                    if let Some(insert_fn) = self.host.insert_child {
                        insert_fn(self.host.ctx, (*node).view, (*c).view, attach_idx);
                        stats.host_calls += 1;
                    }
                    (*c).view_attached = true;
                }
                attach_idx += 1;
            }
        }

        (*node).dirty = 0;
    }
}
