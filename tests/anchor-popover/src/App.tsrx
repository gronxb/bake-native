import { useRef, useState } from 'octane';

// A popover anchored to a trigger inside a full-screen `position: fixed` panel, opened while
// the page under the panel is scrolled (tests/e2e/scenarios/anchor-popover): the menu opens under its
// trigger, on screen. The panel is the shape of a list-and-detail screen (the shadcn/ui
// gallery's component pages): the list scrolls the page, the detail covers it. The menu is the
// Popover API's, shown with `togglePopover({ source })` as the shadcn stand-ins show theirs (the
// native runtime has the API's methods, not the declarative `popovertarget` invoker), and placed
// with CSS anchor positioning; the anchoring is written as inline styles, as React and the shadcn
// stand-ins write it (their `inset: auto` is a class, as here).
const ROWS = Array.from({ length: 40 }, (_, i) => 'Row ' + (i + 1));

export function App() @{
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const menu = useRef(null);

  <>
    <style>
      body { margin: 0 }
      .page { display: flex; flex-direction: column; font-family: var(--font-sans, system-ui); }
      .row { padding: 14px 16px; border-bottom: 1px solid #ddd; }
      .b { padding: 8px 14px; border: 1px solid #888; border-radius: 6px; background: #f2f2f2; }
      .panel { position: fixed; inset: 0; display: flex; flex-direction: column; gap: 16px; padding: 120px 16px 16px; background: white; }
      .menu { inset: auto; margin: 0; padding: 4px; border: 1px solid #888; border-radius: 6px; background: white; width: 180px; }
      .item { padding: 8px; }
    </style>
    <main class="page" inert={open ? true : undefined}>
      @for (const row of ROWS; key row) {
        <div class="row">{row}</div>
      }
      <div class="row">
        <button class="b" onClick={() => setOpen(true)}>Open panel</button>
      </div>
    </main>
    @if (open) {
      <section class="panel" aria-label="Panel">
        <div>
          <button class="b" ref={trigger} style={{ anchorName: '--actions' }} onClick={() => menu.current?.togglePopover({ source: trigger.current })}>Actions</button>
        </div>
        <div
          class="menu"
          id="actions"
          ref={menu}
          popover="auto"
          role="menu"
          aria-label="Actions"
          style={{ position: 'fixed', positionAnchor: '--actions', top: 'calc(anchor(bottom) + 4px)', left: 'anchor(left)', positionTryFallbacks: 'flip-block' }}
        >
          <div class="item" role="menuitem">Copy</div>
          <div class="item" role="menuitem">Paste</div>
        </div>
        <button class="b" onClick={() => setOpen(false)}>Close panel</button>
      </section>
    }
  </>
}
