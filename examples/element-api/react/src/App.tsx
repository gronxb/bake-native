import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { place } from '../../src/floating.js';
import '../../src/styles.css';

// The React version of examples/element-api (src/App.tsrx), on the same stylesheet and the same
// @floating-ui/core platform (src/floating.js). Element APIs on the JS thread (refs are element
// handles on native, DOM elements on the web):
// - Dialog, as Radix's Dialog / FocusScope / Presence do it: opening moves focus to its first
//   button; the page behind is `inert` and Tab loops inside; closing returns focus to the trigger;
//   the content stays mounted with its exit animation (getComputedStyle(...).animationName) and
//   unmounts on `animationend` (addEventListener on the ref).
// - Popovers placed by @floating-ui/core (offset, flip, shift) from getBoundingClientRect and
//   offsetWidth / offsetHeight, read in a layout effect: positioned before the first frame.

const DIALOG = { open: 'dialog animate-in fade-in-0 zoom-in-95', closing: 'dialog animate-out fade-out-0 zoom-out-95' };
const OVERLAY = { open: 'overlay animate-in fade-in-0', closing: 'overlay animate-out fade-out-0' };

type Corner = 'tl' | 'tr' | 'bl' | 'br';

export default function App() {
  const app = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const last = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const tl = useRef<HTMLButtonElement>(null);
  const tr = useRef<HTMLButtonElement>(null);
  const bl = useRef<HTMLButtonElement>(null);
  const br = useRef<HTMLButtonElement>(null);
  const offsetStage = useRef<HTMLDivElement>(null);
  const offsetBox = useRef<HTMLDivElement>(null);
  const offsetFixed = useRef<HTMLDivElement>(null);
  // What document.activeElement is, by ref (the same names on the web and native).
  const describe = (el: Element | null) => {
    const named = (
      [
        [trigger, 'open-dialog'],
        [first, 'dialog-first'],
        [last, 'dialog-last'],
      ] as [RefObject<Element | null>, string][]
    ).find(([r]) => r.current === el);
    return named ? named[1] : el == null ? 'body' : 'another element';
  };
  const [dialog, setDialog] = useState<'closed' | 'open' | 'closing'>('closed');
  const [menu, setMenu] = useState<Corner | null>(null);
  const [showOffset, setShowOffset] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0, placement: '', placed: false });
  const [log, setLog] = useState('Open the dialog or a popover');
  const [showHeightDemo, setShowHeightDemo] = useState(false);
  const [heightExpanded, setHeightExpanded] = useState(false);
  const [heightToggleCount, setHeightToggleCount] = useState(0);
  const [heightStatus, setHeightStatus] = useState('idle');
  const heightPanel = useRef<HTMLDivElement>(null);
  const heightMidFrames = useRef(0);
  const heightRaf = useRef(0);

  useEffect(() => {
    if (!showHeightDemo || heightToggleCount === 0) return undefined;
    heightMidFrames.current = 0;
    let active = true;
    const deadline = Date.now() + 2000;
    const sample = () => {
      if (!active) return;
      const rect = heightPanel.current?.getBoundingClientRect();
      if (rect && rect.height > 44 && rect.height < 156) {
        heightMidFrames.current += 1;
      }
      if (Date.now() < deadline) {
        heightRaf.current = requestAnimationFrame(sample);
      }
    };
    heightRaf.current = requestAnimationFrame(sample);
    return () => {
      active = false;
      if (heightRaf.current) {
        cancelAnimationFrame(heightRaf.current);
        heightRaf.current = 0;
      }
    };
  }, [showHeightDemo, heightToggleCount]);

  // Dialog open: focus moves in. Closing: focus returns to the trigger, and the content waits for
  // its exit animation (none: unmounts now), as Presence does.
  useLayoutEffect(() => {
    if (dialog === 'open') {
      first.current!.focus();
      setLog('dialog open, focus: ' + describe(document.activeElement));
      return undefined;
    }
    if (dialog !== 'closing') return undefined;
    trigger.current!.focus();
    const node = content.current!;
    const name = getComputedStyle(node).animationName;
    if (name === 'none') {
      setDialog('closed');
      return undefined;
    }
    const done = (e: AnimationEvent) => {
      if (e.animationName !== name) return;
      setLog('dialog unmounted after ' + e.animationName + ', focus: ' + describe(document.activeElement));
      setDialog('closed');
    };
    node.addEventListener('animationend', done);
    return () => node.removeEventListener('animationend', done);
  }, [dialog]);

  // Tab stays inside (the page behind is inert; this loops at the ends, as FocusScope's `loop`).
  const trap = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const active = document.activeElement;
    if (!e.shiftKey && active === last.current) {
      e.preventDefault();
      first.current!.focus();
    } else if (e.shiftKey && active === first.current) {
      e.preventDefault();
      last.current!.focus();
    }
  };

  // A popover is measured and placed in the commit that mounts it.
  useLayoutEffect(() => {
    if (menu == null) return;
    let live = true;
    const anchor = { tl, tr, bl, br }[menu].current;
    place(anchor, popover.current, app.current).then(
      (p) => {
        if (live) {
          setPos({ x: p.x, y: p.y, placement: p.placement, placed: true });
          setLog(
            menu +
              ': ' +
              p.placement +
              ' at ' +
              Math.round(p.x) +
              ',' +
              Math.round(p.y) +
              ' in ' +
              Math.round(app.current!.clientWidth),
          );
        }
      },
      (e) => {
        if (live) setLog(menu + ' failed: ' + (e && e.code ? e.code + ' ' : '') + String(e && e.message));
      },
    );
    return () => {
      live = false;
    };
  }, [menu]);

  useLayoutEffect(() => {
    if (!showOffset) return;
    const stage = offsetStage.current;
    const box = offsetBox.current;
    const fixed = offsetFixed.current;
    if (!stage || !box || !fixed) return;
    const rect = box.getBoundingClientRect();
    setLog(
      `offset: ${box.offsetLeft},${box.offsetTop} ${box.offsetWidth}x${box.offsetHeight} parent=${box.offsetParent === stage ? 'stage' : 'other'} rect=${Math.round(rect.width)}x${Math.round(rect.height)} fixed=${fixed.offsetLeft},${fixed.offsetTop},${fixed.offsetParent === null ? 'null' : 'el'}`,
    );
  }, [showOffset]);

  const toggle = (id: Corner) => {
    setPos({ x: 0, y: 0, placement: '', placed: false });
    setMenu(menu === id ? null : id);
  };

  return (
    <div className="app" ref={app}>
      <div className="head">
        <h1>Element APIs</h1>
        <p className="log" data-testid="log">
          {log}
        </p>
      </div>
      <div className="page" inert={dialog === 'open'}>
        <div className="row">
          <button className="btn primary" data-testid="open-dialog" ref={trigger} onClick={() => setDialog('open')}>
            Open dialog
          </button>
          <button className="btn" onClick={() => setShowHeightDemo(true)}>
            Height transition
          </button>
        </div>
        <div className="offset-controls">
          <button className="btn" data-testid="measure-offset" onClick={() => setShowOffset((v) => !v)}>
            Measure offset
          </button>
          {showOffset && (
            <div className="offset-stage" data-testid="offset-stage" ref={offsetStage}>
              <div className="offset-wrap">
                <div className="offset-box" data-testid="offset-box" ref={offsetBox} />
              </div>
            </div>
          )}
        </div>
        <button className="btn corner tl" data-testid="anchor-tl" ref={tl} onClick={() => toggle('tl')}>
          Top left
        </button>
        <button className="btn corner tr" data-testid="anchor-tr" ref={tr} onClick={() => toggle('tr')}>
          Top right
        </button>
        <button className="btn corner bl" data-testid="anchor-bl" ref={bl} onClick={() => toggle('bl')}>
          Bottom left
        </button>
        <button className="btn corner br" data-testid="anchor-br" ref={br} onClick={() => toggle('br')}>
          Bottom right
        </button>
        {showHeightDemo && (
          <div className="height-demo">
            <button
              className="btn"
              onClick={() => {
                setHeightStatus('animating');
                setHeightExpanded((v) => !v);
                setHeightToggleCount((c) => c + 1);
              }}
            >
              Toggle height
            </button>
            <div
              className={`height-panel${heightExpanded ? ' expanded' : ''}`}
              data-testid="height-panel"
              ref={heightPanel}
              onTransitionEnd={(e) => {
                if (heightRaf.current) {
                  cancelAnimationFrame(heightRaf.current);
                  heightRaf.current = 0;
                }
                const mid = heightMidFrames.current > 0 ? 'yes' : 'no';
                setHeightStatus(`ended:${e.propertyName}:${heightExpanded ? 'expanded' : 'collapsed'}:mid=${mid}`);
              }}
            />
            <span data-testid="height-sibling">{heightStatus}</span>
          </div>
        )}
      </div>
      {showOffset && <div className="offset-fixed" data-testid="offset-fixed" ref={offsetFixed} />}
      {menu != null && (
        <div
          className={pos.placed ? 'popover placed' : 'popover'}
          data-testid="popover"
          ref={popover}
          style={{ left: pos.x + 'px', top: pos.y + 'px' }}
        >
          <p className="title">{'Placement: ' + (pos.placement || '…')}</p>
          <button className="item" data-testid="popover-close" onClick={() => setMenu(null)}>
            Close
          </button>
          <button className="item">Duplicate</button>
          <button className="item">Archive</button>
        </div>
      )}
      {dialog !== 'closed' && (
        <>
          <div className={OVERLAY[dialog]} onClick={() => setDialog('closing')}></div>
          <div
            className={DIALOG[dialog]}
            data-testid="dialog"
            role="dialog"
            aria-modal="true"
            ref={content}
            onKeyDown={trap}
          >
            <h2>Edit profile</h2>
            <p>Focus moved here. Tab stays inside; closing returns it to the trigger.</p>
            <p className="status" data-testid="dialog-status">
              {log}
            </p>
            <div className="row">
              <button className="btn" data-testid="dialog-first" ref={first} onClick={() => setDialog('closing')}>
                Cancel
              </button>
              <button className="btn" data-testid="dialog-middle">
                Preview
              </button>
              <button className="btn primary" data-testid="dialog-last" ref={last} onClick={() => setDialog('closing')}>
                Save
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
