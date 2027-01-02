use super::*;

impl DocCore {
    pub unsafe fn start_transition(&mut self, tr: ActiveTransition) {
        self.motion.start_transition(tr);
    }

    pub unsafe fn tick_motion(&mut self, now_ms: f64) -> Vec<MotionCompletion> {
        let pending = self.has_pending_changes();
        let completions = self.motion.tick(now_ms);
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
                // The paragraph around it draws it. It can still have the view that it had before.
                || (*node).parent.as_ref().is_some_and(|parent| parent.paragraph.is_some())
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
            self.flush_frame(&touched);
            true
        };

        let hooks = self.hooks;
        if let Some(cb) = hooks.on_motion_end {
            for c in &completions {
                // The commit above and each of these calls can free a node.
                if self.nodes.contains(&c.node) && !(*c.node).removed {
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

    /// Gives the host what a frame changed in `touched`, when no layout and no restyle is needed for it.
    // A function of its own: a frame that changes nothing does not pay for what this one keeps on the stack.
    #[inline(never)]
    unsafe fn flush_frame(&mut self, touched: &[*mut Node]) {
        for &node in touched {
            let d = (*node).dirty;
            if d == 0 {
                continue;
            }
            if (d & DIRTY_TRANSFORM) != 0 {
                self.apply_view_transform(node, false);
            }
            if d & DIRTY_VISUAL != 0 {
                self.update_paint(node, false);
            }
            if (d & DIRTY_TEXT) != 0 && (*node).effective_view_kind() == VIEW_KIND_TEXT {
                let insets = self.text_insets(node);
                let meta = self.text_meta(&*node, insets);
                // A text that waits with other words is hidden: the commit that shows it sends them.
                if (*node).applied.text_meta != Some(meta) {
                    // Neither the text nor its size changes here, so its lines stay.
                    let unbroken = (*node).applied.unbroken;
                    self.send_text(node, meta, unbroken);
                }
            }
            (*node).dirty &= !(DIRTY_TRANSFORM | DIRTY_VISUAL | DIRTY_TEXT);
        }
    }
}
