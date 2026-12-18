use super::*;

impl Doc {
    pub unsafe fn start_transition(&mut self, tr: ActiveTransition) {
        self.motion.start_transition(tr);
    }

    pub unsafe fn tick_motion(&mut self, now_ms: f64) -> Vec<MotionCompletion> {
        let completions = self.motion.tick(now_ms);
        // Bubble dirty subtree up for any nodes updated by motion
        for node in self.motion.active_nodes() {
            if !node.is_null() && !(*node).removed {
                let d = (*node).dirty;
                if (d & DIRTY_LAYOUT) != 0 {
                    self.layout.mark_dirty((*node).layout_id);
                    self.layout_state.invalidate();
                }
                if d != 0 {
                    mark_dirty(node, d);
                }
            }
        }
        for c in &completions {
            if !c.node.is_null() && !(*c.node).removed {
                let d = (*c.node).dirty;
                if (d & DIRTY_LAYOUT) != 0 {
                    self.layout.mark_dirty((*c.node).layout_id);
                    self.layout_state.invalidate();
                }
                if d != 0 {
                    mark_dirty(c.node, d);
                }
            }
        }
        completions
    }

    /// Advance active transitions and `@keyframes` animations to `now_ms`, pushing
    /// compositor/visual/text updates directly to touched views when no layout is dirty
    /// (bypassing a full `commit(w, h)`), falling back to `commit` only when needed.
    /// Also dispatches `host.on_motion_end` for completed transitions/animations.
    /// Returns `true` if updates were fast-flushed directly without a full `commit`.
    pub unsafe fn tick_motion_and_flush(&mut self, now_ms: f64) -> bool {
        if self.motion.is_empty() {
            return false;
        }
        let completions = self.motion.tick(now_ms);

        let active = self.motion.active_nodes();
        let mut touched: Vec<*mut Node> = Vec::with_capacity(active.len() + completions.len());
        for node in active {
            if !node.is_null() && !(*node).removed && !touched.contains(&node) {
                touched.push(node);
            }
        }
        for c in &completions {
            if !c.node.is_null() && !(*c.node).removed && !touched.contains(&c.node) {
                touched.push(c.node);
            }
        }

        let mut needs_full_commit = self.layout_dirty()
            || self.layout_state.viewport_changed(self.viewport_w, self.viewport_h)
            || (!self.root.is_null() && (*self.root).dirty != 0);

        for &node in &touched {
            let d = (*node).dirty;
            if (d & DIRTY_LAYOUT) != 0 {
                self.layout.mark_dirty((*node).layout_id);
                self.layout_state.invalidate();
                needs_full_commit = true;
            }
            if (*node).is_root
                || (*node).view.is_null()
                || (d & !(DIRTY_TRANSFORM | DIRTY_VISUAL | DIRTY_TEXT)) != 0
                || ((*node).applied.has_lift_candidate
                    && (d & (DIRTY_VISUAL | DIRTY_TRANSFORM)) != 0)
            {
                needs_full_commit = true;
            } else if (d & DIRTY_TEXT) != 0 && (*node).effective_view_kind() != VIEW_KIND_TEXT {
                needs_full_commit = true;
            }
        }

        let fast_flushed = if needs_full_commit {
            for &node in &touched {
                let d = (*node).dirty;
                if d != 0 {
                    mark_dirty(node, d);
                }
            }
            let w = self.viewport_w;
            let h = self.viewport_h;
            self.commit(w, h);
            false
        } else {
            for &node in &touched {
                let d = (*node).dirty;
                if d == 0 {
                    continue;
                }
                let view = (*node).view;
                if (d & DIRTY_TRANSFORM) != 0 {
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
                        }
                        (*node).applied.transform = Some(t);
                    }
                }
                if (d & DIRTY_VISUAL) != 0 {
                    let mut vis = build_applied_visual(&*node);
                    if let Some(rank) = self.overlays.top_layer_rank(node) {
                        vis.z_index = 100_000 + (rank as i32) * 10;
                    }
                    if (*node).applied.visual != Some(vis) {
                        if let Some(f) = self.host.set_visual {
                            f(self.host.ctx, view, &vis);
                        }
                        (*node).applied.visual = Some(vis);
                    }
                }
                if (d & DIRTY_TEXT) != 0 && (*node).effective_view_kind() == VIEW_KIND_TEXT {
                    let insets = self.text_insets(node);
                    let meta = build_applied_text_meta(&*node, insets);
                    if !(*node).applied.text_applied || (*node).applied.text_meta != Some(meta) {
                        if let Some(f) = self.host.set_text {
                            let raw = (*node).text.as_deref().unwrap_or("");
                            let s = apply_text_transform(raw, meta.text_transform);
                            f(self.host.ctx, view, s.as_ptr(), s.len(), &meta);
                        }
                        (*node).applied.text_meta = Some(meta);
                        (*node).applied.text_applied = true;
                    }
                }
                (*node).dirty &= !(DIRTY_TRANSFORM | DIRTY_VISUAL | DIRTY_TEXT);
            }
            true
        };

        let on_end = self.host.on_motion_end;
        let host_ctx = self.host.ctx;
        if let Some(cb) = on_end {
            for c in &completions {
                if !c.node.is_null() && !(*c.node).removed {
                    let mut name_z = c.name.clone();
                    name_z.push('\0');
                    cb(
                        host_ctx,
                        c.node,
                        u8::from(c.is_animation),
                        name_z.as_ptr(),
                        c.name.len(),
                        c.elapsed_ms,
                    );
                }
            }
        }

        fast_flushed
    }
}
