//! Keyframe sampling and retained fill application.
use super::*;
impl MotionEngine {
    /// Re-apply retained `animation-fill-mode: forwards | both` end keyframes onto `computed`
    /// during a restyle/relayout commit in CSS `animation-name` declaration order so finished
    /// fade-outs and transforms do not snap back.
    pub(crate) unsafe fn apply_completed_fills(
        &self,
        node: *const Node,
        computed: &mut crate::style::StyleComputed,
    ) {
        let mut fills: Vec<(usize, &CompletedFill)> = self
            .completed_animations
            .iter()
            .filter_map(|c| {
                if c.node as *const Node == node {
                    c.fill.as_ref().map(|f| (c.spec_order, f))
                } else {
                    None
                }
            })
            .collect();
        if fills.is_empty() {
            return;
        }
        fills.sort_by_key(|(order, _)| *order);
        let frame = (*node).applied.frame.unwrap_or_default();
        let base_opacity = resolve_base_opacity(
            (*node).direct_opacity,
            &(*node).style,
            (*node).css_computed.as_deref().map(|c| c.opacity),
        )
        .unwrap_or(computed.opacity);
        for (_, fill) in fills {
            sample_keyframes_into(
                computed,
                frame,
                base_opacity,
                &fill.frames,
                fill.progress,
                fill.easing,
                true,
            );
        }
    }

    /// Returns `true` if `node` retains a completed `forwards`/`both` keyframe fill that sets `transform`.
    pub fn has_completed_transform_fill(&self, node: *const Node) -> bool {
        self.completed_animations.iter().any(|c| {
            c.node as *const Node == node
                && c.fill
                    .as_ref()
                    .is_some_and(|f| f.frames.iter().any(|kf| kf.transform.is_some()))
        })
    }

    /// Re-resolves retained `forwards`/`both` keyframe transforms against the node's laid-out box
    /// (needed for percentage transforms like `translateX(-100%)` after layout or resize).
    pub(crate) unsafe fn resolve_completed_transform_fill(
        &self,
        node: *mut Node,
        box_w: f32,
        box_h: f32,
    ) -> bool {
        let mut fills: Vec<(usize, &CompletedFill)> = self
            .completed_animations
            .iter()
            .filter_map(|c| {
                if c.node == node {
                    c.fill.as_ref().and_then(|f| {
                        f.frames
                            .iter()
                            .any(|kf| kf.transform.is_some())
                            .then_some((c.spec_order, f))
                    })
                } else {
                    None
                }
            })
            .collect();
        if fills.is_empty() {
            return false;
        }
        fills.sort_by_key(|(order, _)| *order);
        let frame = crate::style::Frame {
            x: 0.0,
            y: 0.0,
            w: box_w,
            h: box_h,
        };
        let base_opacity = resolve_base_opacity(
            (*node).direct_opacity,
            &(*node).style,
            (*node).css_computed.as_deref().map(|c| c.opacity),
        )
        .unwrap_or((*node).computed.opacity);
        let mut resolved = false;
        for (_, fill) in fills {
            let flags = sample_keyframes_into(
                &mut (*node).computed,
                frame,
                base_opacity,
                &fill.frames,
                fill.progress,
                fill.easing,
                false,
            );
            resolved |= flags.transform;
        }
        resolved
    }

    // The first host commit can be presented before the first display-link tick.
    // Resolve paint against the measured box without starting the animation clock.
    pub(crate) fn apply_initial_paint(&self, node: &mut Node) {
        for anim in &self.animations {
            if !std::ptr::eq(anim.node, node) || !anim.start_ms.is_nan() {
                continue;
            }
            if anim.delay_ms != 0.0
                && !(anim.delay_ms > 0.0 && matches!(anim.fill.as_str(), "backwards" | "both"))
            {
                continue;
            }
            let frame = match anim.direction.as_str() {
                "reverse" | "alternate-reverse" => anim.frames.last(),
                _ => anim.frames.first(),
            };
            if let Some(frame) = frame {
                sample_paint(node, frame, frame, 0.0);
                if frame.transform.is_some() && !self.properties.is_empty() {
                    self.recompose_initial_transform(node);
                }
            }
        }
    }

    /// Returns the initial `@keyframes` color that `apply_initial_paint` would paint on frame 0
    /// before the first display-link tick, so `restyle_and_sync_layout` propagates it to
    /// descendants on the initial commit and keeps `sample_paint`'s no-op guard accurate.
    pub(crate) fn initial_color(&self, node: *const Node) -> Option<u32> {
        let mut color = None;
        for anim in &self.animations {
            if !std::ptr::eq(anim.node, node) || !anim.start_ms.is_nan() {
                continue;
            }
            if anim.delay_ms != 0.0
                && !(anim.delay_ms > 0.0 && matches!(anim.fill.as_str(), "backwards" | "both"))
            {
                continue;
            }
            let frame = match anim.direction.as_str() {
                "reverse" | "alternate-reverse" => anim.frames.last(),
                _ => anim.frames.first(),
            };
            if let Some(c) = frame.and_then(|f| f.color) {
                color = Some(rgba_to_argb(c));
            }
        }
        color
    }
}
#[derive(Default, Clone, Copy)]
struct KeyframeSampleFlags {
    visual: bool,
    text: bool,
    transform: bool,
    layout: bool,
}

fn sample_keyframe_pair_into(
    computed: &mut crate::style::StyleComputed,
    frame: crate::style::Frame,
    base_opacity: f32,
    k0: &KeyframeValues,
    k1: &KeyframeValues,
    t: f32,
    include_height: bool,
) -> KeyframeSampleFlags {
    let mut flags = KeyframeSampleFlags::default();

    if k0.opacity.is_some() || k1.opacity.is_some() {
        let a = k0.opacity.map(|v| v as f32).unwrap_or(base_opacity);
        let b = k1.opacity.map(|v| v as f32).unwrap_or(base_opacity);
        computed.opacity = (a + (b - a) * t).clamp(0.0, 1.0);
        flags.visual = true;
    }

    if k0.background_color.is_some() || k1.background_color.is_some() {
        let base = computed.background_color;
        let a = k0.background_color.map(rgba_to_argb).unwrap_or(base);
        let b = k1.background_color.map(rgba_to_argb).unwrap_or(base);
        computed.background_color = lerp_argb(a, b, t);
        flags.visual = true;
    }

    if k0.color.is_some() || k1.color.is_some() {
        let base = computed.inherited.color;
        let a = k0.color.map(rgba_to_argb).unwrap_or(base);
        let b = k1.color.map(rgba_to_argb).unwrap_or(base);
        let next = lerp_argb(a, b, t);
        if next != computed.inherited.color {
            computed.inherited.color = next;
            flags.text = true;
        }
    }

    if k0.transform.is_some() || k1.transform.is_some() {
        let empty = Vec::new();
        let f_ops = k0.transform.as_deref().unwrap_or(&empty);
        let t_ops = k1.transform.as_deref().unwrap_or(&empty);
        let sampled = interpolate_transform_ops(f_ops, t_ops, t, frame.w, frame.h).unwrap_or_else(|| {
            if f_ops.is_empty() && t_ops.is_empty() {
                Transform2D::IDENTITY
            } else {
                let m0 = transform_from_css_ops(f_ops, frame.w, frame.h);
                let m1 = transform_from_css_ops(t_ops, frame.w, frame.h);
                Transform2D::interpolate_decomposed(m0, m1, t)
            }
        });
        computed.transform = sampled;
        computed.has_transform = true;
        flags.transform = true;
    }

    if include_height {
        if let (Some(h0), Some(h1)) = (k0.height, k1.height) {
            if let (Some(v0), Some(v1)) = (h0.resolve(None), h1.resolve(None)) {
                let h = (v0 + (v1 - v0) * t as f64) as f32;
                computed.height = crate::style::Dim::Point(h);
                flags.layout = true;
            }
        }
    }

    flags
}

fn sample_keyframes_into(
    computed: &mut crate::style::StyleComputed,
    frame: crate::style::Frame,
    base_opacity: f32,
    frames: &[KeyframeValues],
    p: f64,
    default_easing: Easing,
    include_height: bool,
) -> KeyframeSampleFlags {
    if frames.is_empty() {
        return KeyframeSampleFlags::default();
    }
    let (k0, k1, t) = keyframe_pair(frames, p, default_easing);
    sample_keyframe_pair_into(computed, frame, base_opacity, k0, k1, t, include_height)
}

fn keyframe_pair(
    frames: &[KeyframeValues],
    p: f64,
    default_easing: Easing,
) -> (&KeyframeValues, &KeyframeValues, f32) {
    let p = p.clamp(0.0, 1.0);
    let mut k0 = &frames[0];
    let mut k1 = &frames[frames.len() - 1];
    for w in frames.windows(2) {
        if p >= w[0].offset && p <= w[1].offset {
            k0 = &w[0];
            k1 = &w[1];
            break;
        }
    }
    if p <= frames[0].offset {
        k0 = &frames[0];
        k1 = &frames[0];
    } else if p >= frames[frames.len() - 1].offset {
        k0 = &frames[frames.len() - 1];
        k1 = &frames[frames.len() - 1];
    }

    let span = k1.offset - k0.offset;
    let seg_raw = if span <= 1e-6 {
        1.0f32
    } else {
        ((p - k0.offset) / span).clamp(0.0, 1.0) as f32
    };
    let seg_easing = k0.timing.map(Easing::from_css).unwrap_or(default_easing);
    let t = seg_easing.sample(seg_raw);
    (k0, k1, t)
}

fn apply_sample_flags(node: &mut Node, flags: KeyframeSampleFlags) {
    if flags.visual {
        node.dirty |= crate::node::DIRTY_VISUAL;
    }
    if flags.text {
        node.dirty |= crate::node::DIRTY_TEXT | crate::css_bridge::sync_current_color_on_color_change(node);
        if !node.children.is_empty() {
            node.dirty |= crate::node::DIRTY_RESTYLE_SUBTREE;
        }
    }
    if flags.transform {
        node.dirty |= crate::node::DIRTY_TRANSFORM;
    }
    if flags.layout {
        node.dirty |= crate::node::DIRTY_LAYOUT;
    }
}

pub(super) fn sample_keyframes(node: &mut Node, frames: &[KeyframeValues], p: f64, default_easing: Easing) {
    let frame = node.applied.frame.unwrap_or_default();
    let base_opacity = resolve_base_opacity(
        node.direct_opacity,
        &node.style,
        node.css_computed.as_deref().map(|c| c.opacity),
    )
    .unwrap_or(node.computed.opacity);
    let flags = sample_keyframes_into(
        &mut node.computed,
        frame,
        base_opacity,
        frames,
        p,
        default_easing,
        true,
    );
    apply_sample_flags(node, flags);
}

fn sample_paint(node: &mut Node, k0: &KeyframeValues, k1: &KeyframeValues, t: f32) {
    let frame = node.applied.frame.unwrap_or_default();
    let base_opacity = resolve_base_opacity(
        node.direct_opacity,
        &node.style,
        node.css_computed.as_deref().map(|c| c.opacity),
    )
    .unwrap_or(node.computed.opacity);
    let flags = sample_keyframe_pair_into(&mut node.computed, frame, base_opacity, k0, k1, t, false);
    apply_sample_flags(node, flags);
}

// A composed transform list carries the element's other transform properties too.
// Only slots actually authored by this animation may replace transitioning values.
impl MotionEngine {
    fn transform_samples(
        &self,
        node: *mut Node,
    ) -> impl Iterator<Item = (&[KeyframeValues], Option<f64>, Easing, [bool; 4])> {
        let fills = self
            .completed_animations
            .iter()
            .filter(move |a| a.node == node)
            .filter_map(|a| a.fill.as_ref())
            .map(|fill| {
                (
                    fill.frames.as_slice(),
                    Some(fill.progress),
                    fill.easing,
                    fill.transform_channels,
                )
            });
        let running = self.animations.iter().filter(move |a| a.node == node).map(|a| {
            let progress = a.sampled_progress.or_else(|| {
                if !a.start_ms.is_nan()
                    || (a.delay_ms > 0. && !matches!(a.fill.as_str(), "both" | "backwards"))
                {
                    return None;
                }
                Some(
                    if matches!(a.direction.as_str(), "reverse" | "alternate-reverse") {
                        1.
                    } else {
                        0.
                    },
                )
            });
            (a.frames.as_slice(), progress, a.easing, a.transform_channels)
        });
        fills.chain(running)
    }
    pub(super) fn animated_channels(&self, node: *mut Node) -> [bool; 4] {
        let mut result = [false; 4];
        for (_, _, _, owned) in self.transform_samples(node) {
            for (slot, set) in result.iter_mut().zip(owned) {
                *slot |= set;
            }
        }
        result
    }
    pub(super) fn sample_transform_channels(
        &self,
        node: *mut Node,
        css: &bake_css::ComputedStyle,
        f: crate::style::Frame,
        parts: &mut [Option<Transform2D>; 4],
    ) {
        for (frames, progress, ease, owned) in self.transform_samples(node) {
            let Some(p) = progress else { continue };
            if !owned.contains(&true) {
                continue;
            }
            let (a, b, t) = keyframe_pair(frames, p, ease);
            let prefixed = owned[..3].contains(&true) || !css.motion.individual_transforms.is_none();
            fn ops(v: &KeyframeValues, i: usize, prefixed: bool) -> &[TransformOp] {
                let list = v.transform.as_deref().unwrap_or_default();
                match i {
                    3 if prefixed => list.get(3..).unwrap_or_default(),
                    3 => list,
                    _ => list.get(i..=i).unwrap_or_default(),
                }
            }
            for (i, set) in owned.into_iter().enumerate() {
                if !set {
                    continue;
                }
                let (from, to) = (ops(a, i, prefixed), ops(b, i, prefixed));
                parts[i] = Some(
                    interpolate_transform_ops(from, to, t, f.w, f.h).unwrap_or_else(|| {
                        Transform2D::interpolate_decomposed(
                            transform_from_css_ops(from, f.w, f.h),
                            transform_from_css_ops(to, f.w, f.h),
                            t,
                        )
                    }),
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keyframe_pair_samples_linear_progress() {
        let frames = [
            KeyframeValues {
                transform: Some(vec![TransformOp::Rotate(30.)]),
                ..Default::default()
            },
            KeyframeValues {
                offset: 1.,
                ..Default::default()
            },
        ];
        let (_, _, t) = keyframe_pair(&frames, 0.25, Easing::Linear);
        assert_eq!(t, 0.25);
    }
}
