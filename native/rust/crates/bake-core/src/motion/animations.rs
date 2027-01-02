//! Animation attachment, iteration, completion, and restoration of underlying styles.
use super::*;

/// The style-binary format includes base opacity, transform and background in
/// synthetic endpoints. Discard unowned values in the runtime copy only.
fn runtime_frames(
    spec: &AnimationSpec,
    resolver: Option<&bake_css::StyleResolver>,
) -> (Vec<KeyframeValues>, [bool; 4]) {
    let mut frames = spec.frames.clone();
    frames.sort_by(|a, b| a.offset.total_cmp(&b.offset));
    let Some(resolver) = resolver else {
        return (frames, [false; 4]);
    };
    let mut opacity = false;
    let mut background = false;
    let mut transforms = [false; 4];
    for property in resolver.keyframe_properties(&spec.name) {
        opacity |= property.eq_ignore_ascii_case("opacity");
        background |=
            property.eq_ignore_ascii_case("background") || property.eq_ignore_ascii_case("background-color");
        for (slot, name) in transforms.iter_mut().zip(super::properties::TRANSFORMS) {
            *slot |= property.eq_ignore_ascii_case(name);
        }
        transforms[3] |= property.eq_ignore_ascii_case("-webkit-transform");
    }
    for frame in &mut frames {
        if !opacity {
            frame.opacity = None;
        }
        if !background {
            frame.background_color = None;
        }
        if !transforms.contains(&true) {
            frame.transform = None;
        }
    }
    (frames, transforms)
}

impl MotionEngine {
    // Keep a node's animations contiguous in declaration order. Restyling one
    // row should not scan every other row once for each transitioning property.
    fn animation_range(&self, node: *const Node) -> std::ops::Range<usize> {
        let start = self.animations.partition_point(|a| a.node.cast_const() < node);
        let count = self.animations[start..].partition_point(|a| std::ptr::eq(a.node, node));
        start..start + count
    }

    pub(super) fn animations_for(&self, node: *const Node) -> &[ActiveAnimation] {
        &self.animations[self.animation_range(node)]
    }

    /// Synchronize a node's running CSS `@keyframes` animations with its resolved `AnimationSpec` list.
    pub fn sync_animations(&mut self, node: *mut Node, specs: &[AnimationSpec]) {
        self.sync_css_animations(node, specs, None)
    }

    pub(crate) fn sync_css_animations(
        &mut self,
        node: *mut Node,
        specs: &[AnimationSpec],
        resolver: Option<&bake_css::StyleResolver>,
    ) {
        // Remove animations on this node whose names are no longer present
        let mut range = self.animation_range(node);
        for index in range.clone().rev() {
            let anim = &self.animations[index];
            if !specs
                .iter()
                .any(|s| s.name == anim.name && s.duration > 0. && !s.frames.is_empty())
            {
                self.animations.remove(index);
                range.end -= 1;
            }
        }
        // Clear completed markers for animations no longer attached (so re-adding plays again)
        self.completed_animations.retain(|c| {
            if c.node != node {
                return true;
            }
            specs
                .iter()
                .any(|s| s.name == c.name && s.duration > 0.0 && !s.frames.is_empty())
        });

        // Start any newly attached animations (preserving already-running ones' start_ms)
        for (spec_order, spec) in specs.iter().enumerate() {
            if spec.name == "none" || spec.duration <= 0.0 || spec.frames.is_empty() {
                continue;
            }
            if let Some(completed) = self
                .completed_animations
                .iter_mut()
                .find(|c| c.node == node && c.name == spec.name)
            {
                completed.spec_order = spec_order;
                let retain_fill =
                    spec.fill.eq_ignore_ascii_case("forwards") || spec.fill.eq_ignore_ascii_case("both");
                if retain_fill {
                    let (frames, transform_channels) = runtime_frames(spec, resolver);
                    completed.fill = Some(CompletedFill {
                        transform_channels,
                        frames,
                        progress: animation_end_progress(spec.iterations, &spec.direction),
                        easing: Easing::from_css(spec.timing),
                    });
                } else {
                    completed.fill = None;
                }
                continue;
            }
            if let Some(existing) = self.animations[range.clone()]
                .iter_mut()
                .find(|a| a.name == spec.name)
            {
                existing.spec_order = spec_order;
                existing.duration_ms = spec.duration;
                existing.delay_ms = spec.delay;
                existing.easing = Easing::from_css(spec.timing);
                existing.iterations = spec.iterations;
                existing.direction.clone_from(&spec.direction);
                existing.fill.clone_from(&spec.fill);
                let (frames, transform_channels) = runtime_frames(spec, resolver);
                existing.frames = frames;
                existing.transform_channels = transform_channels;
            } else {
                let (frames, transform_channels) = runtime_frames(spec, resolver);
                self.animations.insert(
                    range.end,
                    ActiveAnimation {
                        node,
                        name: spec.name.clone(),
                        spec_order,
                        start_ms: f64::NAN,
                        duration_ms: spec.duration,
                        delay_ms: spec.delay,
                        easing: Easing::from_css(spec.timing),
                        iterations: spec.iterations,
                        direction: spec.direction.clone(),
                        fill: spec.fill.clone(),
                        sampled_progress: None,
                        transform_channels,
                        frames,
                    },
                );
                range.end += 1;
            }
        }
    }

    pub(crate) fn keyframe_sets(&self, node: *mut Node, sets: fn(&KeyframeValues) -> bool) -> bool {
        self.animations_for(node)
            .iter()
            .any(|a| a.frames.iter().any(sets))
            || self
                .completed_animations
                .iter()
                .any(|a| a.node == node && a.fill.as_ref().is_some_and(|fill| fill.frames.iter().any(sets)))
    }

    /// A restyle can happen between display ticks. Keep the last sampled channels
    /// visible while allowing changes to every other property through.
    pub(crate) fn hold_running_samples(
        &self,
        node: *mut Node,
        old: &crate::style::StyleComputed,
        new: &mut crate::style::StyleComputed,
    ) {
        for anim in self.animations_for(node).iter().filter(|a| !a.start_ms.is_nan()) {
            if self.now_ms < anim.start_ms + anim.delay_ms
                && !matches!(anim.fill.as_str(), "both" | "backwards")
            {
                continue;
            }
            for f in &anim.frames {
                if f.opacity.is_some() {
                    new.opacity = old.opacity
                }
                if f.transform.is_some() {
                    new.transform = old.transform;
                    new.has_transform = old.has_transform
                }
                if f.background_color.is_some() {
                    new.background_color = old.background_color
                }
                if f.color.is_some() {
                    new.inherited.color = old.inherited.color
                }
                if f.height.is_some() {
                    new.height = old.height
                }
            }
        }
    }
    pub(super) unsafe fn tick_animations(&mut self, now_ms: f64, completions: &mut Vec<MotionCompletion>) {
        // 3. CSS `@keyframes` animations (including repeating / infinite)
        let mut remaining_anims = Vec::with_capacity(self.animations.len());
        let mut finished_non_fill: Vec<(*mut Node, bool, bool, bool)> = Vec::new();
        let mut forwards_transform_nodes: Vec<*mut Node> = Vec::new();
        let mut forwards_opacity_nodes: Vec<*mut Node> = Vec::new();
        let mut forwards_color_nodes: Vec<*mut Node> = Vec::new();

        for mut anim in self.animations.drain(..) {
            if anim.node.is_null() || (*anim.node).removed || anim.frames.is_empty() {
                continue;
            }
            if anim.start_ms.is_nan() {
                anim.start_ms = now_ms;
            }
            let elapsed = now_ms - (anim.start_ms + anim.delay_ms);
            if elapsed < 0.0 {
                if anim.fill == "backwards" || anim.fill == "both" {
                    let p0 = if anim.direction == "reverse" || anim.direction == "alternate-reverse" {
                        1.0
                    } else {
                        0.0
                    };
                    anim.sampled_progress = Some(p0);
                    sample_keyframes(&mut *anim.node, &anim.frames, p0, anim.easing);
                }
                remaining_anims.push(anim);
                continue;
            }

            let infinite = anim.iterations < 0.0;
            let total_iters = if anim.duration_ms <= 0.0 {
                if infinite { 0.0 } else { anim.iterations.max(1.0) }
            } else {
                elapsed / anim.duration_ms
            };
            let finished = !infinite && total_iters >= anim.iterations;

            let (iter_idx, raw_p) = if finished {
                if anim.iterations <= 0.0 {
                    (0u64, 0.0f64)
                } else {
                    let idx = (anim.iterations.ceil() as u64).saturating_sub(1);
                    let frac = anim.iterations.fract();
                    (idx, if frac == 0.0 { 1.0 } else { frac })
                }
            } else {
                (
                    total_iters.floor().max(0.0) as u64,
                    total_iters.fract().clamp(0.0, 1.0),
                )
            };

            let p = match anim.direction.as_str() {
                "reverse" => 1.0 - raw_p,
                "alternate" => {
                    if iter_idx % 2 == 1 {
                        1.0 - raw_p
                    } else {
                        raw_p
                    }
                }
                "alternate-reverse" => {
                    if iter_idx % 2 == 0 {
                        1.0 - raw_p
                    } else {
                        raw_p
                    }
                }
                _ => raw_p,
            };

            anim.sampled_progress = Some(p);
            if finished {
                let retain_fill =
                    anim.fill.eq_ignore_ascii_case("forwards") || anim.fill.eq_ignore_ascii_case("both");
                let animates_transform = anim.frames.iter().any(|f| f.transform.is_some());
                let animates_opacity = anim.frames.iter().any(|f| f.opacity.is_some());
                let animates_color = anim.frames.iter().any(|f| f.color.is_some());
                let completed_fill = if retain_fill {
                    sample_keyframes(&mut *anim.node, &anim.frames, p, anim.easing);
                    if animates_transform {
                        forwards_transform_nodes.push(anim.node);
                    }
                    if animates_opacity {
                        forwards_opacity_nodes.push(anim.node);
                    }
                    if animates_color {
                        forwards_color_nodes.push(anim.node);
                    }
                    Some(CompletedFill {
                        frames: anim.frames,
                        transform_channels: anim.transform_channels,
                        progress: p,
                        easing: anim.easing,
                    })
                } else {
                    if animates_transform || animates_opacity || animates_color {
                        finished_non_fill.push((
                            anim.node,
                            animates_transform,
                            animates_opacity,
                            animates_color,
                        ));
                    }
                    None
                };
                self.completed_animations.push(CompletedAnimation {
                    node: anim.node,
                    name: anim.name.clone(),
                    spec_order: anim.spec_order,
                    fill: completed_fill,
                });
                completions.push(MotionCompletion {
                    node: anim.node,
                    is_animation: true,
                    name: anim.name,
                    elapsed_ms: anim.duration_ms * anim.iterations.max(0.0),
                });
            } else {
                sample_keyframes(&mut *anim.node, &anim.frames, p, anim.easing);
                remaining_anims.push(anim);
            }
        }
        self.animations = remaining_anims;

        // Restore non-animated CSS transform / opacity / color for finite animations that ended
        // without `forwards` / `both` fill mode so enter animations never leave stale values behind.
        for (node_ptr, restore_transform, restore_opacity, restore_color) in finished_non_fill {
            if node_ptr.is_null() || (*node_ptr).removed {
                continue;
            }
            let node = &mut *node_ptr;
            node.computed.animates_transform &= !restore_transform || self.animates_transform(node_ptr);
            if restore_transform
                && !self.is_transform_animated(node_ptr)
                && !forwards_transform_nodes.contains(&node_ptr)
            {
                if let Some(dt) = node.direct_transform {
                    node.computed.transform = dt;
                    node.computed.has_transform = true;
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                } else if let Some(css) = node.css_computed.as_deref() {
                    let frame = node.applied.frame.unwrap_or_default();
                    node.computed.transform = transform_from_css_ops(&css.transform, frame.w, frame.h);
                    node.computed.has_transform =
                        !css.transform.is_empty() || crate::css_bridge::inline_has_transform(&node.style);
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
            }
            if restore_opacity
                && !self.is_opacity_animated(node_ptr)
                && !forwards_opacity_nodes.contains(&node_ptr)
            {
                if let Some(restored) = resolve_base_opacity(
                    node.direct_opacity,
                    &node.style,
                    node.css_computed.as_deref().map(|c| c.opacity),
                ) {
                    node.computed.opacity = restored;
                    node.dirty |= crate::node::DIRTY_VISUAL;
                }
            }
            if restore_color && !self.is_color_animated(node_ptr) && !forwards_color_nodes.contains(&node_ptr)
            {
                let restored = match node.style.get(crate::style_keys::StyleKey::Color) {
                    Some(v) if v.unit == crate::style_keys::UNIT_POINT => Some(v.value as u32),
                    Some(_) => None,
                    None => node.css_computed.as_deref().map(|css| rgba_to_argb(css.color)),
                };
                if let Some(c) = restored {
                    if c != node.computed.inherited.color {
                        node.computed.inherited.color = c;
                        node.dirty |= crate::node::DIRTY_TEXT
                            | if node.children.is_empty() {
                                0
                            } else {
                                crate::node::DIRTY_RESTYLE_SUBTREE
                            };
                    }
                    node.dirty |= crate::css_bridge::sync_current_color_on_color_change(node);
                } else {
                    node.dirty |= crate::node::DIRTY_INHERIT;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn completed_fill_releases_ownership_on_detach() {
        let node = std::ptr::null_mut();
        let mut engine = MotionEngine::default();
        engine.completed_animations.push(CompletedAnimation {
            node,
            name: "fade".into(),
            spec_order: 0,
            fill: Some(CompletedFill {
                transform_channels: [false; 4],
                frames: vec![KeyframeValues {
                    opacity: Some(0.3),
                    ..Default::default()
                }],
                progress: 1.,
                easing: Easing::Linear,
            }),
        });
        assert!(engine.keyframe_sets(node, |f| f.opacity.is_some()));
        assert!(!engine.keyframe_sets(node, |f| f.transform.is_some()));
        engine.sync_animations(node, &[]);
        assert!(!engine.keyframe_sets(node, |f| f.opacity.is_some()));
    }
}
