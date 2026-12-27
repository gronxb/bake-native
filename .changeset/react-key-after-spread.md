---
"@bake-native/react": patch
---

`<View {...props} key={id} />` works in `bake dev` on the web. The page stayed blank before when the file also had a lowercase tag such as `<text>`.
