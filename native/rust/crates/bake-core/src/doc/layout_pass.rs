//! Run the layout passes with disjoint borrows of Taffy and the host measurer.
use super::*;
impl<H: NativeHostConfig> Doc<H> {
    pub(super) unsafe fn run_layout(&mut self, w: f32, h: f32) {
        let root = self.root;
        let host = self.host.callbacks();
        let dpr = if self.dpr > 0.0 && self.dpr.is_finite() {
            self.dpr
        } else {
            1.0
        };
        let root_lid = (*root).layout_id;
        let text_items = std::cell::RefCell::new(Vec::new());

        let styled = self.styled_measure;
        let fonts = self.styled_font_metrics;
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
        {
            let mut measure_node = text_measure::measurer(
                measurement::Measurement {
                    host: &mut self.host,
                    cache: &mut self.text_cache,
                    dpr,
                },
                styled,
                fonts,
                &text_items,
            );
            Self::resolve_intrinsic_limits(
                &mut self.layout,
                root,
                &self.overlays,
                w,
                h,
                &mut measure_node,
            );
        }
        let mut anchor_passes = 0;
        loop {
            let viewport = self.modal_viewport();
            {
                let mut measure_node = text_measure::measurer(
                    measurement::Measurement {
                        host: &mut self.host,
                        cache: &mut self.text_cache,
                        dpr,
                    },
                    styled,
                    fonts,
                    &text_items,
                );
                if let Some((mw, mh)) = viewport {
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
        let mut measure_node = text_measure::measurer(
            measurement::Measurement {
                host: &mut self.host,
                cache: &mut self.text_cache,
                dpr,
            },
            styled,
            fonts,
            &text_items,
        );
        for n in items {
            (*n).text_item_insets = Self::text_item_insets(&self.layout, n, &mut measure_node);
        }
        Self::layout_list_markers(&self.layout, root, &mut measure_node);
        self.layout_runs = self.layout.runs;
    }

    pub(super) unsafe fn sync_layout_box(
        &mut self,
        node: *mut Node,
        dirty_children: bool,
        eff_w: f32,
        eff_h: f32,
    ) {
        // After the children: whether this box lays out its children as one line of text runs
        // (InlineRole::Paragraph) depends on their computed display, and flex/grid `order`
        // depends on each child's computed `order`.
        let children_relaid = (*node)
            .children
            .iter()
            .any(|&c| ((*c).dirty & DIRTY_LAYOUT) != 0);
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
            (*node).line_box = crate::layout::line_inline_box(
                node,
                self.host.callbacks(),
                self.styled_font_metrics,
            );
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
