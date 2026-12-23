//! CSS transitions, keyframe animations, and clock-driven motion sampling for BakeNative.

mod animations;
mod completion;
mod effects;
mod keyframes;
mod paint;
mod properties;
mod reversal;
use bake_css::{AnimationSpec, KeyframeValues, TransformOp};
use keyframes::sample_keyframes;
use properties::PropertyTransition;
use reversal::{Reversal, progress};

use crate::css_bridge::{rgba_to_argb, transform_from_css_ops};
pub use crate::motion_interp::{ActiveDimTransition, lerp_argb};
use crate::motion_interp::{interpolate_transform_ops, tick_height_transitions};
pub use crate::motion_policy::Easing;
use crate::motion_policy::{animation_end_progress, resolve_base_opacity};
use crate::node::Node;
use crate::style::{Dim, Transform2D};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MotionProp {
    Opacity,
    BackgroundColor,
    Color,
    TranslateX,
    TranslateY,
    Scale,
    Rotate,
    Height,
}

#[derive(Debug, Clone)]
pub struct ActiveTransition {
    pub node: *mut Node,
    pub prop: MotionProp,
    pub prop_name: String,
    pub start_ms: f64,
    pub duration_ms: f64,
    pub delay_ms: f64,
    pub easing: Easing,
    pub from: f32,
    pub to: f32,
    pub from_color: u32,
    pub to_color: u32,
    pub is_animation: bool,
    pub animation_name: String,
}

impl ActiveTransition {
    fn endpoint(&self, end: bool) -> (f32, u32) {
        if matches!(self.prop, MotionProp::BackgroundColor | MotionProp::Color) {
            (0., if end { self.to_color } else { self.from_color })
        } else {
            (if end { self.to } else { self.from }, 0)
        }
    }
}

#[derive(Debug, Clone)]
pub struct RunningTransition<T, V, ShadowLayers = ()> {
    shadow_layers: ShadowLayers,
    pub(crate) value: T,
    reversal: Reversal<V>,
}
impl<T, V, ShadowLayers> std::ops::Deref for RunningTransition<T, V, ShadowLayers> {
    type Target = T;
    fn deref(&self) -> &T {
        &self.value
    }
}

#[derive(Debug, Clone)]
pub struct ActiveTransformTransition {
    pub node: *mut Node,
    pub start_ms: f64,
    pub duration_ms: f64,
    pub delay_ms: f64,
    pub easing: Easing,
    pub from: Transform2D,
    pub to: Transform2D,
    pub from_ops: Option<Vec<TransformOp>>,
    pub to_ops: Option<Vec<TransformOp>>,
}

#[derive(Debug, Clone)]
pub struct ActiveAnimation {
    pub node: *mut Node,
    pub name: String,
    pub spec_order: usize,
    pub start_ms: f64,
    pub duration_ms: f64,
    pub delay_ms: f64,
    pub easing: Easing,
    /// Negative value means `infinite`.
    pub iterations: f64,
    /// "normal", "reverse", "alternate", "alternate-reverse"
    pub direction: String,
    /// "none", "forwards", "backwards", "both"
    pub fill: String,
    pub frames: Vec<KeyframeValues>,
    sampled_progress: Option<f64>,
    transform_channels: [bool; 4],
}

#[derive(Debug, Clone, PartialEq)]
pub struct MotionCompletion {
    pub node: *mut Node,
    pub is_animation: bool,
    pub name: String,
    pub elapsed_ms: f64,
}

#[derive(Debug, Clone)]
struct CompletedFill {
    transform_channels: [bool; 4],
    frames: Vec<KeyframeValues>,
    progress: f64,
    easing: Easing,
}

#[derive(Debug, Clone)]
struct CompletedAnimation {
    node: *mut Node,
    name: String,
    /// Position in the node's `animation-name` list so multiple `forwards` fills apply in CSS order.
    spec_order: usize,
    /// Retained final keyframe state for `animation-fill-mode: forwards | both`.
    fill: Option<CompletedFill>,
}

#[derive(Debug, Default)]
pub struct MotionEngine {
    pub active: Vec<RunningTransition<ActiveTransition, (f32, u32), Vec<usize>>>,
    pub(crate) properties: Vec<PropertyTransition>,
    pub active_transforms: Vec<RunningTransition<ActiveTransformTransition, Transform2D>>,
    pub active_heights: Vec<RunningTransition<ActiveDimTransition, Dim>>,
    pub animations: Vec<ActiveAnimation>,
    /// Finite animations that finished while still attached to `node`, preventing
    /// `sync_animations` from re-starting them on subsequent unrelated restyles and
    /// preserving `forwards` / `both` fill values across restyles and relayouts.
    completed_animations: Vec<CompletedAnimation>,
    /// Capacity for the nodes one frame flushes. Always empty between uses, so it can never
    /// hold a pointer to a removed node.
    pub(crate) frame_nodes: Vec<*mut Node>,
    pub now_ms: f64,
}

impl MotionEngine {
    pub fn start_transition(&mut self, mut tr: ActiveTransition) {
        let reversal = self
            .active
            .iter()
            .find(|t| t.node == tr.node && t.prop == tr.prop && !t.is_animation)
            .and_then(|t| {
                t.reversal.interrupt(
                    &tr.endpoint(true),
                    &t.endpoint(true),
                    progress(self.now_ms, t.start_ms, t.delay_ms, t.duration_ms, t.easing),
                )
            })
            .unwrap_or_else(|| Reversal::new(tr.endpoint(false)));
        reversal.shorten(&mut tr.duration_ms, &mut tr.delay_ms);
        self.active.retain(|existing| {
            !(existing.node == tr.node && existing.prop == tr.prop && !existing.is_animation)
        });
        self.active.push(RunningTransition {
            value: tr,
            reversal,
            shadow_layers: Default::default(),
        });
    }

    pub fn start_transform_transition(&mut self, mut tr: ActiveTransformTransition) {
        let reversal = self
            .active_transforms
            .iter()
            .find(|t| t.node == tr.node)
            .and_then(|t| {
                t.reversal.interrupt(
                    &tr.to,
                    &t.to,
                    progress(self.now_ms, t.start_ms, t.delay_ms, t.duration_ms, t.easing),
                )
            })
            .unwrap_or_else(|| Reversal::new(tr.from));
        reversal.shorten(&mut tr.duration_ms, &mut tr.delay_ms);
        self.active_transforms.retain(|existing| existing.node != tr.node);
        self.active_transforms.push(RunningTransition {
            value: tr,
            reversal,
            shadow_layers: Default::default(),
        });
    }

    pub fn cancel_transform_transition(&mut self, node: *mut Node) {
        self.active_transforms.retain(|t| t.node != node);
    }

    pub fn cancel_prop_transition(&mut self, node: *mut Node, prop: MotionProp) {
        self.active
            .retain(|t| !(t.node == node && t.prop == prop && !t.is_animation));
    }

    pub fn start_height_transition(&mut self, mut tr: ActiveDimTransition) {
        let reversal = self
            .active_heights
            .iter()
            .find(|t| t.node == tr.node)
            .and_then(|t| {
                t.reversal.interrupt(
                    &tr.to,
                    &t.to,
                    progress(self.now_ms, t.start_ms, t.delay_ms, t.duration_ms, t.easing),
                )
            })
            .unwrap_or_else(|| Reversal::new(tr.from));
        reversal.shorten(&mut tr.duration_ms, &mut tr.delay_ms);
        self.active_heights.retain(|existing| existing.node != tr.node);
        self.active_heights.push(RunningTransition {
            value: tr,
            reversal,
            shadow_layers: Default::default(),
        });
    }

    pub fn cancel_height_transition(&mut self, node: *mut Node) {
        self.active_heights.retain(|t| t.node != node);
    }

    pub fn active_height_target(&self, node: *mut Node) -> Option<Dim> {
        self.active_heights.iter().find(|t| t.node == node).map(|t| t.to)
    }

    pub fn has_height_animation(&self, node: *mut Node) -> bool {
        self.animations_for(node)
            .iter()
            .any(|a| a.frames.iter().any(|f| f.height.is_some()))
    }

    /// Cancels all CSS transitions (`opacity`, colors, `transform`, `height`, etc.) on `node`.
    pub fn cancel_node_transitions(&mut self, node: *mut Node) {
        self.active.retain(|t| !(t.node == node && !t.is_animation));
        self.active_transforms.retain(|t| t.node != node);
        self.active_heights.retain(|t| t.node != node);
        self.properties.retain(|t| t.node != node);
    }

    /// Cancels all CSS transitions on `root` and every descendant (used when a subtree becomes `display: none`).
    pub unsafe fn cancel_subtree_transitions(&mut self, root: *mut Node) {
        if root.is_null() {
            return;
        }
        self.cancel_node_transitions(root);
        if self.active.is_empty()
            && self.active_transforms.is_empty()
            && self.active_heights.is_empty()
            && self.properties.is_empty()
        {
            return;
        }
        let mut stack = (*root).children.clone();
        while let Some(child) = stack.pop() {
            if child.is_null() {
                continue;
            }
            self.cancel_node_transitions(child);
            stack.extend_from_slice(&(*child).children);
        }
    }

    pub fn active_transform_target(&self, node: *mut Node) -> Option<Transform2D> {
        self.active_transforms
            .iter()
            .find(|t| t.node == node)
            .map(|t| t.to)
    }

    pub fn active_prop_target_f32(&self, node: *mut Node, prop: MotionProp) -> Option<f32> {
        self.active
            .iter()
            .find(|t| t.node == node && t.prop == prop && !t.is_animation)
            .map(|t| t.to)
    }

    pub fn active_prop_target_color(&self, node: *mut Node, prop: MotionProp) -> Option<u32> {
        self.active
            .iter()
            .find(|t| t.node == node && t.prop == prop && !t.is_animation)
            .map(|t| t.to_color)
    }

    pub fn remove_node(&mut self, node: *mut Node) {
        self.active.retain(|t| t.node != node);
        self.active_transforms.retain(|t| t.node != node);
        self.active_heights.retain(|t| t.node != node);
        self.properties.retain(|p| p.node != node);
        self.animations.retain(|a| a.node != node);
        self.completed_animations.retain(|c| c.node != node);
    }

    pub fn is_empty(&self) -> bool {
        self.active.is_empty()
            && self.active_transforms.is_empty()
            && self.active_heights.is_empty()
            && self.properties.is_empty()
            && self.animations.is_empty()
    }

    pub fn active_count(&self) -> u32 {
        (self.active.len()
            + self.active_transforms.len()
            + self.active_heights.len()
            + self.properties.len()
            + self.animations.len()) as u32
    }

    /// Returns `true` if `node` currently has an active transform transition or an active
    /// `@keyframes` animation that animates `transform`.
    pub fn is_transform_animated(&self, node: *mut Node) -> bool {
        self.active_transforms.iter().any(|t| t.node == node)
            || self.properties.iter().any(|t| t.node == node && t.is_transform())
            || self.active.iter().any(|t| {
                t.node == node
                    && matches!(
                        t.prop,
                        MotionProp::TranslateX
                            | MotionProp::TranslateY
                            | MotionProp::Scale
                            | MotionProp::Rotate
                    )
            })
            || self
                .animations_for(node)
                .iter()
                .any(|a| a.frames.iter().any(|f| f.transform.is_some()))
    }

    pub(crate) fn has_active_keyframe_opacity(&self, node: *mut Node) -> bool {
        self.animations_for(node)
            .iter()
            .any(|a| a.frames.iter().any(|f| f.opacity.is_some()))
    }

    pub(crate) fn is_opacity_animated(&self, node: *mut Node) -> bool {
        self.active
            .iter()
            .any(|t| t.node == node && t.prop == MotionProp::Opacity)
            || self.has_active_keyframe_opacity(node)
    }

    fn is_color_animated(&self, node: *mut Node) -> bool {
        self.active
            .iter()
            .any(|t| t.node == node && t.prop == MotionProp::Color)
            || self
                .animations_for(node)
                .iter()
                .any(|a| a.frames.iter().any(|f| f.color.is_some()))
    }

    /// Every node that a running transition or animation drives, without building a list.
    /// A node with several kinds of effect comes up more than once.
    pub(crate) fn active_nodes(&self) -> impl Iterator<Item = *mut Node> + '_ {
        self.active
            .iter()
            .map(|t| t.node)
            .chain(self.active_transforms.iter().map(|t| t.node))
            .chain(self.active_heights.iter().map(|t| t.node))
            .chain(self.properties.chunk_by(|a, b| a.node == b.node).map(|g| g[0].node))
            .chain(self.animations.chunk_by(|a, b| a.node == b.node).map(|g| g[0].node))
    }

    /// Advance active transitions and keyframe animations to `now_ms`, applying interpolated values
    /// directly onto target nodes and returning any newly completed transitions/animations.
    pub unsafe fn tick(&mut self, now_ms: f64) -> Vec<MotionCompletion> {
        self.now_ms = now_ms;
        let mut completions = Vec::new();
        self.active.retain_mut(|running| {
            let tr = &mut running.value;
            if tr.node.is_null() || (*tr.node).removed {
                return false;
            }
            if tr.start_ms.is_nan() {
                tr.start_ms = now_ms;
            }
            let elapsed = now_ms - (tr.start_ms + tr.delay_ms);
            if elapsed < 0.0 {
                return true;
            }
            let raw_t = if tr.duration_ms <= 0.0 {
                1.0
            } else {
                (elapsed / tr.duration_ms).clamp(0.0, 1.0) as f32
            };
            let eased = tr.easing.sample(raw_t);
            let node = &mut *tr.node;

            match tr.prop {
                MotionProp::Opacity => {
                    node.computed.opacity = tr.from + (tr.to - tr.from) * eased;
                    node.dirty |= crate::node::DIRTY_VISUAL;
                }
                MotionProp::BackgroundColor => {
                    node.computed.background_color = lerp_argb(tr.from_color, tr.to_color, eased);
                    node.dirty |= crate::node::DIRTY_VISUAL;
                }
                MotionProp::Color => {
                    let next = lerp_argb(tr.from_color, tr.to_color, eased);
                    if next != node.computed.inherited.color {
                        node.computed.inherited.color = next;
                        if !running.shadow_layers.is_empty() {
                            paint::follow_color(
                                &mut node.computed,
                                &mut node.css_computed,
                                &running.shadow_layers,
                            );
                            node.applied.visual = None;
                            node.dirty |= crate::node::DIRTY_VISUAL;
                        }
                        node.dirty |= crate::node::DIRTY_TEXT
                            | crate::css_bridge::sync_current_color_on_color_change(node);
                        if !node.children.is_empty() {
                            node.dirty |= crate::node::DIRTY_RESTYLE_SUBTREE;
                        }
                    }
                }
                MotionProp::TranslateX => {
                    node.computed.transform.tx = tr.from + (tr.to - tr.from) * eased;
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
                MotionProp::TranslateY => {
                    node.computed.transform.ty = tr.from + (tr.to - tr.from) * eased;
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
                MotionProp::Scale => {
                    let s = tr.from + (tr.to - tr.from) * eased;
                    node.computed.transform = Transform2D {
                        a: s,
                        d: s,
                        ..node.computed.transform
                    };
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
                MotionProp::Rotate => {
                    let rad = (tr.from + (tr.to - tr.from) * eased).to_radians();
                    node.computed.transform = Transform2D::compose(
                        node.computed.transform.tx,
                        node.computed.transform.ty,
                        1.0,
                        1.0,
                        rad,
                        0.0,
                        0.0,
                    );
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
                MotionProp::Height => {
                    let h = tr.from + (tr.to - tr.from) * eased;
                    node.computed.height = crate::style::Dim::Point(h);
                    node.dirty |= crate::node::DIRTY_LAYOUT;
                }
            }

            if raw_t >= 1.0 {
                completions.push(MotionCompletion {
                    node: tr.node,
                    is_animation: tr.is_animation,
                    name: if tr.is_animation {
                        std::mem::take(&mut tr.animation_name)
                    } else {
                        std::mem::take(&mut tr.prop_name)
                    },
                    elapsed_ms: tr.duration_ms,
                });
            }
            raw_t < 1.0
        });

        // 2. Full 2D CSS transform transitions
        self.active_transforms.retain_mut(|running| {
            let tr = &mut running.value;
            if tr.node.is_null() || (*tr.node).removed {
                return false;
            }
            if tr.start_ms.is_nan() {
                tr.start_ms = now_ms;
            }
            let elapsed = now_ms - (tr.start_ms + tr.delay_ms);
            if elapsed < 0.0 {
                return true;
            }
            let raw_t = if tr.duration_ms <= 0.0 {
                1.0
            } else {
                (elapsed / tr.duration_ms).clamp(0.0, 1.0) as f32
            };
            let eased = tr.easing.sample(raw_t);
            let node = &mut *tr.node;
            let frame = node.applied.frame.unwrap_or_default();
            let sampled = match (&tr.from_ops, &tr.to_ops) {
                (Some(f_ops), Some(t_ops)) => {
                    interpolate_transform_ops(f_ops, t_ops, eased, frame.w, frame.h)
                        .unwrap_or_else(|| Transform2D::interpolate_decomposed(tr.from, tr.to, eased))
                }
                _ => Transform2D::interpolate_decomposed(tr.from, tr.to, eased),
            };
            node.computed.transform = sampled;
            node.dirty |= crate::node::DIRTY_TRANSFORM;

            if raw_t >= 1.0 {
                completions.push(MotionCompletion {
                    node: tr.node,
                    is_animation: false,
                    name: "transform".to_owned(),
                    elapsed_ms: tr.duration_ms,
                });
            }
            raw_t < 1.0
        });

        // 2b. CSS `height` transitions (`<length-percentage>` interpolation)
        tick_height_transitions(&mut self.active_heights, now_ms, &mut completions);

        if !self.animations.is_empty() {
            self.tick_animations(now_ms, &mut completions);
        }
        if !self.properties.is_empty() {
            self.tick_properties(now_ms, &mut completions);
        }

        if completions.len() > 1 {
            completion::sort(&mut completions);
        }
        completions
    }
}
