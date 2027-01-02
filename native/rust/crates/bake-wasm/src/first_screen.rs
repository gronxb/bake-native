//! Whether a baked first screen shows anything before JavaScript runs (`bake build`, rule `first-screen-empty`).
//!
//! It answers "empty" only with a proof: for each node, that something certainly hides it, or that it certainly draws
//! nothing. What is not known to draw nothing counts as drawn. `bake_css::possible_styles` sorts the styles, so the
//! computed values read here are the same on every device. Sizes and places prove nothing: what is covered, cut off or
//! outside of the screen counts as drawn.

use bake_core::border::NONE;
use bake_core::css_bridge::CssEngine;
use bake_core::custom_view::{CUSTOM_TYPE_CANVAS, CUSTOM_TYPE_SWIFTUI};
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::{
    DISPLAY_CONTENTS, DISPLAY_NONE, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_LIST, VIEW_KIND_MODAL, VIEW_KIND_SCROLL, VIEW_KIND_SVG,
    VIEW_KIND_TABBAR, VIEW_KIND_TEXT, VIEW_KIND_VIEW,
};
use bake_css::{CertainValues, Doubts, PageDoubts, inline_doubts, possible_styles};

use crate::session::StudioSession;

/// The styles of an app, read once for all screens that have them.
pub struct FirstScreens {
    css: CssEngine,
    page: PageDoubts,
    values: CertainValues,
}

impl FirstScreens {
    pub fn new(css: &str) -> Self {
        let sheet = possible_styles(css);
        // The one of a new document knows what this host can do.
        let mut css = std::mem::take(&mut StudioSession::new().doc.css);
        css.replace_stylesheet(&sheet.css);
        Self { css, page: sheet.page, values: sheet.values }
    }

    /// True when the screen in `session` certainly shows one empty color, on every device. Its own CSS is not read.
    pub fn is_empty(&mut self, session: &mut StudioSession) -> bool {
        // Only the running app knows the value.
        if !session.detected_params.is_empty() {
            return false;
        }
        let doc = &mut session.doc;
        std::mem::swap(&mut doc.css, &mut self.css);
        // SAFETY: the document owns its tree, and nothing changes it after the styles.
        let empty = unsafe {
            doc.restyle(1.0, 1.0);
            let root = &*doc.root;
            let doubts = self.page.doubts;
            let color = root.computed.background_color;
            let appears = doubts.displayed || doubts.visible || doubts.opaque;
            let certain = color >> 24 == 255 && !self.page.background && !appears;
            // A box in the color of the page shows nothing, also when it is half there.
            let page = certain.then_some(color);
            !(doubts.draws || doubts.paints || draws(root, Around { doubts, page }, &self.values))
        };
        std::mem::swap(&mut doc.css, &mut self.css);
        empty
    }
}

/// What the boxes around a node do to it.
#[derive(Clone, Copy)]
struct Around {
    doubts: Doubts,
    /// The color of the page, when it is certain.
    page: Option<u32>,
}

/// Whether the node or something in it may draw.
unsafe fn draws(node: *const Node, mut around: Around, values: &CertainValues) -> bool {
    let n = &*node;
    if n.removed {
        return false;
    }
    // What a selector says about the page and about elements (`body, .a`), the page has in `FirstScreens::page`.
    let css = n.css_computed.as_deref().filter(|_| !n.is_root);
    let doubts = css.map_or(Doubts::default(), |css| Doubts::of(|name| css.custom_properties.contains_key(name)))
        .or(n.get_attr("style").map_or(Doubts::default(), |style| inline_doubts(style, values)))
        .or(number_doubts(n));
    // `#root` in a stylesheet is the page here, but an element can have the same name.
    let is_page_too = !n.is_root && n.id.as_deref() == Some("root");
    if doubts.draws || is_page_too || !n.attributes.iter().all(|(name, value)| is_quiet_attribute(name, value)) {
        return true;
    }
    // Visibility and color are inherited. The others are of the box alone. The root has the `display` of the page.
    let own = if n.is_root { around.doubts.or(doubts) } else { doubts };
    around.doubts = around.doubts.or(doubts);
    let style = &n.computed;
    // A box that is not there has no opacity.
    let clear = style.opacity <= 0.0 && style.display != DISPLAY_CONTENTS;
    if style.display == DISPLAY_NONE && !own.displayed {
        return false;
    }
    if floats(n) {
        return true;
    }
    if clear && !own.opaque {
        return n.children.iter().any(|&child| has_floating(child));
    }
    // A child can be visible in a hidden box.
    let hidden = style.inherited.visibility == 1 && !around.doubts.visible;
    (!hidden && (doubts.paints || draws_itself(n, around))) || n.children.iter().any(|&child| draws(child, around, values))
}

/// Whether it is above the page or in a bar of the system. What is around it does not make it clear or hide it, unless
/// that is not displayed: then nothing in it is there.
fn floats(n: &Node) -> bool {
    match n.effective_view_kind() {
        // It is in the tree only while it is open.
        VIEW_KIND_MODAL => true,
        // The host draws the bar, also without a title. A button in it can be hidden alone.
        VIEW_KIND_HEADER | VIEW_KIND_TABBAR => {
            serde_json::from_str::<serde_json::Value>(payload(n)).map_or(true, |bar| bar["hidden"] != true)
        }
        // It can open a sheet.
        VIEW_KIND_CUSTOM => n.custom_type_id() == CUSTOM_TYPE_SWIFTUI,
        _ => false,
    }
}

unsafe fn has_floating(node: *const Node) -> bool {
    let n = &*node;
    !n.removed && (floats(n) || n.children.iter().any(|&child| has_floating(child)))
}

unsafe fn has_text(n: &Node) -> bool {
    n.text.as_deref().is_some_and(|text| !text.is_empty()) || n.children.iter().any(|&child| has_text(&*child))
}

fn payload(n: &Node) -> &str {
    n.custom.as_ref().and_then(|c| c.styled_svg.as_deref().or(c.payload.as_deref())).unwrap_or("")
}

unsafe fn draws_itself(n: &Node, Around { doubts, page }: Around) -> bool {
    let style = &n.computed;
    let background = style.background_color;
    // The color of the root is the page.
    if !n.is_root && background >> 24 != 0 && Some(background) != page {
        return true;
    }
    // What HTML calls white space, and the no-break space. A font can have a picture for any other blank.
    let is_blank = |c| matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{c}' | '\u{a0}');
    // What does not fit ends with an ellipsis where something cuts it off. It has the color of this box, also when the
    // text in it is blank, clear or hidden, or is the one of a text in this one.
    let is_text = n.effective_view_kind() == VIEW_KIND_TEXT;
    let is_cut = doubts.cut && if is_text { has_text(n) } else { n.text.as_deref().is_some_and(|text| !text.is_empty()) };
    let has_letters = is_cut || n.text.as_deref().is_some_and(|text| !text.chars().all(is_blank));
    if has_letters && (doubts.colored || style.inherited.color >> 24 != 0) {
        return true;
    }
    match n.effective_view_kind() {
        VIEW_KIND_VIEW | VIEW_KIND_TEXT | VIEW_KIND_SCROLL | VIEW_KIND_LIST => {
            n.custom.is_some() || n.control.is_some() || n.image_src.is_some()
        }
        // A hidden bar: see `floats`.
        VIEW_KIND_HEADER | VIEW_KIND_TABBAR => false,
        VIEW_KIND_SVG => has_shape(payload(n)),
        // JavaScript draws a canvas.
        VIEW_KIND_CUSTOM => n.custom_type_id() != CUSTOM_TYPE_CANVAS,
        _ => true,
    }
}

/// The doubts about an inline style that the build wrote in numbers. It sorts the keys as `bake_css` sorts the names.
fn number_doubts(n: &Node) -> Doubts {
    use StyleKey::*;
    n.style.entries.iter().fold(Doubts::default(), |all, entry| {
        let doubt = match StyleKey::from_u16(entry.key) {
            // The computed value is this one. With another unit it is `currentColor`, which can differ.
            Some(Display | Opacity | Visibility | Color | BackgroundColor) => {
                if entry.unit == UNIT_POINT { Doubts::default() } else { Doubts::DRAWS }
            }
            Some(BorderStyle | OutlineStyle) => {
                if entry.value == f64::from(NONE) { Doubts::default() } else { Doubts::PAINTS }
            }
            Some(
                BorderWidth | BorderTopWidth | BorderRightWidth | BorderBottomWidth | BorderLeftWidth | OutlineWidth
                | ShadowColor | ShadowOffsetX | ShadowOffsetY | ShadowRadius | ShadowOpacity | Elevation | FilterBlur
                | BackdropBlur | TextDecoration,
            ) => if entry.value == 0.0 { Doubts::default() } else { Doubts::PAINTS },
            Some(TextOverflow | NumberOfLines) => if entry.value == 0.0 { Doubts::default() } else { Doubts::CUT },
            // Nothing by themselves: sizes, places, fonts, and the colors of lines.
            Some(
                BoxSizing | Direction | Width | Height | MinWidth | MaxWidth | MinHeight | MaxHeight | AspectRatio | Flex
                | FlexGrow | FlexShrink | FlexBasis | FlexDirection | FlexWrap | AlignItems | AlignSelf | AlignContent
                | JustifyContent | JustifyItems | JustifySelf | Gap | RowGap | ColumnGap | Order | PaddingTop
                | PaddingRight | PaddingBottom | PaddingLeft | MarginTop | MarginRight | MarginBottom | MarginLeft
                | Position | Top | Right | Bottom | Left | ZIndex | Overflow | OverflowX | OverflowY | GridColumns
                | GridRows | GridColumnStart | GridColumnEnd | GridRowStart | GridRowEnd | GridAutoFlow | BorderRadius
                | BorderTopLeftRadius | BorderTopRightRadius | BorderBottomRightRadius | BorderBottomLeftRadius
                | BorderCurve | BorderColor | BorderTopColor | BorderRightColor | BorderBottomColor | BorderLeftColor
                | OutlineColor | OutlineOffset | PointerEvents | Cursor | UserSelect | ObjectFit | TranslateX | TranslateY
                | ScaleX | ScaleY | Rotate | SkewX | SkewY | TransformOriginX | TransformOriginY | FontSize | FontWeight
                | FontStyle | LineHeight | LetterSpacing | TextAlign | TextTransform | WhiteSpace | WordBreak | OverflowWrap
                | ListItemCount | ListItemHeight | ListHorizontal | ListFlags,
            ) => Doubts::default(),
            _ => Doubts::DRAWS,
        };
        all.or(doubt)
    })
}

/// An attribute that draws nothing: names, roles, and how the box scrolls. A focused box has a ring.
fn is_quiet_attribute(name: &str, value: &str) -> bool {
    match name.strip_prefix("data-bake-") {
        Some("refreshing" | "refresh") => value != "true",
        Some("ime") | None => {
            name.starts_with("data-") || name.starts_with("aria-") || name.starts_with("accessibility")
                || ["id", "class", "style", "role", "title", "lang", "dir", "hidden", "tabindex", "testid", "nativeid",
                    "disabled", "inert", "alt", "focusable", "accessible", "key", "pointerevents",
                    "width", "height"].contains(&name)
        }
        Some(_) => true,
    }
}

/// Whether the SVG has a shape, also a clear one: the SVG can have styles of its own.
fn has_shape(svg: &str) -> bool {
    /// They hold others, or describe a color. The name of any other element counts.
    const QUIET: [&str; 11] = ["svg", "g", "title", "desc", "metadata", "style", "symbol", "clippath", "lineargradient",
        "radialgradient", "stop"];
    // What is in `<defs>` shows only where a `<use>` names it. A comment could have such a tag, so then it counts.
    let (mut defs, comments) = (0_usize, svg.contains("<!"));
    svg.split('<').skip(1).any(|part| {
        let mut quote = None;
        let end = part.find(|c| match quote {
            Some(close) => {
                quote = (c != close).then_some(close);
                false
            }
            None => {
                quote = matches!(c, '"' | '\'').then_some(c);
                c == '>'
            }
        });
        let tag = &part[..end.unwrap_or(part.len())];
        let (closes, tag) = tag.strip_prefix('/').map_or((false, tag), |tag| (true, tag));
        let name = tag.split(|c: char| c.is_ascii_whitespace() || c == '/').next().unwrap_or("").to_ascii_lowercase();
        match name.as_str() {
            "defs" if closes => defs = defs.saturating_sub(1),
            "defs" if !tag.ends_with('/') => defs += 1,
            "defs" => {}
            _ => return !closes && !name.starts_with(['!', '?']) && !QUIET.contains(&name.as_str()) && (defs == 0 || comments),
        }
        false
    })
}

#[cfg(test)]
#[path = "first_screen_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "first_screen_certain_tests.rs"]
mod certain_tests;
