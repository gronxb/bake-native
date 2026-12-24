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

  <view class="page">
    <text accessibilityRole="heading" aria-level={1} class="title">{'Transitions'}</text>
    <view class="row">
      <pressable accessibilityRole="button" class="btn primary" testID="open-dialog" onPress={() => setDialog('open')}>{'Open dialog'}</pressable>
      <pressable accessibilityRole="button" class="btn" testID="open-sheet" onPress={() => setSheet('open')}>{'Open sheet'}</pressable>
      <pressable accessibilityRole="button" class="btn danger" testID="danger">{'Delete'}</pressable>
      <pressable accessibilityRole="button" class="btn slow" testID="slow">{'Slow hover'}</pressable>
    </view>
    <view class="disclosure">
      <pressable class="summary" testID="disclosure" onPress={() => setOpen(!open)}>
        <text>{'Is it accessible?'}</text>
        <view class={open ? 'chevron open' : 'chevron'} />
      </pressable>
      @if (open) {
        <text class="panel animate-in fade-in-0">{'Yes. It adheres to the WAI-ARIA design pattern.'}</text>
      }
    </view>
    <view class={CARD[card]} testID="card" onTransitionEnd={transitioned('card')}>
      <view class="row">
        <view class="pulse" />
        <pressable accessibilityRole="button" class="btn" testID="lift" onPress={() => setLift(!lift)}>{lift ? 'Drop' : 'Lift'}</pressable>
        <pressable accessibilityRole="button" class="btn" testID="dim" onPress={() => setDim(!dim)}>{dim ? 'Undim' : 'Dim'}</pressable>
      </view>
      <view class="row">
        <text class={TINT[tint ? 'on' : 'off']} onTransitionEnd={transitioned('tint')}>{'Tinted text'}</text>
        <pressable accessibilityRole="button" class="btn" testID="tint" onPress={() => setTint(!tint)}>{tint ? 'Untint' : 'Tint'}</pressable>
      </view>
    </view>
    <text class="log" testID="log">{log}</text>
    @if (dialog !== 'closed') {
      <>
      <pressable class={OVERLAY[dialog]} accessibilityLabel="Close" onPress={() => setDialog('closing')} />
      <view
        class={DIALOG[dialog]}
        testID="dialog"
        onAnimationStart={(e) => setLog('dialog: animationstart ' + e.animationName)}
        onAnimationEnd={ended('dialog', setDialog)}
      >
        <text accessibilityRole="heading" aria-level={2} class="heading">{'Are you absolutely sure?'}</text>
        <text class="body">{'This action cannot be undone. It closes with an exit animation and unmounts on animationend.'}</text>
        <view class="row">
          <pressable accessibilityRole="button" class="btn" testID="cancel" onPress={() => setDialog('closing')}>{'Cancel'}</pressable>
          <pressable accessibilityRole="button" class="btn primary" onPress={() => setDialog('closing')}>{'Continue'}</pressable>
        </view>
      </view>
      </>
    }
    @if (sheet !== 'closed') {
      <>
      <pressable class={OVERLAY[sheet]} accessibilityLabel="Close" onPress={() => setSheet('closing')} />
      <view class={SHEET[sheet]} testID="sheet" onAnimationEnd={ended('sheet', setSheet)}>
        <text accessibilityRole="heading" aria-level={2} class="heading">{'Edit profile'}</text>
        <text class="body">{'Slides in from the right; slides out, then unmounts.'}</text>
        <pressable accessibilityRole="button" class="btn" testID="close-sheet" onPress={() => setSheet('closing')}>{'Close'}</pressable>
      </view>
      </>
    }
  </view>
}
