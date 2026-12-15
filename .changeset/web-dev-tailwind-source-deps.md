---
"@bake-native/bundler-vite": patch
---

Fix `bake dev -t web` failing on its first build in Tailwind apps. Tailwind reports every file it scans (`ios/`, `android/`, `native/`, Markdown) as a dependency of the stylesheet, and the dev server loaded each one as a page module. It now loads only the modules the page imports. Those files still trigger a CSS hot update when they change.
