---
"@bake-native/compiler": patch
---

Accept SVG shapes in `@for`, `@if`, `@switch`, `@try`, conditional expressions and component children inside an `<svg>` in Octane. The build refused them as shapes outside an `<svg>`. Their CSS is now checked like that of any other shape, so a property inline SVG does not draw, such as `transform`, is reported there too.
