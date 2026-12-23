use super::*;

impl DocCore {
    pub unsafe fn start_transition(&mut self, tr: ActiveTransition) {
        self.motion.start_transition(tr);
    }

    pub unsafe fn tick_motion(&mut self, now_ms: f64) -> Vec<MotionCompletion> {
        let completions = self.motion.tick(now_ms);
        // Bubble dirty subtree up for any nodes updated by motion
        for node in self.motion.active_nodes().chain(completions.iter().map(|c| c.node)) {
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
        completions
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
        let completions = self.motion.tick(now_ms);

        // The commit and every end handler below can free a node and reuse its address. The
        // generational layout ID still tells whether an event's own target is alive.
        let ended: Vec<_> = completions
            .iter()
            .filter(|c| !c.node.is_null())
            .map(|c| ((*c.node).layout_id, c))
            .collect();

        // A node with several effects appears more than once. Visiting it again changes nothing:
        // both passes that act on it depend only on its dirty bits.
        let mut touched = std::mem::take(&mut self.motion.frame_nodes);
        touched.extend(
            self.motion
                .active_nodes()
                .chain(completions.iter().map(|c| c.node))
                .filter(|&node| !node.is_null() && !(*node).removed),
        );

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

        if needs_full_commit {
            for &node in &touched {
                let d = (*node).dirty;
                if d != 0 {
                    mark_dirty(node, d);
                }
            }
        } else {
            for &node in &touched {
                let d = (*node).dirty;
                if d == 0 {
                    continue;
                }
                let view = (*node).view;
                if (d & DIRTY_TRANSFORM) != 0 {
                    self.apply_view_transform(node, false);
                }
                if d & DIRTY_VISUAL != 0 {
                    self.update_paint(node, false);
                }
                if (d & DIRTY_TEXT) != 0 && (*node).effective_view_kind() == VIEW_KIND_TEXT {
                    let insets = self.text_insets(node);
                    let meta = build_applied_text_meta(&*node, insets);
                    if !(*node).applied.text_applied || (*node).applied.text_meta != Some(meta) {
                        if self.host.supports(|h| h.set_text.is_some()) {
                            let raw = (*node).text.as_deref().unwrap_or("");
                            let s = apply_text_transform(raw, meta.text_transform);
                            self.host.apply_text(view, &s, text_measure::family(&*node), meta);
                        }
                        (*node).applied.text_meta = Some(meta);
                        (*node).applied.text_applied = true;
                    }
                }
                (*node).dirty &= !(DIRTY_TRANSFORM | DIRTY_VISUAL | DIRTY_TEXT);
            }
        }
        touched.clear();
        self.motion.frame_nodes = touched;
        if needs_full_commit {
            self.commit(self.viewport_w, self.viewport_h);
        }

        let hooks = self.hooks;
        if let Some(cb) = hooks.on_motion_end {
            for (id, c) in ended {
                if self.layout.node_context(id) == Some(c.node) && !(*c.node).removed {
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
        !needs_full_commit
    }
}
