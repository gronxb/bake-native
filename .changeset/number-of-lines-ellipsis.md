---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

`numberOfLines` ends a word that is too wide for the box in "…", also where no further line is hidden, on the web and on every native target. Set `textOverflow: 'clip'` on the `Text` to cut the word without it. React's `Text` takes `textOverflow` in `style` now, as Octane's does; a checked build refused it.

`numberOfLines` no longer shows a `Text` whose `style` has `display: 'none'`.

A CSS line clamp without `text-overflow`, such as Tailwind's `line-clamp-1`, now cuts such a word without "…" on native targets, as Chromium does. Add `text-overflow: ellipsis` (Tailwind's `text-ellipsis`) to get it back.

`text-overflow: ellipsis` now ends every line with a too wide word in "…" on native targets, as in Chromium. Before, only the last line got it.
