// Shared CSS string/token utilities for native stylesheet lowering.

export const SOURCE_MARK = 'bake-css-source:';
/** `css` after the comment that names its source file. */
export const markSource = (file: string, css: string): string => `/*! ${SOURCE_MARK} ${file} */\n${css}`;
/** `css` without the source comments. */
export const withoutSourceMarks = (css: string): string => css.replace(/\/\*! bake-css-source: [^*]*\*\/\n?/g, '');
export const markedSource = (text: string): string | null =>
  text.startsWith(`! ${SOURCE_MARK}`) ? text.slice(SOURCE_MARK.length + 2).trim() : null;

/** The first cascade layer, which the default stylesheets are in when the app has layers. */
export const BASELINE_LAYER = 'bake-controls';
/** The layer of the ready-made parts (ui.css, switch-slider.css). The app names its place. */
export const PARTS_LAYER = 'bake-ui';

const MAY_NEED_LOWERING = /@layer\b|@supports\b|\binfinity\b|\\['"]/i;
/** A cheap first answer: false means `lowerCss` returns the stylesheet as it is. */
export const mayNeedLowering = (css: string): boolean => MAY_NEED_LOWERING.test(css);

/** `@supports` params as the engine compares them (lint.rs `native_gate`). */
export const gate = (params: string): string => params.toLowerCase().replace(/\s+/g, '');
export const NATIVE_ONLY = '(-bake-native:true)';
export const WEB_ONLY = 'not(-bake-native:true)';

/** The index after the `)` that closes the `(` at `open`, or -1. Skips strings. */
export function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '"' || c === "'") {
      i = text.indexOf(c, i + 1);
      if (i < 0) return -1;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i + 1;
  }
  return -1;
}

/** Splits at top-level `separator` characters (outside parentheses, brackets and strings). */
export function splitTop(text: string, separator: string): string[] {
  const out: string[] = [];
  let depth = 0,
    start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1);
      if (end < 0) break;
      i = end;
    } else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && c === separator) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/** Replaces each call of a function `names` matches, innermost first; `replace(name, args)`
 *  returns the new text or null to keep the call. */
export function replaceCalls(
  text: string,
  names: RegExp,
  replace: (name: string, args: string) => string | null | undefined,
): string {
  let from = 0;
  for (;;) {
    names.lastIndex = from;
    const m = names.exec(text);
    if (!m) return text;
    const open = m.index + m[0].length - 1,
      end = closing(text, open);
    if (end < 0) return text;
    const args = replaceCalls(text.slice(open + 1, end - 1), new RegExp(names.source, names.flags), replace);
    const next = replace(m[1].toLowerCase(), args);
    const call = next ?? `${m[1]}(${args})`;
    text = text.slice(0, m.index) + call + text.slice(end);
    from = m.index + call.length;
  }
}
