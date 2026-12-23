//! Pure CSS transition startup, retargeting, and base-opacity resolution policies.
//!
//! Kept free of `Doc` / raw-pointer / host dependencies so every transition-startup and
//! opacity-restoration invariant is unit-testable in isolation.

use bake_css::{TimingFunction, TransitionSpec};

use crate::style::StyleSpecified;
use crate::style_keys::{StyleKey, UNIT_PERCENT, UNIT_POINT};

/// Resolve the winning `TransitionSpec` for CSS property `prop`, respecting CSS cascade order
/// (a later `height 0s` overrides an earlier `all 200ms`) and CSS Transitions §3 combined duration
/// (`duration > 0` and `duration + delay > 0`).
pub(crate) fn find_transition<'a>(
    transitions: &'a [TransitionSpec],
    prop: &str,
) -> Option<&'a TransitionSpec> {
    transitions
        .iter()
        .rev()
        .find(|tr| tr.matches(prop))
        .filter(|tr| tr.duration > 0.0 && tr.duration + tr.delay > 0.0)
}

/// Tolerance used when comparing scalar transition values (`opacity`).
pub const OPACITY_TRANSITION_EPS: f32 = 1e-4;

/// Whether a CSS transition may start on this style change per CSS Transitions §3.
///
/// An element must have BOTH a before-change rendered box (`had_prev_css && !old_in_display_none`)
/// and an after-change rendered box (`!new_in_display_none`). Newly mounted elements, elements
/// entering from `display: none` (self or ancestor), and elements becoming `display: none` never
/// start CSS transitions — preventing bogus `1.0 -> 0.5` opaque flashes on reveal.
#[inline]
pub fn can_start_transition(
    had_prev_css: bool,
    old_in_display_none: bool,
    new_in_display_none: bool,
) -> bool {
    had_prev_css && !old_in_display_none && !new_in_display_none
}

/// Resolves an inline numeric `StyleKey::Opacity` declaration into `[0.0, 1.0]`, if present and valid.
#[inline]
pub fn resolve_inline_opacity(style: &StyleSpecified) -> Option<f32> {
    style
        .get(StyleKey::Opacity)
        .and_then(|entry| match entry.unit {
            UNIT_POINT => Some(entry.value as f32),
            UNIT_PERCENT => Some((entry.value / 100.0) as f32),
            _ => None,
        })
        .filter(|v| v.is_finite())
        .map(|v| v.clamp(0.0, 1.0))
}

/// Resolves the element's non-animated base opacity in CSS cascade precedence order:
/// 1. `direct_opacity` compositor override (if set)
/// 2. Inline `style={{ opacity: ... }}` (`StyleKey::Opacity`)
/// 3. Resolved stylesheet `css.opacity`
///
/// Used when restoring opacity after a non-`forwards` `@keyframes` animation ends or when a
/// keyframe omits an explicit `opacity` declaration, so inline semi-transparent styles are never
/// clobbered with `1.0`.
#[inline]
pub fn resolve_base_opacity(
    direct_opacity: Option<f32>,
    style: &StyleSpecified,
    css_opacity: Option<f64>,
) -> Option<f32> {
    if let Some(d) = direct_opacity.filter(|v| v.is_finite()) {
        return Some(d.clamp(0.0, 1.0));
    }
    if let Some(inline) = resolve_inline_opacity(style) {
        return Some(inline);
    }
    css_opacity
        .filter(|v| v.is_finite())
        .map(|v| (v as f32).clamp(0.0, 1.0))
}

/// Action to take for a scalar CSS transition (`opacity`) on a style commit.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ScalarTransitionAction {
    /// No active transition and no change requiring one.
    None,
    /// Keep the existing transition running and hold `new_val` at `old_val` for this commit.
    HoldCurrent,
    /// Start (or retarget) a transition from `from` to `to` and hold `new_val` at `from`.
    Start { from: f32, to: f32 },
    /// Cancel any active transition on this property and commit `new_val` directly.
    Cancel,
}

/// Plans the scalar transition action (`opacity`) for a single style commit.
pub fn plan_scalar_transition(
    has_transition: bool,
    blocked_by_override: bool,
    active_target: Option<f32>,
    old_val: f32,
    new_val: f32,
    eps: f32,
) -> ScalarTransitionAction {
    if !has_transition || blocked_by_override {
        return ScalarTransitionAction::Cancel;
    }
    if let Some(existing_to) = active_target {
        if (existing_to - new_val).abs() <= eps {
            ScalarTransitionAction::HoldCurrent
        } else if (old_val - new_val).abs() > eps {
            ScalarTransitionAction::Start {
                from: old_val,
                to: new_val,
            }
        } else {
            ScalarTransitionAction::Cancel
        }
    } else if (old_val - new_val).abs() > eps {
        ScalarTransitionAction::Start {
            from: old_val,
            to: new_val,
        }
    } else {
        ScalarTransitionAction::None
    }
}

/// Action to take for an ARGB color CSS transition (`background-color`, `color`) on a style commit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColorTransitionAction {
    /// No active transition and no change requiring one.
    None,
    /// Keep the existing transition running and hold `new_val` at `old_val` for this commit.
    HoldCurrent,
    /// Start (or retarget) a transition from `from` to `to` and hold `new_val` at `from`.
    Start { from: u32, to: u32 },
    /// Cancel any active transition on this property and commit `new_val` directly.
    Cancel,
}

/// Plans the color transition action (`background-color` / `color`) for a single style commit.
pub fn plan_color_transition(
    has_transition: bool,
    active_target: Option<u32>,
    old_val: u32,
    new_val: u32,
) -> ColorTransitionAction {
    if !has_transition {
        return ColorTransitionAction::Cancel;
    }
    if let Some(existing_to) = active_target {
        if existing_to == new_val {
            ColorTransitionAction::HoldCurrent
        } else if old_val != new_val {
            ColorTransitionAction::Start {
                from: old_val,
                to: new_val,
            }
        } else {
            ColorTransitionAction::Cancel
        }
    } else if old_val != new_val {
        ColorTransitionAction::Start {
            from: old_val,
            to: new_val,
        }
    } else {
        ColorTransitionAction::None
    }
}

/// Easing curve sampled during CSS transitions and `@keyframes` animations.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Easing {
    Linear,
    Ease,
    EaseIn,
    EaseOut,
    EaseInOut,
    CubicBezier(f32, f32, f32, f32),
    Steps(i32, bool),
}

impl Easing {
    pub fn from_css(tf: TimingFunction) -> Self {
        match tf {
            TimingFunction::Linear => Easing::Linear,
            TimingFunction::Cubic(x1, y1, x2, y2) => {
                Easing::CubicBezier(x1 as f32, y1 as f32, x2 as f32, y2 as f32)
            }
            TimingFunction::Steps { count, start } => Easing::Steps(count as i32, start),
        }
    }

    pub fn sample(self, t: f32) -> f32 {
        let t = t.clamp(0.0, 1.0);
        match self {
            Easing::Linear => t,
            Easing::Ease => cubic_bezier_y(0.25, 0.1, 0.25, 1.0, t),
            Easing::EaseIn => cubic_bezier_y(0.42, 0.0, 1.0, 1.0, t),
            Easing::EaseOut => cubic_bezier_y(0.0, 0.0, 0.58, 1.0, t),
            Easing::EaseInOut => cubic_bezier_y(0.42, 0.0, 0.58, 1.0, t),
            Easing::CubicBezier(x1, y1, x2, y2) => cubic_bezier_y(x1, y1, x2, y2, t),
            Easing::Steps(count, start) => {
                let n = count.max(1) as f32;
                let mut k = (t * n).floor() + if start { 1.0 } else { 0.0 };
                if t >= 0.0 && k < 0.0 {
                    k = 0.0;
                }
                (k.min(n) / n).clamp(0.0, 1.0)
            }
        }
    }
}

fn cubic_bezier_y(x1: f32, y1: f32, x2: f32, y2: f32, x: f32) -> f32 {
    // 6-step Newton-Raphson solve for parameter u where bx(u) == x
    let mut u = x;
    for _ in 0..6 {
        let inv = 1.0 - u;
        let bx = 3.0 * inv * inv * u * x1 + 3.0 * inv * u * u * x2 + u * u * u;
        let dx = 3.0 * inv * inv * x1 + 6.0 * inv * u * (x2 - x1) + 3.0 * u * u * (1.0 - x2);
        if dx.abs() < 1e-6 {
            break;
        }
        u = (u - (bx - x) / dx).clamp(0.0, 1.0);
    }
    let inv = 1.0 - u;
    3.0 * inv * inv * u * y1 + 3.0 * inv * u * u * y2 + u * u * u
}

/// Computes the final `[0.0, 1.0]` keyframe progress for a finished animation with `iterations` and `direction`.
pub fn animation_end_progress(iterations: f64, direction: &str) -> f64 {
    let (iter_idx, raw_p) = if iterations <= 0.0 {
        (0u64, 0.0f64)
    } else {
        let idx = (iterations.ceil() as u64).saturating_sub(1);
        let frac = iterations.fract();
        (idx, if frac == 0.0 { 1.0 } else { frac })
    };
    match direction {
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
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn can_start_transition_requires_visible_before_and_after_styles() {
        assert!(!can_start_transition(false, false, false));
        assert!(!can_start_transition(true, true, false));
        assert!(!can_start_transition(true, false, true));
        assert!(!can_start_transition(true, true, true));
        assert!(can_start_transition(true, false, false));
    }

    #[test]
    fn resolve_base_opacity_respects_direct_inline_css_precedence() {
        let mut style = StyleSpecified::default();
        assert_eq!(resolve_base_opacity(None, &style, Some(0.7)), Some(0.7));
        assert_eq!(resolve_base_opacity(None, &style, None), None);

        style.set(StyleKey::Opacity, 0.5, UNIT_POINT);
        assert_eq!(resolve_base_opacity(None, &style, Some(1.0)), Some(0.5));
        assert_eq!(resolve_base_opacity(Some(0.25), &style, Some(1.0)), Some(0.25));

        style.set(StyleKey::Opacity, 40.0, UNIT_PERCENT);
        assert_eq!(resolve_base_opacity(None, &style, Some(1.0)), Some(0.4));

        style.set(StyleKey::Opacity, 1.8, UNIT_POINT);
        assert_eq!(resolve_base_opacity(None, &style, Some(0.2)), Some(1.0));
    }

    #[test]
    fn plan_scalar_transition_handles_start_hold_retarget_and_cancel() {
        assert_eq!(
            plan_scalar_transition(true, false, None, 0.5, 0.2, OPACITY_TRANSITION_EPS),
            ScalarTransitionAction::Start { from: 0.5, to: 0.2 }
        );
        assert_eq!(
            plan_scalar_transition(true, false, Some(0.2), 0.35, 0.2, OPACITY_TRANSITION_EPS),
            ScalarTransitionAction::HoldCurrent
        );
        assert_eq!(
            plan_scalar_transition(true, false, Some(0.2), 0.35, 0.8, OPACITY_TRANSITION_EPS),
            ScalarTransitionAction::Start { from: 0.35, to: 0.8 }
        );
        assert_eq!(
            plan_scalar_transition(true, false, Some(0.2), 0.5, 0.5, OPACITY_TRANSITION_EPS),
            ScalarTransitionAction::Cancel
        );
        assert_eq!(
            plan_scalar_transition(true, true, Some(0.2), 0.35, 0.8, OPACITY_TRANSITION_EPS),
            ScalarTransitionAction::Cancel
        );
        assert_eq!(
            plan_scalar_transition(false, false, Some(0.2), 0.35, 0.8, OPACITY_TRANSITION_EPS),
            ScalarTransitionAction::Cancel
        );
        assert_eq!(
            plan_scalar_transition(true, false, None, 0.5, 0.5, OPACITY_TRANSITION_EPS),
            ScalarTransitionAction::None
        );
    }

    #[test]
    fn plan_color_transition_handles_start_hold_retarget_and_cancel() {
        assert_eq!(
            plan_color_transition(true, None, 0xFFFF_0000, 0xFF00_00FF),
            ColorTransitionAction::Start {
                from: 0xFFFF_0000,
                to: 0xFF00_00FF,
            }
        );
        assert_eq!(
            plan_color_transition(true, Some(0xFF00_00FF), 0xFF80_0080, 0xFF00_00FF),
            ColorTransitionAction::HoldCurrent
        );
        assert_eq!(
            plan_color_transition(true, Some(0xFF00_00FF), 0xFF80_0080, 0xFF00_FF00),
            ColorTransitionAction::Start {
                from: 0xFF80_0080,
                to: 0xFF00_FF00,
            }
        );
        assert_eq!(
            plan_color_transition(true, Some(0xFF00_00FF), 0xFFFF_0000, 0xFFFF_0000),
            ColorTransitionAction::Cancel
        );
        assert_eq!(
            plan_color_transition(false, Some(0xFF00_00FF), 0xFF80_0080, 0xFF00_FF00),
            ColorTransitionAction::Cancel
        );
    }
}
