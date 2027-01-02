//! # bake-css
//!
//! A platform-neutral CSS style engine that computes browser-equivalent styles for a native host
//! tree: a Rust port of the Swift `BakeNativeCSS` package (WebKit-modeled cascade, UA stylesheet,
//! selectors/specificity, inheritance, custom properties, media queries, computed values and the
//! `StyleBinary` snapshot encoding). Behavior and the binary format match the Swift engine.
//!
//! ```
//! use bake_css::*;
//! let sheet = StyleSheet::new("div { color: red }");
//! let resolver = StyleResolver::new(&[&sheet], MediaEnvironment::new(ColorScheme::Light, 800.0, 600.0));
//! // Your elements implement `CssElement`; the app's top node returns `None` from `parent()`.
//! let _canvas = resolver.canvas_background();
//! ```
//!
//! No dependencies, no `unsafe`.

#![forbid(unsafe_code)]

mod anchor;
mod background_shorthand;
mod binary;
mod border;
mod colors;
mod colors_mix;
mod colors_modern;
mod computed;
mod can_draw;
mod effects;
mod element;
mod font_face;
mod fxhash;
mod gradients;
mod images;
mod inline;
mod invalidation;
mod json;
mod layers;
mod lengths;
mod lint;
mod lint_custom_prop;
mod lint_filter;
mod lint_page;
mod lint_vars;
mod mask;
mod math_expr;
mod media;
pub use media::{flatten_media, matches as media_matches, media_text};
mod motion;
mod nesting;
mod properties;

/// A CSS `font-family` list as the cascade parses it (quotes removed, unquoted names' words
/// joined by one space), or None when the value is no family list.
pub fn parse_font_family_list(value: &str) -> Option<Vec<String>> {
    properties::font_family(value)
}

/// Whether `value` parses as a valid value (including CSS-wide keywords) for property `name`.
pub fn is_valid_property_value(name: &str, value: &str) -> bool {
    properties::Prop::by_name(name).is_some_and(|p| properties::parse(p, value).is_some())
}
/// The CSS names of the properties a child inherits.
pub fn inherited_properties() -> impl Iterator<Item = &'static str> {
    properties::Prop::ALL.iter().filter(|p| p.inherited()).map(|p| p.name())
}
mod rare;
pub use rare::{Rare, RareGroup};
mod registered_props;
mod resolver;
mod selectors;
mod selectors_lint;
mod selectors_parse;
mod shorthands;
mod shorthands_font;
mod stylesheet;
mod support;
mod supports;
mod svg;
mod syntax;
mod text;
mod types;
mod user_agent;

pub use anchor::{AnchorDim, AnchorFn, AnchorRefs, AnchorSide, FLIP_BLOCK, FLIP_INLINE};
pub use border::{MEDIUM_LINE_WIDTH, border_has_line, used_border_width};
pub use binary::{BINARY_VERSION, StyleBinaryError, StyleBinaryReader, StyleBinaryWriter};
pub use colors::{named_colors, parse_color, parse_color_with_current, replay_webkit_system_colors};
pub use can_draw::{CertainValues, Doubts, PageDoubts, PossibleSheet, inline_doubts, possible_styles};
pub use computed::{BackgroundStyle, C1Style, ComputedStyle, Declared, EffectsStyle, GridStyle, MotionStyle, SvgStyle};
pub use element::{Page, PageElement};
pub use font_face::{ALL_CODE_POINTS, FontDisplay, FontFaceError, FontFaceRule, FontFaceStyle, FontFormat, FontSource, parse_font_face, parse_font_face_for};
pub use effects::{blur_extent, ink_outsets};
pub use gradients::{GradientDirection, GradientStop, LinearGradient, resolve_stops};
pub use images::{CssBackgroundRepeat, CssBackgroundSize, CssImagePosition, CssObjectFit, background_url, resolve_transform_origin, url_of};
pub use mask::{CssMaskMode, CssMaskStyle};
pub use inline::InlineValue;
pub use invalidation::{ElementChange, InvalidationIndex, Positions, Reach, Subjects};
pub use lint::{CssDiagnostic, DiagnosticKind, IGNORED_HINTS, SVG_PROPERTIES, Vars, collect_vars, lint, lint_cli, lint_cli_min_sdk, lint_cli_target, lint_inline_declarations, lint_with, lint_with_min_sdk, supported_properties};
pub use math_expr::{MathExpr, MathId};
pub use support::{ANDROID_DEFAULT_MIN_SDK, ANDROID_RENDER_EFFECT_SDK, INPUT_TARGETS, INTERACTION_PSEUDOS, KEYWORD_CORPUS, NATIVE_TARGETS, RTL_PENDING_TARGETS, RULES, Rule, accepted_values, keyword_properties, message as support_message, rule, rule_targets};
pub use motion::{AnimationSpec, IndividualTransforms, KeyframeValues, TimingFunction, TransformOp, TransitionSpec, compose as compose_transform, own_part as own_transform_part};
pub use properties::{FontVariantNumeric, InlineFontSize, inherited_keyword_factor};
pub use resolver::{ResolverCounters, StyleResolver, substitute_env, substitute_vars};
pub use selectors::PseudoElement;
pub use stylesheet::{Origin, StyleSheet};
pub use text::swift_double_description;
pub use types::*;
pub use user_agent::{USER_AGENT_CSS, placeholder_color};
