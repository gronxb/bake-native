//! What the boxes of `html`, `body` and `#root` paint themselves: all that the window does not take from them.
//!
//! Only paint goes over. The layout has the same three boxes already ([`super::page_box_style`]), and a box that holds
//! no child clips, moves and animates nothing.
use std::sync::Arc;

use bake_css::{
    CssDisplay, CssIsolation, CssOutlineStyle, CssPointerEvents, CssPosition, CssVisibility, Edges,
    StyleResolver, rare_set,
};

use super::CssComputed;

/// html, body, `#root`: the style of the box that paints for each. None: it paints nothing.
pub(crate) type PageLooks = [Option<Arc<CssComputed>>; 3];

fn edges<T>(e: &Edges<T>) -> [&T; 4] {
    [&e.top, &e.right, &e.bottom, &e.left]
}

fn paints(css: &CssComputed) -> bool {
    css.background_color.is_some_and(|colour| colour.a > 0.)
        || css.bg.has_image()
        || edges(&css.border_width).into_iter().zip(edges(&css.border_color)).any(|(&width, colour)| width > 0. && colour.a > 0.)
        || !css.fx.box_shadow.is_empty()
        || (css.fx.outline_style != CssOutlineStyle::None && css.fx.outline_width > 0.)
}

/// Whether a box holds what lies behind its content (`z-index: -1`), so that its own background is behind that too.
/// `item`: it is an item of a flex or grid container.
fn holds_layers(css: &CssComputed, item: bool) -> bool {
    matches!(css.position, CssPosition::Fixed | CssPosition::Sticky)
        || (css.z_index.is_some() && (item || css.position != CssPosition::Static))
        || css.opacity < 1.
        || !css.transform.is_empty()
        || !css.fx.filter.is_empty()
        || !css.fx.backdrop_filter.is_empty()
        || css.c1.isolation == CssIsolation::Isolate
}

/// A box with the paint of `css` and nothing else of it. `below_all`: it lies behind every box of the page.
fn look(css: &CssComputed, below_all: bool) -> CssComputed {
    let mut look = CssComputed {
        display: CssDisplay::Block,
        z_index: below_all.then_some(i64::from(i32::MIN)),
        border_width: css.border_width,
        border_width_specified: css.border_width_specified,
        border_color: css.border_color,
        border_style: css.border_style.clone(),
        border_radius: css.border_radius,
        border_radius_vertical: css.border_radius_vertical,
        background_color: css.background_color,
        color: css.color,
        color_scheme: css.color_scheme,
        direction: css.direction,
        font_size: css.font_size,
        bg: css.bg.clone(),
        device_scale: css.device_scale,
        ..CssComputed::default()
    };
    rare_set!(look.bg, mask, Default::default());
    rare_set!(look.fx, box_shadow, css.fx.box_shadow.clone());
    rare_set!(look.fx, outline_style, css.fx.outline_style);
    rare_set!(look.fx, outline_width, css.fx.outline_width);
    rare_set!(look.fx, outline_color, css.fx.outline_color);
    rare_set!(look.fx, outline_offset, css.fx.outline_offset);
    rare_set!(look.c1, pointer_events, CssPointerEvents::None);
    look
}

/// What each of the three paints. `styles`: html, body, `#root`.
///
/// The window takes the background of html, or of body when html has none (CSS Backgrounds 3 §2.11.2). Of an image or a
/// gradient it takes nothing here: html's box paints it, also the one of body. That is what a browser paints where html
/// covers the window. Below a shorter html, a browser repeats the image.
pub(crate) fn page_looks(styles: [&CssComputed; 3]) -> PageLooks {
    let [html, body, _] = styles;
    if styles.iter().any(|css| css.display == CssDisplay::None) {
        return [None, None, None];
    }
    let to_window = StyleResolver::canvas_source(html, body);
    let is_item = |i: usize| {
        let around = styles[..i].iter().rev().find(|css| css.display != CssDisplay::Contents);
        around.is_some_and(|css| {
            matches!(css.display, CssDisplay::Flex | CssDisplay::InlineFlex | CssDisplay::Grid | CssDisplay::InlineGrid)
        })
    };
    let mut below_all = false;
    let mut looks = [None, None, None];
    for (i, &css) in styles.iter().enumerate().rev() {
        let has_box = i == 0 || css.display != CssDisplay::Contents;
        below_all |= i == 0 || (has_box && holds_layers(css, is_item(i)));
        let takes_image = i == 0 && to_window.bg.has_image();
        if !has_box || css.visibility != CssVisibility::Visible || !(paints(css) || takes_image) {
            continue;
        }
        let mut look = look(css, below_all);
        if i == 0 || std::ptr::eq(css, to_window) {
            look.background_color = None;
            look.bg = Default::default();
        }
        if takes_image {
            look.bg = to_window.bg.clone();
            rare_set!(look.bg, mask, Default::default());
        }
        if paints(&look) {
            looks[i] = Some(Arc::new(look));
        }
    }
    looks
}

#[cfg(test)]
#[path = "page_look_tests.rs"]
mod tests;
