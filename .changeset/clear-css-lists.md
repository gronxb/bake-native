---
'@bake-native/compiler': patch
---

Apply `css.webOnly` to plain stylesheets and retain supported alternatives in `:is()` and `:where()`. Drop affected negations so filtering cannot broaden a match.
