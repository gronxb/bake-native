---
"@bake-native/react": patch
---

`<View {...props} key={id} />` works in `bake dev` on the web. The page stayed blank before when the file also had a lowercase tag such as `<text>`: for a `key` after a spread, JSX calls `createElement` of its import source, and `@bake-native/react` had none. It now exports React's own `createElement`, so other tools that compile such JSX work too.
