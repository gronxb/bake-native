---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Give `<Switch>`, `<Slider>` and `<TextInput>` the same default size on native as on web:

- A native `<Switch>` matches `[role='switch']` in CSS and takes the same 51 × 31 px box with no margin. The checkbox margin it had before made the label next to it 7 px narrower.
- A native `<Slider>` is 160 × 28 px with no margin, as on web. A plain `<input type="range">` keeps its 129 × 16 px.
- A single-line text input is as wide as Chromium makes it: it honors `size` (20 by default) and uses the average and maximum character width of its font instead of a fixed 180 px. Its `width` stays `auto`, so it still stretches in a column.
- `<TextInput>` takes `size` in React and Octane, and passes it on for a single-line field on web and native.
