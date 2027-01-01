use super::*;

impl DocCore {
    pub unsafe fn start_transition(&mut self, tr: ActiveTransition) {
        self.motion.start_transition(tr);
    }

    pub unsafe fn tick_motion(&mut self, now_ms: f64) -> Vec<MotionCompletion> {
        let pending = self.has_pending_changes();
        let completions = self.motion.tick(now_ms);
        self.let_go_of_placed(&completions);
        self.note_texts_after(&completions);
        let active = self.motion.active_nodes();
        self.note_motion(active.iter().copied().chain(completions.iter().map(|c| c.node)), pending);
        // Bubble dirty subtree up for any nodes updated by motion
        for node in active {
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
}

impl DocCore {
    /// An animation that is over holds the placed boxes in its box no longer. They need another layout.
    unsafe fn let_go_of_placed(&mut self, completions: &[MotionCompletion]) {
        for c in completions {
            if !c.node.is_null() && !(*c.node).removed {
                let n = &mut *c.node;
                if !n.computed.establishes_fixed_cb() && self.layout.lets_go(n.layout_id) {
                    n.dirty |= DIRTY_STYLE | DIRTY_LAYOUT;
                }
            }
        }
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Advance active transitions and `@keyframes` animations to `now_ms`, pushing
    /// compositor/visual/text updates directly to touched views when no layout is dirty
    /// (bypassing a full `commit(w, h)`), falling back to `commit` only when needed.
    /// Also dispatches `host.on_motion_end` for completed transitions/animations.
    /// Returns `true` if updates were fast-flushed directly without a full `commit`.
    pub unsafe fn tick_motion_and_flush(&mut self, now_ms: f64) -> bool {
        if self.motion.is_empty() {
            return false;
        }
        let pending = self.has_pending_changes();
        let completions = self.motion.tick(now_ms);
        self.let_go_of_placed(&completions);
        self.note_texts_after(&completions);
        self.lay_out_moved_texts();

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

        self.note_motion(touched.iter().copied(), pending);
        let mut needs_full_commit = self.has_pending_changes();

        for &node in &touched {
            let d = (*node).dirty;
            if (d & DIRTY_LAYOUT) != 0 {
                self.layout.mark_dirty((*node).layout_id);
                self.layout_state.invalidate();
                needs_full_commit = true;
            }
            if (*node).is_root
                || (*node).paragraph.is_some()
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
                    // Of an animation only the end counts for the page, not each frame. Where nothing ended, all still run.
                    let runs = completions.is_empty() || self.motion.is_transform_animated(node);
                    let old = (*node).applied.transform.unwrap_or_default();
                    if self.apply_view_transform(node, false) {
                        if runs {
                            self.note_animated_transform(node, old);
                        } else {
                            self.note_resting_transform(node, old);
                        }
                    }
                }
                if d & DIRTY_VISUAL != 0 {
                    self.update_paint(node, false);
                }
                if (d & DIRTY_TEXT) != 0 && (*node).effective_view_kind() == VIEW_KIND_TEXT {
                    let insets = self.text_insets(node);
                    let meta = self.text_meta(&*node, insets);
                    if !(*node).applied.text_applied || (*node).applied.text_meta != Some(meta) {
                        if self.host.supports(|h| h.set_text.is_some()) {
                            let raw = (*node).text.as_deref().unwrap_or("");
                            let s = apply_text_transform(raw, meta.text_transform);
                            let sent = meta.in_snapped_frame((*node).applied.snapped_insets);
                            // Neither the text nor its size changes here, so its lines stay.
                            let unbroken = (*node).applied.unbroken;
                            self.host.apply_text(view, &s, text_measure::run_font(&*node), sent, unbroken);
                        }
                        (*node).applied.text_meta = Some(meta);
                        (*node).applied.text_applied = true;
                    }
                }
                (*node).dirty &= !(DIRTY_TRANSFORM | DIRTY_VISUAL | DIRTY_TEXT);
            }
            true
        };
        // One that ends where it stands changes no transform, and the page asks for its end all the same.
        for c in &completions {
            if !c.node.is_null() && !(*c.node).removed && self.is_drawn_elsewhere(c.node) {
                self.note_transform(c.node, (*c.node).computed.transform);
            }
        }
        if self.transform_changed {
            self.limit_moved_page(&mut CommitStats::default());
            self.tell_scroll_moves();
        }

        let hooks = self.hooks;
        if let Some(cb) = hooks.on_motion_end {
            for c in &completions {
                if !c.node.is_null() && !(*c.node).removed {
                    let mut name_z = c.name.clone();
                    name_z.push('\0');
                    cb(
                        hooks.ctx,
                        c.node,
                        u8::from(c.is_animation),
                        name_z.as_ptr(),
                        c.name.len(),
                        c.elapsed_ms,
                    );
                }
            }
        }

        if self.host.has_pending_commit() {
            self.host.on_commit_end();
        }
        fast_flushed
    }
}
