import { useEffect, useRef, useState } from 'octane';
import { hasNative, host, Modal, NativeModuleRegistry, Pressable, Text, View } from '@bake-native/octane';
import { Gallery } from './Gallery.tsrx';

// The Octane section examples/ios-brownfield places in the middle of its own screens (not a
// whole screen): a card sized to its content, on a transparent page, so the native screen's
// background shows around it. The host picks the card with the `variant` root prop and drives
// it both ways: native -> JS with host events (`root.send`, `host.on` here), JS -> native with a
// native module the screen registers on its view (`native.<Module>`, called from handlers only:
// the build-time snapshot has no native modules, and on the web there is none).
//
// One bundle serves both screens, and each screen registers only its own module, so each call
// is guarded with `hasNative('<Module>')`: that marks the module optional for the boot check
// (manifest.json `requires.nativeModules`), which would otherwise refuse to launch a screen that
// does not register every module the bundle calls.
//
//   delivery  the UIKit order screen: live delivery steps, courier, a drop-off choice and a tip
//             in: host event `speed` ('standard' | 'express', the native segmented control)
//             out: native.OrderScreen.setTip(dollars), .setDropOff(atDoor) (the native summary)
//   activity  the SwiftUI home screen: a week or month of steps as bars, tap one for its value
//             in: host event `range` ('week' | 'month', the SwiftUI picker)
//             out: native.ActivityScreen.showDay(day, steps), .clearDay() (the SwiftUI greeting)

// `variant`, the host's root prop: a parameter with a default, as a baked first screen needs (the
// host's props arrive right after the first commit). Without it (examples/android-brownfield:
// Android roots take no initial props yet) the screen's own module says which screen this is.
export function App({ variant = hasNative('ActivityScreen') ? 'activity' : 'delivery' }) @{
  <View class="page">
    @if (hasNative('GalleryScreen')) {
      <Gallery />
    } @else if (variant === 'activity') {
      <StepsCard />
    } @else {
      <DeliveryCard />
    }
  </View>
}

/**
 * The change cue, Octane side: `pulse` washes the value the native screen just changed in accent
 * and bounces it (`pop` 150 ms, `hold`, then the wash fades over 800 ms: CSS transitions on
 * background-color and transform); `note` shows a short-lived flag (1.5 s). The native side
 * (ChangeCue.swift) does the same for what this card changes there.
 */
/** The headline's class for each pulse phase (a finite literal set: strict AOT). */
const HEADLINE = { '': 'headline', pop: 'headline pop', hold: 'headline hold' };

function usePulse() {
  const [phase, setPhase] = useState('');
  const timers = useRef([]);
  const fire = () => {
    timers.current.forEach(clearTimeout);
    setPhase('pop');
    timers.current = [setTimeout(() => setPhase('hold'), 150), setTimeout(() => setPhase(''), 300)];
  };
  return [phase, fire];
}

function useNote(ms = 1500) {
  const [on, setOn] = useState(false);
  const timer = useRef(0);
  const show = () => {
    clearTimeout(timer.current);
    setOn(true);
    timer.current = setTimeout(() => setOn(false), ms);
  };
  return [on, show];
}

const STEPS = ['Packed', 'Shipped', 'On the way', 'Delivered'];
const SPEEDS = {
  standard: { eta: '2:40 PM', away: '38 min away', step: 2 },
  express: { eta: '1:55 PM', away: '12 min away', step: 2 },
};
const TIPS = [0, 2, 5];

function DeliveryCard() @{
  const [speed, setSpeed] = useState('standard');
  const [door, setDoor] = useState(true);
  const [tip, setTip] = useState(0);
  const [pulse, firePulse] = usePulse();
  const [fromNative, showFromNative] = useNote();
  const [sent, showSent] = useNote();
  const courierRef = useRef(null);
  const [cover, setCover] = useState(null);
  useEffect(() => host.on('speed', (s) => {
    setSpeed(s === 'express' ? 'express' : 'standard');
    firePulse();
    showFromNative();
  }), []);
  const s = SPEEDS[speed];

  <View accessibilityRole="region" class="card" accessibilityLabel="Live delivery">
    <View class="top">
      <Text class="eyebrow">{'Live delivery · drawn by Octane'}</Text>
      <View class={fromNative ? 'from on' : 'from'} aria-hidden={fromNative ? 'false' : 'true'}>{'Updated from native'}</View>
    </View>
    <View class={HEADLINE[pulse]}>
      <Text class="big">{'Arriving ' + s.eta}</Text>
      <Text class="muted">{s.away}</Text>
    </View>
    <View class="steps" accessibilityRole="list">
      @for (const [i, name] of STEPS.entries(); key name) {
        <View class={i <= s.step ? 'step done' : 'step'} accessibilityRole="listitem">
          <View class="dot" />
          <Text class="step-label">{name}</Text>
        </View>
      }
    </View>
    <Pressable
      ref={courierRef}
      testID="embed-measure-target"
      class="courier"
      accessibilityLabel="Min-jun K."
      onPress={() => {
        courierRef.current?.measureInWindow((x, y, width, height) => setCover({ x, y, width, height }));
      }}
    >
      <View class="avatar"><Text class="initials">{'MK'}</Text></View>
      <View class="who">
        <Text class="name">{'Min-jun K.'}</Text>
        <Text class="muted">{speed === 'express' ? 'Express courier · e-bike' : 'Courier · van'}</Text>
      </View>
    </Pressable>
    <Pressable class={door ? 'option on' : 'option'} aria-pressed={door ? 'true' : 'false'} onPress={() => { setDoor(!door); const orderScreen = NativeModuleRegistry.get('OrderScreen'); if (orderScreen) { orderScreen.setDropOff(!door); showSent(); } }}>
      <Text class="option-label">{'Leave at the door'}</Text>
      <Text class="option-state">{door ? 'On' : 'Off'}</Text>
    </Pressable>
    <View class="tips" accessibilityRole="group" accessibilityLabel="Tip">
      @for (const t of TIPS; key t) {
        <Pressable class={t === tip ? 'tip on' : 'tip'} aria-pressed={t === tip ? 'true' : 'false'} onPress={() => { setTip(t); const orderScreen = NativeModuleRegistry.get('OrderScreen'); if (orderScreen) { orderScreen.setTip(t); showSent(); } }}>
          {t === 0 ? 'No tip' : '$' + t}
        </Pressable>
      }
    </View>
    <Text class={sent ? 'hint sent' : 'hint'} accessibilityRole="status">{sent ? '↑ Sent to native' : 'The tip and drop-off update your order above'}</Text>
    <Modal visible={cover !== null} transparent onRequestClose={() => setCover(null)}>
      <View style={{ flex: 1 }}>
        @if (cover) {
          <View
            testID="embed-measure-cover"
            style={{
              position: 'absolute',
              left: cover.x,
              top: cover.y,
              width: cover.width,
              height: cover.height,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              overflow: 'hidden',
              backgroundColor: 'rgba(22, 163, 74, 0.35)',
            }}
          >
            <Text testID="embed-measure-reading">
              {'CardRect ' + cover.x.toFixed(2) + ',' + cover.y.toFixed(2) + ',' + cover.width.toFixed(2) + ',' + cover.height.toFixed(2)}
            </Text>
            <Pressable accessibilityLabel="Close card overlay" onPress={() => setCover(null)}>
              <Text>{'Close'}</Text>
            </Pressable>
          </View>
        }
      </View>
    </Modal>
  </View>
}

/** 12345 -> "12,345" (no Intl needed). */
const grouped = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const WEEK = [{ d: 'Mon', v: 6200 }, { d: 'Tue', v: 8400 }, { d: 'Wed', v: 5100 }, { d: 'Thu', v: 9800 },
  { d: 'Fri', v: 7300 }, { d: 'Sat', v: 11200 }, { d: 'Sun', v: 4600 }];
const MONTH = [{ d: 'W1', v: 48200 }, { d: 'W2', v: 52900 }, { d: 'W3', v: 41700 }, { d: 'W4', v: 57400 }];

function StepsCard() @{
  const [range, setRange] = useState('week');
  const [picked, setPicked] = useState(-1);
  const [pulse, firePulse] = usePulse();
  const [fromNative, showFromNative] = useNote();
  const [sent, showSent] = useNote();
  useEffect(() => host.on('range', (r) => {
    setRange(r === 'month' ? 'month' : 'week');
    setPicked(-1);
    firePulse();
    showFromNative();
    NativeModuleRegistry.get('ActivityScreen')?.clearDay();
  }), []);
  const data = range === 'month' ? MONTH : WEEK;
  const max = Math.max(...data.map((x) => x.v));
  const total = data.reduce((a, x) => a + x.v, 0);
  const shown = picked >= 0 ? data[picked] : null;

  <View accessibilityRole="region" class="card" accessibilityLabel="Steps">
    <View class="top">
      <Text class="eyebrow">{'Steps · drawn by Octane'}</Text>
      <View class={fromNative ? 'from on' : 'from'} aria-hidden={fromNative ? 'false' : 'true'}>{'Updated from native'}</View>
    </View>
    <View class={HEADLINE[pulse]}>
      <Text class="big">{grouped(shown ? shown.v : total)}</Text>
      <Text class="muted">{shown ? shown.d : range === 'month' ? 'this month' : 'this week'}</Text>
    </View>
    <View class="bars" accessibilityRole="list">
      @for (const [i, x] of data.entries(); key x.d) {
        <Pressable class={i === picked ? 'bar-col on' : 'bar-col'} accessibilityLabel={x.d + ' ' + x.v} onPress={() => {
          const next = i === picked ? -1 : i;
          setPicked(next);
          const activityScreen = NativeModuleRegistry.get('ActivityScreen');
          if (activityScreen) {
            if (next < 0) activityScreen.clearDay(); else activityScreen.showDay(x.d, x.v);
            showSent();
          }
        }}>
          <View class="bar-track">
            <View class="bar" style={{ height: Math.round((x.v / max) * 96) + 'px' }} />
          </View>
          <Text class="bar-label">{x.d}</Text>
        </Pressable>
      }
    </View>
    <Text class={sent ? 'hint sent' : 'hint'} accessibilityRole="status">{sent ? '↑ Sent to native' : range === 'month' ? 'Tap a bar: the greeting above shows its week' : 'Tap a bar: the greeting above shows its day'}</Text>
  </View>
}
