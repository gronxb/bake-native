import { useRef, useState } from 'octane';

// A press outside an open auto popover reaches the element under it and also closes the popover
// (tests/e2e/scenarios/popover-backdrop), as in Chromium: the popover's `::backdrop` lets presses through
// (`pointer-events: none` in the UA style). The page styles `::backdrop` as Tailwind's preflight
// does, so the menu has one. The menu and the dialog are shown with the Popover API's methods, as
// the shadcn stand-ins show theirs.
export function App() @{
  const [count, setCount] = useState(0);
  const [reveal, setReveal] = useState(false);
  const trigger = useRef(null);
  const menu = useRef(null);
  const dialog = useRef(null);

  <>
    <style>
      *, ::before, ::after, ::backdrop { box-sizing: border-box; margin: 0; padding: 0 }
      body { margin: 0; background: white }
      .page { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 56px 16px 16px; font-family: var(--font-sans, system-ui); }
      .b { padding: 8px 14px; border: 1px solid #888; border-radius: 6px; background: #f2f2f2; }
      .menu { inset: auto; margin: 0; padding: 4px; border: 1px solid #888; border-radius: 6px; background: white; width: 180px; }
      .item { padding: 8px; }
      .transformed-card { width: 160px; height: 56px; transform: translateX(16px); }
      .viewport-dialog { position: fixed; inset: 0; margin: auto; width: 55%; height: 120px; padding: 16px; background: white; }
      .viewport-dialog::backdrop { background: rgba(0, 0, 0, 0.5); }
      .glass-stage { position: relative; width: 220px; height: 84px; background: white; border: 1px solid #d4d4d8; border-radius: 8px; overflow: hidden; }
      .behind-fade { position: absolute; left: 0; top: 0; width: 110px; height: 84px; background: #dc2626; opacity: 0; transition: opacity 150ms linear; }
      .behind-fade.shown { opacity: 1; }
      .glass-over-behind { position: absolute; left: 0; top: 0; width: 110px; height: 84px; background: rgba(255, 255, 255, 0.15); backdrop-filter: blur(6px); }
      .right-base { position: absolute; left: 110px; top: 0; width: 110px; height: 84px; background: #e5e7eb; }
      .glass-self-fade { position: absolute; left: 110px; top: 0; width: 110px; height: 84px; display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, 0.2); backdrop-filter: blur(6px); opacity: 0; transform: translateY(10px); transition: opacity 150ms linear, transform 150ms linear; }
      .glass-self-fade.shown { opacity: 1; transform: translateY(0px); }
      .emerald-pill { width: 64px; height: 36px; border-radius: 6px; background: #16a34a; }
      .edge-bleed-box { position: relative; width: 200px; height: 64px; background: #1d4ed8; }
      .edge-bleed-glass { position: absolute; inset: 0; backdrop-filter: blur(20px); }
    </style>
    <main class="page">
      <button class="b" ref={trigger} style={{ anchorName: '--actions' }} onClick={() => menu.current?.togglePopover({ source: trigger.current })}>Actions</button>
      <div
        class="menu"
        id="actions"
        ref={menu}
        popover="auto"
        role="menu"
        aria-label="Actions"
        style={{ position: 'fixed', positionAnchor: '--actions', top: 'calc(anchor(bottom) + 4px)', left: 'anchor(left)' }}
      >
        <div class="item" role="menuitem">Copy</div>
      </div>
      <div style={{ height: '100px' }} />
      <button class="b" onClick={() => setCount(count + 1)}>Count</button>
      <p>{'Pressed ' + count + (count === 1 ? ' time' : ' times')}</p>
      <div class="transformed-card">
        <button class="b" onClick={() => dialog.current?.showPopover()}>Open viewport dialog</button>
        <div class="viewport-dialog" id="viewport-dialog" ref={dialog} popover="manual" role="dialog" aria-label="Viewport dialog">
          Viewport dialog is open
        </div>
      </div>
      <button class="b" data-testid="toggle-glass-reveal" onClick={() => setReveal(!reveal)}>Toggle glass reveal</button>
      <div class="glass-stage" data-testid="glass-stage">
        <div class={reveal ? 'behind-fade shown' : 'behind-fade'} />
        <div class="glass-over-behind" />
        <div class="right-base" />
        <div class={reveal ? 'glass-self-fade shown' : 'glass-self-fade'}>
          <div class="emerald-pill" />
        </div>
      </div>
      <div class="edge-bleed-box" data-testid="edge-bleed-box">
        <div class="edge-bleed-glass" />
      </div>
    </main>
  </>
}
