//! Zero-clone bridge between `bake-core`'s mutable `Node` tree and a pluggable CSS style engine
//! backend ([`CssBackend`]).
//!
//! When a document has NO author stylesheets (e.g. pure React Native direct-style screens),
//! this module is completely bypassed with zero cost. When author stylesheets are loaded
//! (Tailwind, shadcn, CSS files), the active [`CssBackend`] (`BakeCssBackend` by default)
//! computes full cascaded styles and merges them beneath `Node.style` so inline `style`
//! objects/arrays ALWAYS take precedence.

mod backend;
mod bake_css_backend;
mod convert;
mod diff;
mod element;
mod engine;
mod inherit;
mod merge;
mod page_look;
mod scope;
mod svg;
mod svg_xml;

#[cfg(test)]
mod sibling_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_layout;

use bake_css::ComputedStyle as CssComputed;

pub use backend::{CssBackend, CssBackendResolver, CssSvgSession, DefaultCssBackend};
pub use bake_css_backend::BakeCssBackend;

pub use convert::extract_background_image;
pub(crate) use convert::{
    extract_box_shadow_and_ring, css_transform_has_percent, inline_has_transform, len_to_dim, rgba_to_argb,
    transform_from_css_ops,
};
pub(crate) use diff::diff_css_computed;
pub use element::NodeCssHandle;
pub use engine::CssEngine;
pub use scope::{STYLE_SCOPE_ATTR, StyleContext};
pub(crate) use inherit::{
    inherit_inline_style, inherit_motion_color, node_uses_current_color,
    re_resolve_node_current_color, sync_current_color_on_color_change,
};
pub use merge::merge_css_and_inline;
pub(crate) use merge::{flex_direction_code, page_box_style, position_code, settle_scroll_overflow};
pub(crate) use page_look::{PageLooks, page_looks};
