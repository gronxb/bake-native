---
"@bake-native/compiler": minor
"@bake-native/core": minor
---

Implement native 5-platform support for `text-underline-offset`, `font-variant-numeric` (`normal`, `tabular-nums`, `proportional-nums`, `lining-nums`, `oldstyle-nums`, `slashed-zero`), `::placeholder` (`color`, `opacity`, and `color-mix(in <space>, currentcolor <p>%, transparent)`), and outside `list-style-type` markers (`disc`, `circle`, `square`, `decimal`, `decimal-leading-zero`, `lower-alpha`/`lower-latin`, `upper-alpha`/`upper-latin`, `lower-roman`, `upper-roman`), while keeping unsupported values fail-closed.
