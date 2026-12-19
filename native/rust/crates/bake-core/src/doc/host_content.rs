//! Content applied after geometry and paint have settled for a live view.
use super::*;

impl<H: NativeHostConfig> Doc<H> {
    pub(super) unsafe fn update_balanced_text(
        &mut self,
        node: *mut Node,
        vk: u32,
        my_frame: Frame,
        dirty: &mut u16,
    ) {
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
                    balance_text_lines(s, avail_w, mode, |line| {
                        let extra_w = if letter_spacing.abs() > 0.001 {
                            (line.chars().count() as f32) * letter_spacing
                        } else {
                            0.0
                        };
                        if self.measurement().available() {
                            let (out_w, _) = self.measurement().measure(
                                Some(&*node),
                                line,
                                font_size,
                                weight,
                                1,
                                f32::INFINITY,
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
                *dirty |= DIRTY_TEXT;
            }
        } else if (*node).balanced_text.is_some() {
            (*node).balanced_text = None;
            *dirty |= DIRTY_TEXT;
        }
    }

    pub(super) unsafe fn apply_content(
        &mut self,
        node: *mut Node,
        vk: u32,
        dirty: u16,
        my_in_scroll: Frame,
        stats: &mut CommitStats,
    ) {
        let view = (*node).view;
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
                        present(
                            self.host.callbacks().ctx,
                            view,
                            frame.width,
                            frame.height,
                            frame.rgba.as_ptr(),
                        );
                        (*node).applied.custom_payload_applied = true;
                        stats.host_calls += 1;
                    }
                }
                let need_floats = custom.floats.is_some()
                    && ((dirty & DIRTY_CUSTOM) != 0
                        || !(*node).applied.custom_floats_applied
                        || (*node).applied.chart_color != Some(color));
                // The native API replaces the whole custom state. The callback
                // ABI has independent patches for floats and text.
                let separate = self.host.legacy().is_some();
                if separate && need_floats {
                    if self.host.supports(|h| h.set_custom_floats.is_some()) {
                        let pts = custom.floats.as_deref().unwrap_or(&[]);
                        self.host.set_custom(
                            H::view_from_raw(view),
                            &host_values::custom(custom.type_id, None, Some(pts), color),
                        );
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
                if !separate && (need_payload || need_floats) {
                    let payload = host_values::custom(
                        custom.type_id,
                        custom.styled_svg.as_deref().or(custom.payload.as_deref()),
                        custom.floats.as_deref(),
                        if vk == VIEW_KIND_SVG {
                            payload_arg
                        } else {
                            color
                        },
                    );
                    self.host.set_custom(H::view_from_raw(view), &payload);
                    if need_floats {
                        (*node).applied.chart_color = Some(color);
                        (*node).applied.custom_floats_applied = true;
                    }
                    if need_payload {
                        (*node).applied.payload_arg = Some(payload_arg);
                        (*node).applied.custom_payload_applied = true;
                    }
                    stats.host_calls += 1;
                } else if need_payload {
                    if self.host.supports(|h| h.set_custom_payload.is_some()) {
                        let s = custom
                            .styled_svg
                            .as_deref()
                            .or(custom.payload.as_deref())
                            .unwrap_or("");
                        self.host.set_custom(
                            H::view_from_raw(view),
                            &bake_host::CustomPayload {
                                custom_type_id: payload_arg,
                                utf8_ptr: s.as_ptr(),
                                utf8_len: s.len(),
                                ..Default::default()
                            },
                        );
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
            let insets = if select_label.is_some() {
                self.select_label_insets(node)
            } else {
                insets
            };
            let meta = build_applied_text_meta(&*node, insets);
            let label_dirty = if select_label.is_some() {
                DIRTY_CUSTOM | DIRTY_CONTROL
            } else {
                0
            };
            let need_text = (dirty & (DIRTY_TEXT | label_dirty)) != 0
                || !(*node).applied.text_applied
                || (*node).applied.text_meta != Some(meta);
            if need_text {
                if self.host.supports(|h| h.set_text.is_some()) {
                    let balanced = if select_label.is_none() {
                        (*node).balanced_text.as_deref()
                    } else {
                        None
                    };
                    if let Some(bal) = balanced {
                        self.host
                            .apply_text(view, bal, text_measure::family(&*node), meta);
                    } else {
                        let raw = select_label
                            .as_deref()
                            .or((*node).text.as_deref())
                            .unwrap_or("");
                        let s =
                            text_breaks::format_host_display_text(&*node, raw, meta.text_transform);
                        self.host
                            .apply_text(view, &s, text_measure::family(&*node), meta);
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
                if self.host.supports(|h| h.set_text.is_some()) {
                    self.host
                        .apply_text(view, "", text_measure::family(&*node), meta);
                    stats.host_calls += 1;
                }
                (*node).applied.text_meta = Some(meta);
            }
        }

        // Image
        if vk == VIEW_KIND_IMAGE {
            if let Some(src) = (*node).image_src.as_deref() {
                let below_fold = self.viewport_h > 0.0 && my_in_scroll.y >= self.viewport_h * 1.35;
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
                    if self.host.supports(|h| h.set_image.is_some()) {
                        self.host
                            .set_image(H::view_from_raw(view), &host_values::image(src, spec));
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
                if self.host.supports(|h| h.set_control.is_some()) {
                    self.host.apply_control(view, ctrl);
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
                if self.host.supports(|h| h.set_list_config.is_some()) {
                    self.host.set_list_config(
                        H::view_from_raw(view),
                        &bake_host::ListConfig {
                            item_count: cfg.0,
                            item_height: cfg.1,
                            horizontal: cfg.2.into(),
                            flags: cfg.3,
                        },
                    );
                    stats.host_calls += 1;
                }
                (*node).applied.list_config = Some(cfg);
            }
        }
    }
}
