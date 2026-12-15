// position: sticky / fixed. A sticky bar at the top of the page, two groups whose
// headers stick under it until their group scrolls away, an inner list with a sticky header and
// a sticky footer (bottom: 0), a horizontal strip whose label sticks to its left edge, and a
// fixed footer over the bottom of the viewport. The footer holds a level bar driven by pointer
// moves (`touch-action: none`): tests/e2e/platform/sticky/fixed-drag.e2e.ts drags it after the
// page scrolled (the core hit-tests fixed views at the page's scroll offset, and no native pan
// takes the touch). A fixed pad on the left edge counts the moves of a drag that starts on it: the
// navigation controller's back swipe does not take a touch that starts there. Under the bar, a
// 0-height relative anchor holds an absolute popover painted entirely outside its box: with
// `overflow: visible` it still takes taps (Chromium;
// tests/e2e/scenarios/catalog/brownfield-smoke.e2e.ts). A card with a transform holds a fixed
// toast: the transform is its containing block, so the toast sits at the card's bottom right and
// scrolls with the page (Chromium). Fixed px sizes only: tests/e2e/parity5 compares this screen
// node by node with Chromium, at scroll 0 and scrolled (the `-scrolled` cells).
const GROUPS = ['A', 'B'];
const ROWS = [1, 2, 3, 4, 5, 6];
const ITEMS = Array.from({ length: 14 }, (_, i) => i + 1);
const CELLS = Array.from({ length: 8 }, (_, i) => i + 1);

import { useRef, useState } from 'octane';

export function App() @{
  const [level, setLevel] = useState(0);
  const [edgeMoves, setEdgeMoves] = useState(0);
  const [pops, setPops] = useState(0);
  const box = useRef({ x: 0, width: 0 });
  const drag = useRef(-1);
  const at = (e) => {
    const { x, width } = box.current;
    if (width > 0) setLevel(Math.round(Math.min(1, Math.max(0, (e.clientX - x) / width)) * 10));
  };
  <main class="page">
    <header class="bar" data-testid="bar">
      <h1 class="title">Sticky</h1>
    </header>
    <div class="pop-anchor">
      <div class="pop" data-testid="pop" onClick={() => setPops((n) => n + 1)}>{'Popover ' + pops}</div>
    </div>
    @for (const g of GROUPS; key g) {
      <section class="group">
        <h2 class="group-head">{'Group ' + g}</h2>
        // bake-allow aot-template-program -- parity fixture: each group's rows sit in its section so the sticky header sticks within it
        @for (const r of ROWS; key r) {
          <div class="row">{'Row ' + g + r}</div>
        }
      </section>
    }
    <section class="list" data-testid="list">
      <div class="list-head">Inner list</div>
      @for (const i of ITEMS; key i) {
        <div class="item">{'Item ' + i}</div>
      }
      <div class="list-foot">List footer</div>
    </section>
    <div class="strip" data-testid="strip">
      <div class="strip-label">Label</div>
      @for (const c of CELLS; key c) {
        <div class="cell">{'Cell ' + c}</div>
      }
    </div>
    <div class="card" data-testid="card">
      Transformed card
      <div class="card-toast" data-testid="card-toast">Fixed in the card</div>
    </div>
    <div class="spacer">The page scrolls past this block.</div>
    <div
      class="edge-pad"
      data-testid="edge-pad"
      onPointerMove={() => setEdgeMoves((n) => n + 1)}
    >
      {edgeMoves > 0 ? 'Edge moved' : 'Edge'}
    </div>
    <footer class="footer" data-testid="footer">
      Fixed footer
      <div
        class="level"
        data-testid="level"
        onLayout={(e) => {
          box.current = { x: e.x, width: e.width };
        }}
        onPointerDown={(e) => {
          drag.current = e.pointerId;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          at(e);
        }}
        onPointerMove={(e) => {
          if (e.pointerId === drag.current) at(e);
        }}
        onPointerUp={() => {
          drag.current = -1;
        }}
        onPointerCancel={() => {
          drag.current = -1;
        }}
      >
        {'Level ' + level}
      </div>
    </footer>
  </main>
}
