import { useLayoutEffect, useRef, useState } from 'octane';
import { place } from './floating.js';

// Element APIs on the JS thread (refs are element handles on native, DOM elements on the web):
// - Dialog, as Radix's Dialog / FocusScope / Presence do it: opening moves focus to its first
//   button; the page behind is `inert` and Tab loops inside; closing returns focus to the trigger;
//   the content stays mounted with its exit animation (getComputedStyle(...).animationName) and
//   unmounts on `animationend` (addEventListener on the ref). The dialog repeats the log line: with
//   aria-modal, assistive technology (and XCUITest) sees only what is inside it.
// - Popovers placed by @floating-ui/core (offset, flip, shift) from getBoundingClientRect and
//   offsetWidth / offsetHeight, read in a layout effect: positioned before the first frame.

const DIALOG = { open: 'dialog animate-in fade-in-0 zoom-in-95', closing: 'dialog animate-out fade-out-0 zoom-out-95' };
const OVERLAY = { open: 'overlay animate-in fade-in-0', closing: 'overlay animate-out fade-out-0' };

export function App() @{
  const app = useRef(null);
  const trigger = useRef(null);
  const content = useRef(null);
  const first = useRef(null);
  const last = useRef(null);
  const popover = useRef(null);
  const tl = useRef(null);
  const tr = useRef(null);
  const bl = useRef(null);
  const br = useRef(null);
  const offsetStage = useRef(null);
  const offsetBox = useRef(null);
  const offsetFixed = useRef(null);
  // What document.activeElement is, by ref (the same names on the web and native).
  const describe = (el) => {
    const named = [[trigger, 'open-dialog'], [first, 'dialog-first'], [last, 'dialog-last']].find(([r]) => r.current === el);
    return named ? named[1] : el == null ? 'body' : 'another element';
  };
  // 'closed' | 'open' | 'closing'
  const [dialog, setDialog] = useState('closed');
  const [menu, setMenu] = useState(null);
  const [showOffset, setShowOffset] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0, placement: '', placed: false });
  const [log, setLog] = useState('Open the dialog or a popover');

  // Dialog open: focus moves in. Closing: focus returns to the trigger, and the content waits for
  // its exit animation (none: unmounts now), as Presence does.
  useLayoutEffect(() => {
    if (dialog === 'open') {
      first.current.focus();
      setLog('dialog open, focus: ' + describe(document.activeElement));
      return undefined;
    }
    if (dialog !== 'closing') return undefined;
    trigger.current.focus();
    const node = content.current;
    const name = getComputedStyle(node).animationName;
    if (name === 'none') {
      setDialog('closed');
      return undefined;
    }
    const done = (e) => {
      if (e.animationName !== name) return;
      setLog('dialog unmounted after ' + e.animationName + ', focus: ' + describe(document.activeElement));
      setDialog('closed');
    };
    node.addEventListener('animationend', done);
    return () => node.removeEventListener('animationend', done);
  }, [dialog]);

  // Tab stays inside (the page behind is inert; this loops at the ends, as FocusScope's `loop`).
  const trap = (e) => {
    if (e.key !== 'Tab') return;
    const active = document.activeElement;
    if (!e.shiftKey && active === last.current) {
      e.preventDefault();
      first.current.focus();
    } else if (e.shiftKey && active === first.current) {
      e.preventDefault();
      last.current.focus();
    }
  };

  // A popover is measured and placed in the commit that mounts it.
  useLayoutEffect(() => {
    if (menu == null) return;
    let live = true;
    const anchor = { tl, tr, bl, br }[menu].current;
    place(anchor, popover.current, app.current).then((p) => {
      if (live) {
        setPos({ x: p.x, y: p.y, placement: p.placement, placed: true });
        setLog(menu + ': ' + p.placement + ' at ' + Math.round(p.x) + ',' + Math.round(p.y) + ' in ' + Math.round(app.current.clientWidth));
      }
    }, (e) => {
      if (live) setLog(menu + ' failed: ' + (e && e.code ? e.code + ' ' : '') + String(e && e.message));
    });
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
      'offset: ' +
        box.offsetLeft +
        ',' +
        box.offsetTop +
        ' ' +
        box.offsetWidth +
        'x' +
        box.offsetHeight +
        ' parent=' +
        (box.offsetParent === stage ? 'stage' : 'other') +
        ' rect=' +
        Math.round(rect.width) +
        'x' +
        Math.round(rect.height) +
        ' fixed=' +
        fixed.offsetLeft +
        ',' +
        fixed.offsetTop +
        ',' +
        (fixed.offsetParent === null ? 'null' : 'el'),
    );
  }, [showOffset]);

  const toggle = (id) => {
    setPos({ x: 0, y: 0, placement: '', placed: false });
    setMenu(menu === id ? null : id);
  };

  <div class="app" ref={app}>
    <div class="head">
      <h1>{'Element APIs'}</h1>
      <p class="log" data-testid="log">{log}</p>
    </div>
    <div class="page" inert={dialog === 'open'}>
      <div class="row">
        <button class="btn primary" data-testid="open-dialog" ref={trigger} onClick={() => setDialog('open')}>{'Open dialog'}</button>
        <button class="btn" data-testid="measure-offset" onClick={() => setShowOffset((v) => !v)}>{'Measure offset'}</button>
      </div>
      @if (showOffset) {
        <div class="offset-stage" data-testid="offset-stage" ref={offsetStage}>
          <div class="offset-wrap">
            <div class="offset-box" data-testid="offset-box" ref={offsetBox}></div>
          </div>
        </div>
      }
      <button class="btn corner tl" data-testid="anchor-tl" ref={tl} onClick={() => toggle('tl')}>{'Top left'}</button>
      <button class="btn corner tr" data-testid="anchor-tr" ref={tr} onClick={() => toggle('tr')}>{'Top right'}</button>
      <button class="btn corner bl" data-testid="anchor-bl" ref={bl} onClick={() => toggle('bl')}>{'Bottom left'}</button>
      <button class="btn corner br" data-testid="anchor-br" ref={br} onClick={() => toggle('br')}>{'Bottom right'}</button>
    </div>
    @if (showOffset) {
      <div class="offset-fixed" data-testid="offset-fixed" ref={offsetFixed}></div>
    }
    @if (menu != null) {
      <div
        class={pos.placed ? 'popover placed' : 'popover'}
        data-testid="popover"
        ref={popover}
        style={{ left: pos.x + 'px', top: pos.y + 'px' }}
      >
        <p class="title">{'Placement: ' + (pos.placement || '…')}</p>
        <button class="item" data-testid="popover-close" onClick={() => setMenu(null)}>{'Close'}</button>
        <button class="item">{'Duplicate'}</button>
        <button class="item">{'Archive'}</button>
      </div>
    }
    @if (dialog !== 'closed') {
      <>
      <div class={OVERLAY[dialog]} onClick={() => setDialog('closing')}></div>
      <div class={DIALOG[dialog]} data-testid="dialog" role="dialog" aria-modal="true" ref={content} onKeyDown={trap}>
        <h2>{'Edit profile'}</h2>
        <p>{'Focus moved here. Tab stays inside; closing returns it to the trigger.'}</p>
        <p class="status" data-testid="dialog-status">{log}</p>
        <div class="row">
          <button class="btn" data-testid="dialog-first" ref={first} onClick={() => setDialog('closing')}>{'Cancel'}</button>
          <button class="btn" data-testid="dialog-middle">{'Preview'}</button>
          <button class="btn primary" data-testid="dialog-last" ref={last} onClick={() => setDialog('closing')}>{'Save'}</button>
        </div>
      </div>
      </>
    }
  </div>
}
