---
"@bake-native/core": patch
"@bake-native/compiler": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"bake-native": patch
---

Unify build-time inline style validation and native Signal runtime style encoding behind a single source of truth backed by `bake-css`:

- **Now works inline on native**: All `bake-css`-supported CSS properties and multi-token fallbacks that do not fit a single direct numeric/enum `STYLE_KEY` entry now route cleanly through the inline CSS text path (`border`, `borderTop`/`Right`/`Bottom`/`Left`, `boxShadow`, `isolation`, `transformOrigin`, `filter`, `backdropFilter`, `textShadow`, `outline`/`outlineStyle`, `justifyItems`, `rotate`, CSS Grid inline properties such as `gridTemplateColumns`/`placeItems`, multi-value `gap`/`borderRadius`/`borderWidth`/`overflow`, `aspectRatio: '16 / 9'`, `maxWidth`/`maxHeight: 'none'`, `fit-content`/`vmin`/`vmax`, CSS Color 4 functions like `oklch(...)`, CSS-wide keywords, `Transform` builder instances in release/signal builds, the 5 missing CSS named colors, and ordered/repeated transforms).
- **Visible behavior change for mixed inline styles on native**: Mixed inline styles in the same shorthand/longhand family — such as `{ padding: 16, paddingTop: 'env(safe-area-inset-top)' }` (or `calc()` / `var()`), `{ borderWidth: 3, border: '1px solid red' }`, `{ rowGap: 4, gap: '8px 16px' }`, and `{ backgroundColor: 'red', background: 'linear-gradient(...)' }` — now follow CSS author declaration order on native instead of letting the numeric/direct property override the later CSS declaration. Unrelated numeric families remain on the O(1) numeric fast path.
- **Now fails closed at build time and in development**: Unknown or misspelled inline style properties (`backgroudColor`), unsupported CSS properties (`userSelect`, `float`), CSS container queries (`containerType`, `containerName`, `container` — use `@media` for viewport breakpoints or `onLayout` for the size of one element), non-finite numbers (`NaN`, `Infinity`), and values rejected by `bake-css` (`border: 'banana'`, `boxShadow: 'banana'`, `gridTemplateColumns: '1fr 1ff'`, `textDecorationLine: 'wavy'`) fail native builds and throw in dev runtime (via `bake-css-lint` statically / during first-screen bake and `__bn.lintInlineStyle` dynamically in dev, with no duplicate JS CSS-value allowlist). In production builds, dev diagnostics and the property table are stripped (`0` extra dev bytes in Hermes `.hbc`) and an invalid dynamic declaration is ignored individually without crashing.
- **Bug fixes**: Fixed `grad` angle parsing (`100grad` = `90deg`), non-finite dimension guards, lenient `textDecoration` parsing, and native `KeyboardToolbar` / `Modal` inline styles.
