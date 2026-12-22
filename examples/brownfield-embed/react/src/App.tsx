import { useEffect, useRef, useState } from 'react';
import { host, Modal, NativeModuleRegistry, Pressable, Text, View, type ViewRef } from '@bake-native/react';
import '../../src/styles.css';

// The React section the Brownfield app's React tab places in the middle of its native order screen
// (UIKit on iOS, Android Views on Android): the live delivery card of examples/brownfield-embed
// (src/App.tsrx), on the same stylesheet. The host drives it both ways: native -> JS with the host
// event `speed` ('standard' | 'express', the native segmented control), JS -> native with the
// screen's own module, native.OrderScreen.setTip(dollars) and .setDropOff(atDoor), called from
// handlers only (the build-time bake has no native modules, and on the web there is none).
//
// Only the order screen: a React build always bakes its first screen, and the bake has no native
// module to tell the home screen's steps chart from this card, so one bundle draws one card.
// Each call is guarded with `hasNative('OrderScreen')`, which keeps the module optional for the
// boot check (manifest.json `requires.optionalNativeModules`) and for the shell's generated
// `BakeNativeBundleModules.root(...)`.

/** The change cue, React side: the same phases as the Octane card's (see its App.tsrx). */
const HEADLINE = { '': 'headline', pop: 'headline pop', hold: 'headline hold' } as const;

function usePulse(): [keyof typeof HEADLINE, () => void] {
  const [phase, setPhase] = useState<keyof typeof HEADLINE>('');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const fire = () => {
    timers.current.forEach(clearTimeout);
    setPhase('pop');
    timers.current = [setTimeout(() => setPhase('hold'), 150), setTimeout(() => setPhase(''), 300)];
  };
  return [phase, fire];
}

function useNote(ms = 1500): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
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

export default function App() {
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>('standard');
  const [door, setDoor] = useState(true);
  const [tip, setTip] = useState(0);
  const [pulse, firePulse] = usePulse();
  const [fromNative, showFromNative] = useNote();
  const [sent, showSent] = useNote();
  const courierRef = useRef<ViewRef>(null);
  const [cover, setCover] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  useEffect(
    () =>
      host.on('speed', (s: unknown) => {
        setSpeed(s === 'express' ? 'express' : 'standard');
        firePulse();
        showFromNative();
      }),
    [],
  );
  const s = SPEEDS[speed];

  return (
    <View className="page">
      <View accessibilityRole="region" className="card" accessibilityLabel="Live delivery">
        <View className="top">
          <Text className="eyebrow">Live delivery · drawn by React</Text>
          <View className={fromNative ? 'from on' : 'from'} aria-hidden={fromNative ? 'false' : 'true'}>
            Updated from native
          </View>
        </View>
        <View className={HEADLINE[pulse]}>
          <Text className="big">{'Arriving ' + s.eta}</Text>
          <Text className="muted">{s.away}</Text>
        </View>
        <View className="steps" accessibilityRole="list">
          {STEPS.map((name, i) => (
            <View key={name} className={i <= s.step ? 'step done' : 'step'} accessibilityRole="listitem">
              <View className="dot" />
              <Text className="step-label">{name}</Text>
            </View>
          ))}
        </View>
        <Pressable
          ref={courierRef}
          testID="embed-measure-target"
          className="courier"
          accessibilityLabel="Min-jun K."
          onPress={() => {
            courierRef.current?.measureInWindow((x, y, width, height) => setCover({ x, y, width, height }));
          }}
        >
          <View className="avatar">
            <Text className="initials">MK</Text>
          </View>
          <View className="who">
            <Text className="name">Min-jun K.</Text>
            <Text className="muted">{speed === 'express' ? 'Express courier · e-bike' : 'Courier · van'}</Text>
          </View>
        </Pressable>
        <Pressable
          className={door ? 'option on' : 'option'}
          aria-pressed={door ? 'true' : 'false'}
          onPress={() => {
            setDoor(!door);
            const orderScreen = NativeModuleRegistry.get<{ setDropOff(atDoor: boolean): void }>('OrderScreen');
            if (orderScreen) {
              orderScreen.setDropOff(!door);
              showSent();
            }
          }}
        >
          <Text className="option-label">Leave at the door</Text>
          <Text className="option-state">{door ? 'On' : 'Off'}</Text>
        </Pressable>
        <View className="tips" accessibilityRole="group" accessibilityLabel="Tip">
          {TIPS.map((t) => (
            <Pressable
              key={t}
              className={t === tip ? 'tip on' : 'tip'}
              aria-pressed={t === tip ? 'true' : 'false'}
              onPress={() => {
                setTip(t);
                const orderScreen = NativeModuleRegistry.get<{ setTip(dollars: number): void }>('OrderScreen');
                if (orderScreen) {
                  orderScreen.setTip(t);
                  showSent();
                }
              }}
            >
              {t === 0 ? 'No tip' : '$' + t}
            </Pressable>
          ))}
        </View>
        <Text className={sent ? 'hint sent' : 'hint'} accessibilityRole="status">
          {sent ? '↑ Sent to native' : 'The tip and drop-off update your order above'}
        </Text>
        <Modal visible={cover !== null} transparent onRequestClose={() => setCover(null)}>
          <View style={{ flex: 1 }}>
            {cover ? (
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
                  {`CardRect ${cover.x.toFixed(2)},${cover.y.toFixed(2)},${cover.width.toFixed(2)},${cover.height.toFixed(2)}`}
                </Text>
                <Pressable accessibilityLabel="Close card overlay" onPress={() => setCover(null)}>
                  <Text>Close</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        </Modal>
      </View>
    </View>
  );
}
