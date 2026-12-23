---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"bake-native": minor
---

**Breaking change.** Native now refuses some styles that built before, in React and in `StyleSheet.create`: `borderStyle: 'dashed'`, `borderStyle: 'dotted'` and `textAlign: 'justify'`. Native drew a solid border and lines that were not justified. Use `borderStyle: 'solid'` and another `textAlign`. The types no longer offer the old values.

A `var()` in `padding`, `margin` or `flex` next to one of its own sides or parts is an error in React and Octane, such as `padding: 'var(--gap)'` next to `paddingTop`. Write each side or part, or use a `className`.

In Octane, the longhand now wins in any order: `{ paddingTop: 4, padding: 10 }` keeps a top padding of 4, as in React. On the web, the later `padding` used to replace it.

A style object of a React component now takes the same values as a stylesheet: `{ height: '100vh', gap: '1rem', padding: '8px 16px', aspectRatio: '16 / 9', color: 'oklch(0.55 0.2 250)' }`. The build refused everything but numbers, percentages and a few keywords. `StyleSheet.create` in Octane had the same limit and takes them too. The types accept these values as well.

A length without a unit (`'120'`), an unknown unit (`'12foo'`) and a negative size still stop the build. A native development bundle now refuses them at run time in React and Octane, with one message. It also refuses a value with an open quote, comment or bracket, a shadow number as text, and a `shadowOffset` with one number.

A browser no longer checks most CSS text that is known only at run time. Written in the source, `transform: 'skewX(10deg)'` is refused for every target, a web build too. Known only at run time, the browser applies it. In development, React and `StyleSheet.create` still throw for a value of the wrong type, such as `NaN`.

A font size or line height with a unit no longer becomes `NaNrem`, a text `flex` such as `'1 1 0%'` is no longer dropped, and a `padding` or `margin` of several sides no longer lands whole on each side.

React and Octane now write a text `flex` as its grow, shrink and basis, and Octane writes a `padding` or `margin` next to one of its sides as four sides. On the web, a change of the shorthand alone no longer resets the longhand next to it.
