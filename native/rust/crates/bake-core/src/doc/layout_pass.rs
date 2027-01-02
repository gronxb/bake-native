//! Run the layout passes with disjoint borrows of Taffy and the host measurer.
use super::*;
impl DocCore {
    pub(super) unsafe fn run_layout(&mut self, host: &mut impl NativeHostConfig, w: f32, h: f32) {
        let dpr = if self.dpr > 0.0 && self.dpr.is_finite() { self.dpr } else { 1.0 };
        let text_items = std::cell::RefCell::new(Vec::new());
        self.layout.set_env(crate::layout::LayoutEnv {
            hooks: self.hooks,
            styled_font_metrics: self.styled_font_metrics,
            dpr: self.dpr,
            external_header: self.external_header,
            external_tabbar: self.external_tabbar,
            switch_size: self.switch_size.known(),
            fonts: self.fonts.clone(),
        });

        // The widths beside containers are asked for after the layout, which has measured them. On a long page the cache
        // would have forgotten the first ones by then.
        if self.css.has_container_queries() {
            self.text_cache.keep_all();
        }
        // Release the cache borrow between passes so queries can restyle the document.
        for pass in 0..5 {
            {
                let host = &mut *host;
                let mut metrics = measurement::Measurement {
                    hooks: self.hooks, run_advances: self.run_advances, word_advances: self.word_advances, host,
                    cache: &mut self.text_cache, dpr,
                    char_advances: self.char_advances, fonts: &self.fonts, signs: &mut self.signs,
                    kerning: &mut self.kerning,
                };
                let layout = &mut self.layout;
                let clamps = {
                    let mut measure = text_measure::measurer(
                        &mut metrics, self.styled_measure, self.styled_font_metrics, &text_items,
                    );
                    let clamps = Self::prepare_layout_limits(
                        layout, self.root, &self.overlays, w, h, &mut measure, pass == 0,
                    );
                    Self::layout_pass(layout, self.root, &self.overlays, w, h, &mut measure);
                    clamps
                };
                let mut changed = false;
                for node in clamps {
                    changed |= line_clamp::share_lines(
                        layout, &*node, (*node).computed.number_of_lines,
                        &mut |n| text_measure::single_line_height(&mut metrics, self.styled_font_metrics, n),
                    );
                }
                if changed {
                    let mut measure = text_measure::measurer(
                        &mut metrics, self.styled_measure, self.styled_font_metrics, &text_items,
                    );
                    Self::layout_pass(layout, self.root, &self.overlays, w, h, &mut measure);
                }
            }
            let containers_changed = self.resolve_container_queries(host, w, h);
            let anchors_changed = self.resolve_anchor_insets(w, h);
            if !containers_changed && !anchors_changed {
                break;
            }
        }

        // Place the text of each measured flex container once.
        let mut items = std::mem::take(&mut *text_items.borrow_mut());
        items.sort_unstable();
        items.dedup();
        let mut metrics = measurement::Measurement {
            hooks: self.hooks, run_advances: self.run_advances, word_advances: self.word_advances, host,
            cache: &mut self.text_cache, dpr,
            char_advances: self.char_advances, fonts: &self.fonts, signs: &mut self.signs,
            kerning: &mut self.kerning,
        };
        let mut measure = text_measure::measurer(
            &mut metrics,
            self.styled_measure,
            self.styled_font_metrics,
            &text_items,
        );
        for n in items {
            (*n).text_item_insets = Self::text_item_insets(&self.layout, n, &mut measure);
        }
        drop(measure);
        self.text_cache.let_go();
        self.text_widths.end_commit();
        self.layout_runs = self.layout.runs;
    }

    // Keep the entire Taffy solver independent of H. Only a leaf requesting an
    // intrinsic measurement calls the borrowed measurer. It still owns the concrete
    // host borrow and calls NativeHostConfig statically on cache misses.
    #[inline(never)]
    unsafe fn layout_pass(
        layout: &mut TaffyLayout,
        root: *mut Node,
        overlays: &OverlayStack,
        w: f32,
        h: f32,
        measure: &mut dyn FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    ) {
        let root_id = (*root).layout_id;
        let Some(viewport) = overlays.modal_viewport() else {
            layout.compute(root_id, w, h, measure);
            return;
        };

        let mut layers = Vec::new();
        let mut parents = Vec::new();
        for entry in &overlays.entries {
            let node = entry.node;
            if !entry.in_window || node.is_null() || (*node).removed {
                continue;
            }
            layers.push(node);
            let parent = (*node).parent;
            if !parent.is_null() && !(*parent).removed && !parents.contains(&parent) {
                parents.push(parent);
            }
            layout.detach_from_parent((*node).layout_id);
        }
        layout.compute(root_id, w, h, &mut *measure);
        let (mw, mh) = viewport.size;
        for node in layers {
            layout.compute_overlay((*node).layout_id, mw, mh, &mut *measure);
        }
        for parent in parents {
            layout.set_children((*parent).layout_id, &ordered_child_lids(parent).0);
        }
    }

    pub(super) unsafe fn sync_layout_box(
        &mut self,
        node: *mut Node,
        dirty_children: bool,
        eff_w: f32,
        eff_h: f32,
    ) {
        if (*node).page_box().is_some() {
            return;
        }
        let paragraph = inline_text::is_paragraph(&*node);
        let changed = paragraph != (*node).paragraph.as_ref().is_some_and(|p| !p.plain);
        if paragraph {
            let marks = paragraph_marks(node);
            let other_text = marks & OTHER_TEXT != 0
                || (*node).paragraph.as_ref().is_some_and(|p| p.joined_word_is_stale(node));
            // A part that is hidden has no marks here, but can make this a paragraph. The host has nothing of a new one.
            if changed || other_text || marks & DIRTY_LAYOUT != 0 {
                let state = (*node).paragraph.get_or_insert_with(Box::default);
                (state.refresh, state.plain) = (true, false);
                // A new layout alone gives the host other places, which `place_paragraph` compares.
                (*node).dirty |= if other_text { DIRTY_TEXT | DIRTY_LAYOUT } else { DIRTY_LAYOUT };
                // When the whole page restyles, each text is laid out again. One that is the same is as wide as before.
                if changed || other_text || !holds_only_texts(node) {
                    self.forget_widths_around(node, false);
                }
                self.layout.lay_out_again((*node).layout_id);
                self.layout_state.invalidate();
            }
        } else if changed {
            (*node).paragraph = None;
            // The host still has the paragraph's inline items: draw the node again in full.
            if std::mem::take(&mut (*node).inline_items) != 0 {
                (*node).applied.visual = None;
            }
            (*node).dirty |= DIRTY_TEXT | DIRTY_LAYOUT;
            self.layout_state.invalidate();
        } else if (*node).dirty & (DIRTY_TEXT | DIRTY_LAYOUT) != 0 {
            narrow_text::refresh(node);
        }
        // Flex and grid order depends on each child's computed style.
        let children_relaid = (*node)
            .children
            .iter()
            .any(|&c| ((*c).dirty & DIRTY_LAYOUT) != 0);
        let is_ordered_container = matches!(
            (*node).computed.display,
            DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID
        );
        if changed || dirty_children
            || ((((*node).dirty & DIRTY_LAYOUT) != 0 || children_relaid)
                && ((*node).layout_reordered
                    || (is_ordered_container && (*node).children.iter().any(|&c| (*c).computed.order != 0))))
        {
            let (child_lids, reordered) =
                if paragraph { (Vec::new(), false) } else { ordered_child_lids(node) };
            (*node).layout_reordered = reordered;
            self.layout.set_children((*node).layout_id, &child_lids);
        }
        if ((*node).dirty & DIRTY_LAYOUT) != 0 || children_relaid {
            let mut computed_for_layout = (*node).computed;
            self.keyboard.layout(node, &mut computed_for_layout, eff_h);
            // `auto` is the platform's own size for a switch, as a browser's theme sets it for a
            // checkbox: a definite size, so a column does not stretch the box around the control.
            if let Some(ctrl) = (*node).control.as_ref().filter(|c| c.kind == ControlKind::Toggle) {
                let size = ctrl.intrinsic_size((*node).computed.inherited.font_size, self.switch_size.get());
                if let Some((w, h)) = size {
                    let or_own = |dim: Dim, own: f32| if dim == Dim::Auto { Dim::Point(own) } else { dim };
                    computed_for_layout.width = or_own(computed_for_layout.width, w);
                    computed_for_layout.height = or_own(computed_for_layout.height, h);
                }
            }
            let natural = match (*node).kind {
                Tag::Image => (*node).image_natural_size,
                Tag::Svg => (*node).custom.as_ref().and_then(|c| c.intrinsic_size),
                _ => None,
            };
            let natural = natural.filter(|&(w, h)| w > 0.0 && h > 0.0).map(|(w, h)| w / h);
            if let Some(ratio) = computed_for_layout.aspect_ratio.used(natural) {
                computed_for_layout.aspect_ratio = AspectRatio::Fixed(ratio);
            }
            // A bar hosted outside the page has no layout box. Measuring just its
            // height as zero still lets flex stretch it to the viewport width.
            if (self.external_header && (*node).is_custom(crate::custom_view::CUSTOM_TYPE_HEADER))
                || (self.external_tabbar && (*node).is_custom(crate::custom_view::CUSTOM_TYPE_TABBAR))
            {
                computed_for_layout.display = DISPLAY_NONE;
            }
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
            // In masonry mode with multiple columns, each slot receives the exact column width
            // `calc((100% - (cols - 1) * columnGap) / cols)` so images and wrapped text measure
            // at the true column width on the first pass.
            if !(*node).parent.is_null()
                && (*(*node).parent).effective_view_kind() == VIEW_KIND_LIST
            {
                computed_for_layout.flex_shrink = Some(0.0);
                let parent_flags = (*(*node).parent).computed.list_flags;
                let cols = crate::style_keys::list_flags_columns(parent_flags);
                if crate::style_keys::list_flags_is_masonry(parent_flags) && cols > 1 {
                    let style = &(*(*node).parent).computed;
                    let col_gap = style.column_gap.or(style.gap).unwrap_or(0.0).max(0.0);
                    let pct = 100.0 / cols as f32;
                    let px = -((cols - 1) as f32 * col_gap) / cols as f32;
                    computed_for_layout.width = if crate::list_place::slot_spans(&*(*node).parent, &*node) {
                        Dim::Percent(100.0)
                    } else {
                        Dim::Calc(px, pct)
                    };
                }
            }
            let is_top_layer = self.overlays.is_open(node);
            self.layout.set_style(
                (*node).layout_id,
                &computed_for_layout,
                (*node).css_computed.as_deref(),
                (*node).is_root,
                is_top_layer,
                eff_w,
                eff_h,
            );
        }
    }
}

/// The host gets another text when a part of the paragraph has one of these.
const OTHER_TEXT: u16 = DIRTY_TEXT | DIRTY_CHILDREN;

/// The marks of a paragraph and its parts. A part with parts of its own is a paragraph too, and has their marks by now.
/// A hidden part is not in the text, and keeps its marks until it shows. Its new `display` marks the node around it.
unsafe fn paragraph_marks(node: *const Node) -> u16 {
    let shown = (*node).children.iter().filter(|&&part| (*part).computed.display != DISPLAY_NONE);
    shown.fold((*node).dirty, |marks, &part| marks | (*part).dirty)
}

unsafe fn holds_only_texts(node: *const Node) -> bool {
    (*node).children.iter().all(|&part| (*part).kind == Tag::Text && holds_only_texts(part))
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;

    /// The children of a box are written to the layout once when its last `order` goes. A new layout
    /// writes nothing after that, and nothing in a box that never had an `order`.
    #[test]
    fn the_last_order_that_goes_writes_the_children_once() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let mut boxes = vec![];
            for _ in 0..2 {
                let around = doc.create_baked_node(Tag::View);
                doc.insert_node(root, around, null_mut());
                for _ in 0..3 {
                    let child = doc.create_baked_node(Tag::View);
                    doc.insert_node(around, child, null_mut());
                    boxes.push(child);
                }
            }
            for &node in &boxes { doc.set_attr(node, "style", Some("height:40px;flex-shrink:0")); }
            doc.commit(300., 400.);
            let mut writes = |node: *mut Node, style: &str| {
                doc.layout.child_writes = 0;
                let runs = doc.layout.runs;
                doc.set_attr(node, "style", Some(style));
                doc.commit(300., 400.);
                assert!(doc.layout.runs > runs, "{style}: a new layout");
                (doc.layout.child_writes, doc.node_rect(boxes[0]).y)
            };
            assert_eq!(writes(boxes[3], "height:50px;flex-shrink:0"), (0, 0.), "never an order");
            assert_eq!(writes(boxes[0], "height:40px;flex-shrink:0;order:2"), (1, 80.), "an order comes");
            assert_eq!(writes(boxes[3], "height:60px;flex-shrink:0"), (0, 80.), "beside a box with an order");
            assert_eq!(writes(boxes[0], "height:40px;flex-shrink:0"), (1, 0.), "the last order goes");
            for height in [50, 60] {
                let style = format!("height:{height}px;flex-shrink:0");
                assert_eq!(writes(boxes[0], &style), (0, 0.), "a later commit");
            }
        }
    }
}
