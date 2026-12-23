---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"bake-native": minor
---

**Breaking change.** Native now refuses some styles that built before, in React and in `StyleSheet.create`: `borderStyle: 'dashed'`, `borderStyle: 'dotted'` and `textAlign: 'justify'`. Native drew a solid border and lines that were not justified. Use `borderStyle: 'solid'` and another `textAlign`. The types no longer offer the old values.

A style object of a React component now takes the same values as a stylesheet: `{ height: '100vh', gap: '1rem', padding: '8px 16px', aspectRatio: '16 / 9', color: 'oklch(0.55 0.2 250)' }`. The build refused everything but numbers, percentages and a few keywords. `StyleSheet.create` in Octane had the same limit and takes them too. The types accept these values as well.

A length without a unit (`'120'`), an unknown unit (`'12foo'`) and a negative size still stop the build. A native development bundle now refuses them at run time in React and Octane, with one message. It also refuses a value with an open quote, comment or bracket, a shadow number as text, and a `shadowOffset` with one number.

A browser no longer checks most CSS text that is known only at run time. Written in the source, `transform: 'skewX(10deg)'` is refused for every target, a web build too. Known only at run time, the browser applies it. In development, React and `StyleSheet.create` still throw for a value of the wrong type, such as `NaN`.

A font size or line height with a unit no longer becomes `NaNrem`, a text `flex` such as `'1 1 0%'` is no longer dropped, and a `padding` or `margin` of several sides no longer lands whole on each side.

**Breaking change.** A style value can no longer contain `!important`. The build and a development bundle refuse it in React and Octane, in custom properties too. A server wrote it into the HTML, where it applied, and React's client ignored it. Put the declaration into a class.

A text for `padding`, `margin`, `inset`, `gap`, `flex`, `overflow`, `borderRadius` or the border width, style and color now stays one value, and one that is not valid CSS sets nothing: `{ paddingTop: 4, padding: 'wide' }` keeps the top padding of 4. Before, each side got a part of the text. On the web, a text that becomes invalid leaves the old value there, as on a plain `<div>`. In React too, a `var()` can stand next to a side of its own, such as `{ padding: 'var(--gap)', paddingTop: 4 }`: the later one wins. On the web, a change of one of the two no longer resets the other.

In Octane on native, a `flex` text without a basis, such as `'1'` or `'2 1'`, now has the basis `0%`, as in a stylesheet and in React. It was `0px`, and an item with `overflow: 'hidden'` disappeared in a column without a height. A `flex` text that is not valid CSS, such as `'-1 1'`, now sets nothing there. The number `flex: 1` keeps the basis `0px`.

On the web, a changed number for `flex` costs about 0.2 microseconds more per element in the browser. It is written as the whole `flex` text now, not as `flexGrow` alone, so a refused text after it keeps the number.
