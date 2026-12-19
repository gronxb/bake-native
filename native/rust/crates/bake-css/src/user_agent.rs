//! Subset of Chromium's default style sheet (Blink `core/html/resources/html.css`, form controls
//! from the same file), limited to the elements and properties bake supports. The reference for
//! every platform is Chromium (parity5), so these are Chromium's values where WebKit's html.css
//! differs (control font 13.333px, input padding 1px 2px, button padding 1px 6px, the checkbox /
//! radio / range margins, link cursor pointer, sub / sup vertical-align, ...).
//!
//! Deliberate departures from html.css:
//! - Table elements are `display: block`: bake-core lays a `<table>` and its parts out with the
//!   table algorithm by their tags (table.rs), not by `display: table-*`. `th` keeps Chromium's
//!   bold centered text and `caption` its centering.
//! - Replaced elements (`img`, `svg`, `video`, ...) are `inline-block`: bake lays them out as atomic
//!   inline boxes, which is how Blink lays out an inline replaced element.
//! - Control sizes come from platform measurements, with HTML intrinsic sizes as fallbacks.
//! - The control face is `system-ui` (Chromium uses Arial outside macOS): bake draws controls with
//!   the platform's UI font.
//! - `dialog` is presented as a native sheet, so Chromium's absolute centering is not used.
//! - `center` / `th` / `caption` use `center` for `-webkit-center` / `-internal-center`.
//! - `details > summary` stays `display: block` without Chromium's disclosure-triangle
//!   `list-item`: the native hosts draw no `::marker` for it.
//! - `bdi` has no `dir="auto"` (the lint rejects `auto`), so it only isolates.
//! - `[hidden]` is a rule here (Chromium maps the attribute to `display: none` in code).
//! - `[popover]` is Chromium's (html.css); `::backdrop` gets `position: fixed; inset: 0` in
//!   code (the core generates one only when an author rule styles it).

pub const USER_AGENT_CSS: &str = r#"html, address, blockquote, body, center, dd, dialog, div, dl, dt, fieldset, figcaption, figure, footer, form,
header, hgroup, hr, legend, listing, main, menu, nav, ol, p, plaintext, pre, search, section, summary, ul, xmp,
article, aside, h1, h2, h3, h4, h5, h6, details, optgroup, frameset, frame, address, table, caption, thead,
tbody, tfoot, tr, td, th, colgroup, col { display: block }

bake-container, bake-list { box-sizing: border-box; display: flex; flex-direction: column }
bake-list { flex-shrink: 0; position: relative }
bake-image { box-sizing: border-box; display: block; flex-shrink: 0; position: relative }
head, link, meta, script, style, template, title, base, datalist, noscript, param, area, [hidden] { display: none }
:root { color: canvastext; font-family: Times; font-size: medium }
body { margin: 8px }
p { margin: 1em 0 }
blockquote, figure { margin: 1em 40px }
dl { margin: 1em 0 }
dd { margin-inline-start: 40px }
address, cite, dfn, em, i, var { font-style: italic }
center { text-align: center }
h1 { font-size: 2em; margin: 0.67em 0; font-weight: bold }
h2 { font-size: 1.5em; margin: 0.83em 0; font-weight: bold }
h3 { font-size: 1.17em; margin: 1em 0; font-weight: bold }
h4 { margin: 1.33em 0; font-weight: bold }
h5 { font-size: .83em; margin: 1.67em 0; font-weight: bold }
h6 { font-size: .67em; margin: 2.33em 0; font-weight: bold }
ul, menu, dir { list-style-type: disc; margin: 1em 0; padding-inline-start: 40px }
ol { list-style-type: decimal; margin: 1em 0; padding-inline-start: 40px }
[dir]:dir(ltr) { direction: ltr }
[dir]:dir(rtl) { direction: rtl }
[dir], bdi, output { unicode-bidi: isolate }
li { display: list-item; text-align: match-parent }
:is(dir, menu, ol, ul) :is(dir, menu, ul) { list-style-type: circle }
:is(dir, menu, ol, ul) :is(dir, menu, ol, ul) :is(dir, menu, ul) { list-style-type: square }
:is(dir, dl, menu, ol, ul) :is(dir, dl, menu, ol, ul) { margin-top: 0; margin-bottom: 0 }
hr { margin: 0.5em auto; border-style: inset; border-width: 1px; color: gray; overflow: hidden }
pre, xmp, plaintext, listing { font-family: monospace; white-space: pre; margin: 1em 0 }
code, kbd, samp, tt { font-family: monospace }
b, strong { font-weight: bolder }
small { font-size: smaller }
big { font-size: larger }
sub { vertical-align: sub; font-size: smaller }
sup { vertical-align: super; font-size: smaller }
u, ins { text-decoration: underline }
s, strike, del { text-decoration: line-through }
mark { background-color: mark; color: marktext }
a:any-link { color: -webkit-link; text-decoration: underline; cursor: pointer }
a:any-link:active { color: -webkit-activelink }
fieldset { margin: 0 2px; padding: 0.35em 0.75em 0.625em; border: 2px groove threedface; min-width: min-content }
legend { padding: 0 2px }
img, video, canvas, iframe, svg, embed, object { display: inline-block }
video { object-fit: contain }
svg:not(:root) { overflow: hidden }
iframe { border: 2px inset }
table { box-sizing: border-box }
thead, tbody, tfoot { vertical-align: middle }
tr, td, th { vertical-align: inherit }
td, th { padding: 1px }
th { font-weight: bold; text-align: center }
caption { text-align: center }
input, textarea, select, button { display: inline-block; margin: 0; font-family: system-ui;
  font-size: 13.333333px; font-weight: normal; font-style: normal; line-height: normal; letter-spacing: normal;
  text-transform: none; text-align: start; text-shadow: none; color: fieldtext; }
meter, progress { display: inline-block; box-sizing: border-box }
input, textarea { background-color: field; }
input { padding: 1px 2px; border: 2px inset light-dark(#767676, #858585); cursor: text }
input[type="hidden"] { display: none !important }
textarea { font-family: monospace; padding: 2px; border: 1px solid light-dark(#767676, #858585); cursor: text;
  white-space: pre-wrap; overflow-wrap: break-word; overflow: auto; }
button { text-align: center; cursor: default; color: buttontext;
  padding: 1px 6px; border: 2px outset buttonborder; background-color: buttonface; box-sizing: border-box; }
input:is([type="button"], [type="submit"], [type="reset"]) { text-align: center;
  cursor: default; white-space: pre; color: buttontext; padding: 1px 6px; border: 2px outset buttonborder;
  background-color: buttonface; box-sizing: border-box; }
input:is([type="checkbox"], [type="radio"]) { box-sizing: border-box; cursor: default; padding: initial;
  background-color: initial; border: initial; }
input[type="checkbox"] { margin: 3px 3px 3px 4px }
input[type="radio"] { margin: 3px 3px 0 5px }
input:is([type="date"], [type="time"], [type="datetime-local"]) { box-sizing: border-box; padding: 0 0 0 1px }
input[type="color"] { box-sizing: border-box; border: 1px solid buttonborder; background-color: buttonface; cursor: default }
input[type="range"] { margin: 2px; padding: initial; border: initial; cursor: default; color: light-dark(#101010, #ffffff) }
input:is([type="image"], [type="file"]) { padding: initial; background-color: initial; border: initial; cursor: default }
details:not([open]) > :not(summary:first-of-type) { display: none }
dialog:not([open]) { display: none }
dialog { padding: 1em; border: solid; background-color: canvas; color: canvastext }
dialog:modal { display: block; position: fixed; inset: 0; width: fit-content; height: fit-content; margin: auto; overflow: auto; max-width: calc(100% - 6px - 2em); max-height: calc(100% - 6px - 2em) }
dialog:modal::backdrop { background-color: rgba(0, 0, 0, 0.1) }
[popover] { position: fixed; inset: 0; width: fit-content; height: fit-content; margin: auto; border: solid; padding: 0.25em;
  overflow: auto; color: canvastext; background-color: canvas }
[popover]:not(:popover-open) { display: none }
select { color: fieldtext; background-color: field; border: 1px solid light-dark(#767676, #858585); border-radius: 0;
  box-sizing: border-box; cursor: default; align-items: center; white-space: pre; }
optgroup { font-weight: bolder }"#;

/// The user-agent sheet of the frozen Swift engine (WebKit html.css, macOS, measured with
/// getComputedStyle in a WKWebView), which wrote the golden bytes the tests replay
/// (`StyleSheet::replay_user_agent`). Not used by the engine.
#[doc(hidden)]
pub const WEBKIT_USER_AGENT_CSS: &str = r#"html, address, blockquote, body, center, dd, dialog, div, dl, dt, fieldset, figcaption, figure, footer, form,
header, hgroup, hr, legend, listing, main, menu, nav, ol, p, plaintext, pre, search, section, summary, ul, xmp,
article, aside, h1, h2, h3, h4, h5, h6, details, optgroup, frameset, frame, address, table, caption, thead,
tbody, tfoot, tr, td, th, colgroup, col { display: block }

head, link, meta, script, style, template, title, base, datalist, noscript, param, area, [hidden] { display: none }
:root { color: canvastext; font-family: Times; font-size: medium }
body { margin: 8px }
p { margin: 1em 0 }
blockquote, figure { margin: 1em 40px }
dl { margin: 1em 0 }
dd { margin-left: 40px }
address, cite, dfn, em, i, var { font-style: italic }
center { text-align: center }
h1 { font-size: 2em; margin: 0.67em 0; font-weight: bold }
h2 { font-size: 1.5em; margin: 0.83em 0; font-weight: bold }
h3 { font-size: 1.17em; margin: 1em 0; font-weight: bold }
h4 { margin: 1.33em 0; font-weight: bold }
h5 { font-size: .83em; margin: 1.67em 0; font-weight: bold }
h6 { font-size: .67em; margin: 2.33em 0; font-weight: bold }
ul, menu, dir { list-style-type: disc; margin: 1em 0; padding-left: 40px }
ol { list-style-type: decimal; margin: 1em 0; padding-left: 40px }
li { display: list-item; text-align: match-parent }
ul ul, ol ul { list-style-type: circle }
ol ol ul, ol ul ul, ul ol ul, ul ul ul { list-style-type: square }
ul ul, ul ol, ol ul, ol ol { margin-top: 0; margin-bottom: 0 }
hr { margin: 0.5em auto; border-style: inset; border-width: 1px; color: gray; overflow: hidden }
pre, xmp, plaintext, listing { font-family: monospace; white-space: pre; margin: 1em 0 }
code, kbd, samp, tt { font-family: monospace }
b, strong { font-weight: bolder }
small { font-size: smaller }
big { font-size: larger }
sub, sup { font-size: smaller }
u, ins { text-decoration: underline }
s, strike, del { text-decoration: line-through }
mark { background-color: mark; color: marktext }
a:any-link { color: -webkit-link; text-decoration: underline; cursor: auto }
fieldset { margin: 0 2px; padding: 0.35em 0.75em 0.625em; border: 2px groove threedface }
img, video, canvas, iframe, svg, embed, object { display: inline-block }
svg:not(:root) { overflow: hidden }
iframe { border: 2px inset }
table { box-sizing: border-box }
input, textarea, select, button, meter, progress { display: inline-block; margin: 0; font-family: system-ui;
  font-size: 11px; font-weight: normal; font-style: normal; line-height: normal; letter-spacing: normal;
  text-transform: none; text-align: start; color: fieldtext; }
input, textarea { background-color: field; padding: 2px 5px; }
input { border: 2px inset rgb(128, 128, 128); cursor: auto }
textarea { border: 1px solid; white-space: pre-wrap; overflow: auto; }
button { text-align: center; cursor: default; color: buttontext;
  padding: 0 6px 1px; border: 2px outset buttonborder; background-color: buttonface; box-sizing: border-box; }
input:is([type="button"], [type="submit"], [type="reset"]) { text-align: center;
  cursor: default; white-space: pre; color: buttontext; padding: 0 6px 1px; border: 2px outset buttonborder;
  background-color: buttonface; box-sizing: border-box; }
details:not([open]) > :not(summary:first-of-type) { display: none }
summary { cursor: pointer }
dialog:not([open]) { display: none }
dialog { padding: 1em; border: solid; background-color: canvas; color: canvastext }
select { color: buttontext; background-color: field; border: 1px solid; box-sizing: border-box;
  cursor: default; align-items: center; white-space: pre; }"#;
