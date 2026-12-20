//! User-agent defaults for the native primitive tree. Unlisted primitives use CSS initial values.

pub const USER_AGENT_CSS: &str = r#"
bake-container, bake-list { box-sizing: border-box; display: flex; flex-direction: column }
bake-list { flex-shrink: 0; position: relative }
bake-image { box-sizing: border-box; display: block; flex-shrink: 0; position: relative }
/* Synthetic document and the live img, svg and input aliases in Tag::css_tag_name. */
body { margin: 8px }
img, svg { display: inline-block }
svg:not(:root) { overflow: hidden }
input { display: inline-block; margin: 0; font-family: system-ui;
  font-size: 13.333333px; font-weight: normal; font-style: normal; line-height: normal; letter-spacing: normal;
  text-transform: none; text-align: start; text-shadow: none; color: fieldtext; }
input { background-color: field; padding: 1px 2px; border: 2px inset light-dark(#767676, #858585); cursor: text }
input[type="hidden"] { display: none !important }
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
[hidden] { display: none }
:root { color: canvastext; font-family: Times; font-size: medium }
[dir]:dir(ltr) { direction: ltr }
[dir]:dir(rtl) { direction: rtl }
[dir] { unicode-bidi: isolate }
[popover] { position: fixed; inset: 0; width: fit-content; height: fit-content; margin: auto; border: solid; padding: 0.25em;
  overflow: auto; color: canvastext; background-color: canvas }
[popover]:not(:popover-open) { display: none }
::backdrop { position: fixed; inset: 0 }
"#;
