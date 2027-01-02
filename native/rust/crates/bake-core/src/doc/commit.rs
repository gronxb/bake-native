use super::stylesheets::Texts;
use super::*;
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

impl DocCore {
    unsafe fn prepare_commit(&mut self, w: f32, h: f32, stats: &mut CommitStats) -> bool {
        // A host can also write `dpr` alone, as the desktop host does when its window goes to another screen.
        if let Some(old_pixel) = self.layout.set_scale(self.dpr) {
            self.drop_old_scale(old_pixel);
            self.clear_measurements();
            self.css.set_environment(w, h, self.dark_mode, self.dpr);
            self.mark_all_dirty(Texts::Send);
        }
        if self.layout_state.viewport_changed(w, h) {
            self.layout_state.invalidate();
            self.page_background_changed(page_background::Change::Viewport);
            (*self.root).dirty |= DIRTY_LAYOUT;
            if self.css.set_environment(w, h, self.dark_mode, self.dpr) {
                self.mark_all_dirty(Texts::Compare);
            }
        } else if !self.layout_dirty()
            && (*self.root).dirty == 0
            && self.overlays.pending_focus.is_none()
            && self.scroll_wishes.is_empty()
            && self.refresh_writes.is_empty()
        {
            return false;
        }

        self.css.ensure_resolver();
        if let Some(vp) = self.overlays.modal_viewport() {
            if self.overlays.has_modal() {
                self.css.ensure_modal_resolver(vp.size, vp.insets);
            }
        }

        self.restyle_commit(w, h, stats);
        // Focus order depends on computed visibility, including newly mounted
        // descendants. Resolve both endpoints before the single layout and paint.
        if self.resolve_overlay_focus() {
            self.restyle_commit(w, h, stats);
        }
        true
    }

    unsafe fn restyle_commit(&mut self, w: f32, h: f32, stats: &mut CommitStats) {
        // Selector invalidation: restyle what a changed element's selectors reach beyond it.
        self.invalidate_selectors();

        // 2. Recompute computed styles (fast direct path or bake-css cascade + inline override)
        //    and sync changed styles/children to Taffy.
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
            stats,
        );
        self.end_renames();
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub unsafe fn commit(&mut self, w: f32, h: f32) -> CommitStats {
        let _committing = committing::Committing::enter(std::ptr::from_mut(self).cast_const().cast());
        self.viewport_w = w;
        self.viewport_h = h;

        // 1. Drain release queue
        self.drain_release_queue();

        let mut stats = CommitStats::default();
        // Without a change for a commit, new words in a fixed box can still have changed names. A name that only a commit
        // can tell marks its element, and this is that commit.
        if !self.prepare_commit(w, h, &mut stats)
            && (!self.send_names() || !self.prepare_commit(w, h, &mut stats))
        {
            if self.host.has_pending_commit() {
                self.host.on_commit_end();
            }
            return stats;
        }
        if self.blur_hidden_focus() {
            self.restyle_commit(w, h, &mut stats);
        }
        let root = self.root;

        // 3. Run Taffy layout ONLY if layout_dirty or viewport changed
        //    (fixed-box `<Text>` updates skip this completely -> layout_ms = 0.0).
        let laid_out = self.layout_dirty();
        let field = if laid_out { self.field_in_view() } else { None };
        if laid_out {
            #[cfg(not(target_arch = "wasm32"))]
            let t0 = Instant::now();
            self.core.run_layout(&mut self.host, w, h);
            // Container queries may have regenerated content in any layout pass.
            for leaf in std::mem::take(&mut self.retired_pseudos) {
                self.detach_view(leaf);
                self.detach_subtree(leaf);
            }
            #[cfg(not(target_arch = "wasm32"))]
            {
                stats.layout_ms = t0.elapsed().as_secs_f64() * 1000.0;
            }
            self.layout_state.finish(w, h);
        }
        // After each restyle, also those of a container query in the layout: what names another element has its last words.
        self.mark_named_by_others();
        if laid_out {
            // 4. Walk tree to apply frames, visuals, transforms, text, custom views, controls,
            //    sticky constraints, a11y, background images, handlers, and bottom-up attachments.
            self.apply_tree(
                root,
                true,
                (0.0, 0.0),
                (0.0, 0.0),
                Frame { x: 0.0, y: 0.0, w, h },
                &mut stats,
            );
            // After `apply_tree`: the views have their new heights.
            if let Some(field) = field {
                self.keep_in_view(field);
            }
        } else if (*root).dirty != 0 {
            self.apply_tree(
                root,
                false,
                (0.0, 0.0),
                (0.0, 0.0),
                Frame { x: 0.0, y: 0.0, w, h },
                &mut stats,
            );
        }

        self.settle_scroll_wishes();
        self.tell_refresh();
        self.tell_scroll_moves();
        self.finish_parked(&mut stats);
        self.sync_host_focus();
        self.host.on_commit_end();
        stats
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::{HostCall, MockHostConfig};
    use std::ptr::null_mut;

    #[test]
    fn pending_focus_alone_can_wake_a_clean_tree() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "tabindex", Some("0"));
            doc.insert_node(doc.root, node, null_mut());
            doc.commit(320., 400.);
            doc.overlays.pending_focus = Some(node);
            doc.commit(320., 400.);
            assert_eq!(doc.input.focused, node);
            assert_eq!((*node).dirty, 0);

            doc.host.calls.clear();
            doc.overlays.pending_focus = Some(node);
            assert_eq!(doc.commit(320., 400.).nodes_visited, 0);
            assert_eq!(doc.host.calls, [HostCall::OnCommitEnd]);

            // An unchanged target must not double the dirty-path traversal.
            mark_dirty(node, DIRTY_STYLE);
            doc.overlays.pending_focus = Some(node);
            assert_eq!(doc.commit(320., 400.).nodes_visited, 2);

            doc.remove_node(doc.root, node);
            assert!(doc.input.host_focused.is_null());
        }
    }
}
