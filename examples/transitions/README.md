# examples/transitions

The motion shadcn/ui and Tailwind v4 ship, written out in one stylesheet, on every target:

- buttons with Tailwind's `transition-colors` list and a `focus-visible` ring (`box-shadow`);
- a Dialog and a Sheet with tw-animate-css's `enter` / `exit` keyframes (`fade-in-0`,
  `zoom-in-95`, `slide-in-from-right`, an enter blur on web). On close the element keeps its exit animation
  and unmounts on `animationend`, as Radix's Presence does;
- a disclosure that turns its chevron and fades its panel in (transform and opacity: native does
  not animate `height`);
- a card that lifts (`box-shadow`, `border-color`) and dims (`filter` on web, `opacity` on native), and a pulsing dot
  (`@keyframes` of `box-shadow` and `background-color`).

On native, opacity, transform and background-color run on the host's compositor; color, borders,
outline and shadows are sampled by the core every frame. The animation events reach the
element at the injected clock, so a driven clock gives the same frames and events every run.

```sh
node packages/core/bake.ts build --root examples/transitions --target web,ios
BAKE_APP=examples/transitions examples/ios-brownfield/build-octane.sh
```
