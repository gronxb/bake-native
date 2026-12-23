# examples/element-api

Element APIs on the JS thread, the same code on the web and native:

- a Dialog as Radix's Dialog, FocusScope and Presence do it: opening moves focus to its first
  button (`focus()`, read back through `document.activeElement`); the page behind is `inert` and
  Tab loops at the ends; closing returns focus to the trigger; the content keeps its exit
  animation (`getComputedStyle(node).animationName`) and unmounts on `animationend`
  (`addEventListener` on the ref);
- popovers placed by `@floating-ui/core` (offset, flip, shift) from the boxes that `onLayout` reports:
  below the top anchors, flipped above the bottom ones, shifted inside the screen at the right edge;
- the painted size of a scaled box, read with `measureInWindow` on its `ref`. A `View` ref has no
  `getBoundingClientRect`; an event's `currentTarget` has it.

```sh
node packages/core/bake.ts build --root examples/element-api --target web,ios
BAKE_APP=examples/element-api examples/ios-brownfield/build-octane.sh
```

Tests: `tests/e2e/element-api` (web: Playwright; iOS: agent-device).
