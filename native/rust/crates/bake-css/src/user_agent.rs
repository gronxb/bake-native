//! User-agent defaults for the native primitive tree. Unlisted primitives use CSS initial values.

use crate::types::Rgba;

/// The browser's `color` of `::placeholder`, in light and in dark. Any author rule wins over it. It is no rule of
/// [`USER_AGENT_CSS`], or every field would resolve a pseudo-element for it.
pub fn placeholder_color() -> Rgba {
    Rgba::from_u8(117.0, 117.0, 117.0, 1.0)
}

/// Follows [`USER_AGENT_CSS`] on a host that draws the switch itself. The same value as in controls.css, which
/// has it for the web; a rule or a class of the app replaces it.
pub(crate) const DRAWN_SWITCH_CSS: &str = "input[data-bake-switch]:disabled { opacity: 0.4 }\n";

pub const USER_AGENT_CSS: &str = r#"
bake-container, bake-list { box-sizing: border-box; display: flex; flex-direction: column }
/* The web List has it too, for the absolute boxes in its rows. */
bake-list { position: relative }
bake-image { box-sizing: border-box; display: block; flex-shrink: 0; position: relative }
/* Synthetic document and the live img, svg and input aliases in Tag::css_tag_name. */
body { margin: 8px }
img, svg { display: inline-block }
svg:not(:root) { overflow: hidden }
/* Declare the CSS initial value explicitly so the primitive border-box fallback
   doesn't replace it. HTML form controls use border-box only in these states. */
input { box-sizing: content-box; display: inline-block; margin: 0; font-family: system-ui;
  font-size: 13.333333px; font-weight: normal; font-style: normal; line-height: normal; letter-spacing: normal;
  text-transform: none; text-align: start; text-shadow: none; color: fieldtext; }
input { background-color: field; padding: 1px 2px; border: 2px inset light-dark(#767676, #858585); cursor: text }
input:is([type="radio" i], [type="checkbox" i], [type="reset" i], [type="button" i],
         [type="submit" i], [type="color" i], [type="search" i]) { box-sizing: border-box }
input[type="hidden"] { display: none !important }
input:is([type="button"], [type="submit"], [type="reset"]) { text-align: center;
  cursor: default; white-space: pre; color: buttontext; padding: 1px 6px; border: 2px outset buttonborder;
  background-color: buttonface; }
input:is([type="checkbox"], [type="radio"]) { cursor: default; padding: initial;
  background-color: initial; border: initial; }
input[type="checkbox"] { margin: 3px 3px 3px 4px }
input[type="radio"] { margin: 3px 3px 0 5px }
input:is([type="date"], [type="time"], [type="datetime-local"]) { padding: 0 0 0 1px }
input[type="color"] { border: 1px solid buttonborder; background-color: buttonface; cursor: default }
input[type="range"] { margin: 2px; padding: initial; border: initial; cursor: default; color: light-dark(#101010, #ffffff) }
input:is([type="image"], [type="file"]) { padding: initial; background-color: initial; border: initial; cursor: default }
/* Disabled. Chromium 159.0.8154.6, html.css: lines 1042-1047 and 1390-1394, 933-940, 987-989, 991-1000 with
   1010-1021. A checkbox and a radio have no border, and getComputedStyle gives its color as the text's. */
input:disabled { cursor: default; color: light-dark(#545454, #aaaaaa); border-color: rgba(118, 118, 118, 0.3);
  background-color: light-dark(rgba(239, 239, 239, 0.3), rgba(59, 59, 59, 0.3)) }
input:is([type="checkbox" i], [type="file" i], [type="hidden" i], [type="image" i], [type="radio" i],
         [type="range" i]):disabled { background-color: initial }
input:is([type="checkbox" i], [type="radio" i]):disabled { border-color: currentcolor }
input[type="range" i]:disabled { color: #c5c5c5 }
input:is([type="button" i], [type="submit" i], [type="reset" i], [type="color" i]):disabled {
  color: light-dark(rgba(16, 16, 16, 0.3), rgba(255, 255, 255, 0.3));
  background-color: light-dark(rgba(239, 239, 239, 0.3), rgba(19, 1, 1, 0.3));
  border-color: light-dark(rgba(118, 118, 118, 0.3), rgba(195, 195, 195, 0.3)) }
[hidden] { display: none }
:root { color: canvastext; font-family: Times; font-size: medium }
[dir]:dir(ltr) { direction: ltr }
[dir]:dir(rtl) { direction: rtl }
[dir] { unicode-bidi: isolate }
"#;
