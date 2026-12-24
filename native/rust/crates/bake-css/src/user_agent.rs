//! User-agent defaults for the native primitive tree. Unlisted primitives use CSS initial values.
//!
//! The document root (`html`) carries one more UA-origin declaration, `font-family: system-ui`.
//! Every element inherits it, any app rule on `html`, `body` or below wins, and
//! `font-family: initial` is still `Times`. The pages `bake build` and `bake dev` make for the web
//! have the same rule (`packages/cli/src/web-page-style.ts`).

pub const USER_AGENT_CSS: &str = r#"
bake-container, bake-list { box-sizing: border-box; display: flex; flex-direction: column }
bake-list { flex-shrink: 0; position: relative }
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
[hidden] { display: none }
:root { color: canvastext; font-family: system-ui; font-size: medium }
[dir]:dir(ltr) { direction: ltr }
[dir]:dir(rtl) { direction: rtl }
[dir] { unicode-bidi: isolate }
"#;

/// The font of a document that names none: `font-family` of the `:root` rule in [`USER_AGENT_CSS`].
pub const USER_AGENT_FONT: &str = value_after(USER_AGENT_CSS, "\n:root { color: canvastext; font-family: ");

/// The CSS value that follows `start`. Without `start` in the sheet the crate does not compile.
const fn value_after(css: &'static str, start: &str) -> &'static str {
    let (css, start) = (css.as_bytes(), start.as_bytes());
    let (mut at, mut matched) = (0, 0);
    while matched < start.len() {
        matched = if css[at] == start[matched] {
            matched + 1
        } else if css[at] == start[0] {
            1
        } else {
            0
        };
        at += 1;
    }
    let value = css.split_at(at).1;
    let mut end = 0;
    while value[end] != b';' {
        end += 1;
    }
    match std::str::from_utf8(value.split_at(end).0) {
        Ok(value) => value,
        Err(_) => panic!("the sheet is not cut inside a character"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_font_is_read_from_the_root_rule() {
        assert_eq!(USER_AGENT_FONT, "system-ui");
        assert_eq!(value_after("a { b: c } b { b: d; }", " b { b: "), "d");
    }
}
