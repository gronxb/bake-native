import { useState } from 'octane';

// The motion shadcn/ui ships, on every target (see styles.css):
// - buttons: transition-colors on hover / press, a focus ring (box-shadow);
// - Dialog and Sheet: tw-animate enter / exit keyframes; on close the element stays mounted with
//   the exit animation and unmounts on `animationend` (what Radix's Presence does);
// - a disclosure that turns its chevron and fades its panel (transform / opacity, not height);
// - a card that lifts (box-shadow, border-color) and dims (filter on web, opacity on native), a pulsing dot (keyframes).

// Class strings by state ('open' | 'closing'): tw-animate's data-[state=open] / closed variants.
const OVERLAY = { open: 'overlay animate-in fade-in-0', closing: 'overlay animate-out fade-out-0' };
const DIALOG = { open: 'dialog animate-in fade-in-0 zoom-in-95 blur-in', closing: 'dialog animate-out fade-out-0 zoom-out-95' };
const SHEET = { open: 'sheet animate-in slide-in-from-right', closing: 'sheet animate-out slide-out-to-right' };
const CARD = { none: 'card', lift: 'card lift', dim: 'card dim', both: 'card lift dim' };
const TINT = { off: 'tint', on: 'tint on' };

export function App() @{
  // 'closed' | 'open' | 'closing'
  const [dialog, setDialog] = useState('closed');
  const [sheet, setSheet] = useState('closed');
  const [open, setOpen] = useState(false);
  const [lift, setLift] = useState(false);
  const [dim, setDim] = useState(false);
  const [tint, setTint] = useState(false);
  const [log, setLog] = useState('Tap a button');

  const ended = (which, set) => (e) => {
    setLog(which + ': ' + e.type + ' ' + e.animationName + ' ' + e.elapsedTime + 's');
    if (e.animationName === 'exit') set('closed');
  };
  const card = lift ? (dim ? 'both' : 'lift') : dim ? 'dim' : 'none';
  const transitioned = (which) => (e) => setLog(which + ': ' + e.type + ' ' + e.propertyName + ' ' + e.elapsedTime + 's');

  <div class="page">
    <h1>{'Transitions'}</h1>
    <div class="row">
      <button class="btn primary" data-testid="open-dialog" onClick={() => setDialog('open')}>{'Open dialog'}</button>
      <button class="btn" data-testid="open-sheet" onClick={() => setSheet('open')}>{'Open sheet'}</button>
      <button class="btn danger" data-testid="danger">{'Delete'}</button>
      <button class="btn slow" data-testid="slow">{'Slow hover'}</button>
    </div>
    <div class="disclosure">
      <div class="summary" data-testid="disclosure" onClick={() => setOpen(!open)}>
        <span>{'Is it accessible?'}</span>
        <div class={open ? 'chevron open' : 'chevron'}></div>
      </div>
      @if (open) {
        <div class="panel animate-in fade-in-0">{'Yes. It adheres to the WAI-ARIA design pattern.'}</div>
      }
    </div>
    <div class={CARD[card]} data-testid="card" onTransitionEnd={transitioned('card')}>
      <div class="row">
        <div class="pulse"></div>
        <button class="btn" data-testid="lift" onClick={() => setLift(!lift)}>{lift ? 'Drop' : 'Lift'}</button>
        <button class="btn" data-testid="dim" onClick={() => setDim(!dim)}>{dim ? 'Undim' : 'Dim'}</button>
      </div>
      <div class="row">
        <span class={TINT[tint ? 'on' : 'off']} onTransitionEnd={transitioned('tint')}>{'Tinted text'}</span>
        <button class="btn" data-testid="tint" onClick={() => setTint(!tint)}>{tint ? 'Untint' : 'Tint'}</button>
      </div>
    </div>
    <p class="log" data-testid="log">{log}</p>
    @if (dialog !== 'closed') {
      <>
      <div class={OVERLAY[dialog]} onClick={() => setDialog('closing')}></div>
      <div
        class={DIALOG[dialog]}
        data-testid="dialog"
        onAnimationStart={(e) => setLog('dialog: animationstart ' + e.animationName)}
        onAnimationEnd={ended('dialog', setDialog)}
      >
        <h2>{'Are you absolutely sure?'}</h2>
        <p>{'This action cannot be undone. It closes with an exit animation and unmounts on animationend.'}</p>
        <div class="row">
          <button class="btn" data-testid="cancel" onClick={() => setDialog('closing')}>{'Cancel'}</button>
          <button class="btn primary" onClick={() => setDialog('closing')}>{'Continue'}</button>
        </div>
      </div>
      </>
    }
    @if (sheet !== 'closed') {
      <>
      <div class={OVERLAY[sheet]} onClick={() => setSheet('closing')}></div>
      <div class={SHEET[sheet]} data-testid="sheet" onAnimationEnd={ended('sheet', setSheet)}>
        <h2>{'Edit profile'}</h2>
        <p>{'Slides in from the right; slides out, then unmounts.'}</p>
        <button class="btn" data-testid="close-sheet" onClick={() => setSheet('closing')}>{'Close'}</button>
      </div>
      </>
    }
  </div>
}
