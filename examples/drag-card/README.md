# examples/drag-card

Drag the top card. One `.tsrx` for the web and every native target:

- `onPointerDown` captures the pointer (`event.currentTarget.setPointerCapture(event.pointerId)`),
  `onPointerMove` moves the card with `transform`, `onPointerUp` decides by the release velocity
  of the last 100 ms (`releaseVelocity`, from `event.timeStamp`) or the distance: fling it away
  or let the CSS transition snap it back.
- `:active` dims the card from the press frame; the "Start over" button has `:hover` and
  `:focus-visible` styles (Tab focuses it through the core's focus model).

On native targets the core hit-tests the raw mouse / touch / pen input and dispatches the DOM pointer
events with capture and bubble (`native/rust/crates/bake-core/src/events.rs`); JS runs one
frame behind the finger (the 2026-11-26 memo's path C).

```powershell
node packages/core/bake.ts build --target web,windows --root examples/drag-card
# web: serve examples/drag-card/dist/web
# Windows (host test, window messages; no foreground needed):
bake-windows-demo --hbc examples/drag-card/dist/windows/app.hbc --no-snapshot --drag-test <dir> --exit
```

The same app runs on macOS (`bake-mac-check <dist/mac> --drag-test`, real `NSEvent`s), iOS (the
brownfield catalog's "Drag card" row) and Android (`bakenative-demo`, `--es example drag-card`). On
touch screens native scrolling wins as in Chrome (`touch-action: auto`): a drag a scroll view
takes (vertical here, the page bounces) gets `pointercancel` and the card snaps back; on iOS 26 a
fast rightward swipe is the navigation's back gesture.
