import { useRef, useState, type PointerEvent } from 'react';
import '../../src/styles.css';

// The React version of tests/sticky (src/App.tsrx), on the same stylesheet: position: sticky /
// fixed. A sticky bar at the top of the page, two groups whose headers stick under it, an inner
// list with a sticky header and footer, a horizontal strip whose label sticks to its left edge, a
// transformed card holding a fixed toast, and a fixed footer with a level bar driven by pointer
// moves (`touch-action: none`). A fixed pad on the left edge counts the moves of a drag that starts
// on it. Under the bar, a 0-height anchor holds an absolute popover painted outside its box.
const GROUPS = ['A', 'B'];
const ROWS = [1, 2, 3, 4, 5, 6];
const ITEMS = Array.from({ length: 14 }, (_, i) => i + 1);
const CELLS = Array.from({ length: 8 }, (_, i) => i + 1);
const WEB = import.meta.env.BAKE_TARGET === 'web';

/** The level bar's rect: BakeNative's `layout` event on native, the element's rect in a browser. */
type Box = { x: number; width: number };

export default function App() {
  const [level, setLevel] = useState(0);
  const [edgeMoves, setEdgeMoves] = useState(0);
  const [pops, setPops] = useState(0);
  const box = useRef<Box>({ x: 0, width: 0 });
  const drag = useRef(-1);
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const { x, width } = box.current;
    if (width > 0) setLevel(Math.round(Math.min(1, Math.max(0, (e.clientX - x) / width)) * 10));
  };
  // On native the element reports its rect with BakeNative's `layout` event (React DOM has no such
  // prop, so the browser reads the rect when a drag starts).
  const onLayout = WEB
    ? undefined
    : (e: Box) => {
        box.current = { x: e.x, width: e.width };
      };

  return (
    <main className="page">
      <header className="bar" data-testid="bar">
        <h1 className="title">Sticky</h1>
      </header>
      <div className="pop-anchor">
        <div className="pop" data-testid="pop" onClick={() => setPops((n) => n + 1)}>
          {'Popover ' + pops}
        </div>
      </div>
      <div className="card-tz" data-testid="card-tz">
        <span>TranslateZ card</span>
        <div className="card-tz-toast" data-testid="card-tz-toast">
          Fixed in translateZ card
        </div>
      </div>
      {GROUPS.map((g) => (
        <section className="group" key={g}>
          <h2 className="group-head">{'Group ' + g}</h2>
          {ROWS.map((r) => (
            <div className="row" key={r}>
              {'Row ' + g + r}
            </div>
          ))}
        </section>
      ))}
      <section className="list" data-testid="list">
        <div className="list-head">Inner list</div>
        {ITEMS.map((i) => (
          <div className="item" key={i}>
            {'Item ' + i}
          </div>
        ))}
        <div className="list-foot">List footer</div>
      </section>
      <div className="strip" data-testid="strip">
        <div className="strip-label">Label</div>
        {CELLS.map((c) => (
          <div className="cell" key={c}>
            {'Cell ' + c}
          </div>
        ))}
      </div>
      <div className="card" data-testid="card">
        Transformed card
        <div className="card-toast" data-testid="card-toast">
          Fixed in the card
        </div>
      </div>
      <div className="spacer">The page scrolls past this block.</div>
      <div className="edge-pad" data-testid="edge-pad" onPointerMove={() => setEdgeMoves((n) => n + 1)}>
        {edgeMoves > 0 ? 'Edge moved' : 'Edge'}
      </div>
      <footer className="footer" data-testid="footer">
        Fixed footer
        <div
          className="level"
          data-testid="level"
          onLayout={onLayout}
          onPointerDown={(e) => {
            if (WEB) {
              const r = e.currentTarget.getBoundingClientRect();
              box.current = { x: r.left, width: r.width };
            }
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
  );
}
