//! Zero-clone bridge between `bake-core`'s mutable `Node` tree and `bake-css`'s `StyleResolver`.
//!
//! When a document has NO author stylesheets (e.g. pure React Native direct-style screens),
//! this module is completely bypassed with zero cost. When author stylesheets are loaded
//! (Tailwind, shadcn, CSS files), `bake-css` computes full cascaded styles (selectors,
//! specificity, media queries, CSS variables, `:hover`/`:focus`, dark mode) and merges them
//! beneath `Node.style` so inline `style` objects/arrays ALWAYS take precedence.

mod convert;
mod diff;
mod element;
mod engine;
mod inherit;
mod merge;
mod scope;
mod svg;
mod svg_xml;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_layout;

use bake_css::{ComputedStyle as CssComputed, CssElement};

pub use convert::extract_background_image;
pub(crate) use convert::{
    css_transform_has_percent, inline_has_transform, len_to_dim, rgba_to_argb,
    transform_from_css_ops,
};
pub(crate) use diff::diff_css_computed;
pub use element::NodeCssHandle;
pub use engine::CssEngine;
pub use scope::{STYLE_SCOPE_ATTR, StyleContext};
pub(crate) use inherit::{inherit_inline_style, inherit_motion_color};
pub use merge::merge_css_and_inline;
