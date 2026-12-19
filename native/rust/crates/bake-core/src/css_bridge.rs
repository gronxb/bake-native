//! Zero-clone bridge between `bake-core`'s mutable `Node` tree and a pluggable CSS style engine
//! backend ([`CssBackend`]).
//!
//! When a document has NO author stylesheets (e.g. pure React Native direct-style screens),
//! this module is completely bypassed with zero cost. When author stylesheets are loaded
//! (Tailwind, shadcn, CSS files), the active [`CssBackend`] (`BakeCssBackend` by default, or
//! `StyloBackend` under the `css-stylo` Cargo feature) computes full cascaded styles and
//! merges them beneath `Node.style` so inline `style` objects/arrays ALWAYS take precedence.

mod backend;
mod bake_css_backend;
mod convert;
mod diff;
mod element;
mod engine;
mod inherit;
mod merge;
mod scope;
#[cfg(feature = "css-stylo")]
mod stylo_backend;
#[cfg(feature = "css-stylo")]
mod stylo_container;
#[cfg(feature = "css-stylo")]
mod stylo_dom;
#[cfg(feature = "css-stylo")]
mod stylo_dom_element;
#[cfg(feature = "css-stylo")]
mod stylo_resolver;
#[cfg(feature = "css-stylo")]
mod stylo_math;
#[cfg(feature = "css-stylo")]
mod stylo_preprocess;
#[cfg(feature = "css-stylo")]
mod stylo_project;
#[cfg(feature = "css-stylo")]
mod stylo_project_extra;
mod svg;
mod svg_xml;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_layout;

use bake_css::ComputedStyle as CssComputed;

pub use backend::{CssBackend, CssBackendResolver, CssSvgSession, DefaultCssBackend};
pub use bake_css_backend::BakeCssBackend;
#[cfg(feature = "css-stylo")]
pub use stylo_backend::StyloBackend;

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
