import { Pressable, Text, View } from '@bake-native/react';
import { useState, type PointerEvent, type TransitionEvent } from 'react';
import '../../src/styles.css';

// The React version of examples/drag-card (src/App.tsrx), on the same stylesheet: drag the top
// card. Pointer events and pointer capture move it; on release the velocity of the last 100 ms
// decides: fling it away, or let the CSS transition snap it back.
const CARDS = [
  { id: 1, title: 'Lisbon', color: '#ef4444' },
  { id: 2, title: 'Kyoto', color: '#f59e0b' },
  { id: 3, title: 'Oslo', color: '#10b981' },
  { id: 4, title: 'Lima', color: '#3b82f6' },
  { id: 5, title: 'Accra', color: '#8b5cf6' },
];
/** px/ms: a flick this fast leaves whatever the distance. */
const FLING_VELOCITY = 0.6;
/** px: a slow drag this far leaves too. */
const FLING_DISTANCE = 120;

type Sample = { x: number; t: number };
type Drag = { id: number; startX: number; dx: number; samples: Sample[] };

/** Velocity (px/ms) of the samples in the last 100 ms. */
export function releaseVelocity(samples: Sample[]) {
  const last = samples[samples.length - 1];
  if (!last) return 0;
  const recent = samples.filter((s) => last.t - s.t <= 100);
  const first = recent[0];
  const dt = last.t - first.t;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}

export default function App() {
  const [index, setIndex] = useState(0);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  // The gesture in progress: mutable, so every pointermove sees the latest samples whether or
  // not a render ran in between.
  const [gesture] = useState<{ drag: Drag | null }>(() => ({ drag: null }));
  const [last, setLast] = useState('Drag the card');
  const [inlineActive, setInlineActive] = useState(false);
  const [inlineDone, setInlineDone] = useState('Inline idle');
  const [inlineTracker] = useState<{ props: string[] }>(() => ({ props: [] }));

  const triggerInlineTransition = () => {
    inlineTracker.props = [];
    setTimeout(() => {
      setInlineActive(true);
    }, 20);
  };
  const onInlineTransitionEnd = (e: TransitionEvent<Element>) => {
    const prop = e.propertyName || '';
    if ((prop === 'opacity' || prop === 'transform') && !inlineTracker.props.includes(prop)) {
      inlineTracker.props.push(prop);
      inlineTracker.props.sort();
      setInlineDone('Inline done: ' + inlineTracker.props.join(','));
    }
  };

  const down = (e: PointerEvent<Element>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.drag = { id: e.pointerId, startX: e.clientX, dx: 0, samples: [{ x: e.clientX, t: e.timeStamp }] };
    setDragging(true);
  };
  const move = (e: PointerEvent<Element>) => {
    const drag = gesture.drag;
    if (!drag || e.pointerId !== drag.id) return;
    drag.samples.push({ x: e.clientX, t: e.timeStamp });
    if (drag.samples.length > 12) drag.samples.shift();
    drag.dx = e.clientX - drag.startX;
    setDx(drag.dx);
  };
  const up = (e: PointerEvent<Element>) => {
    const drag = gesture.drag;
    if (!drag || e.pointerId !== drag.id) return;
    drag.samples.push({ x: e.clientX, t: e.timeStamp });
    const v = releaseVelocity(drag.samples);
    const dx = drag.dx;
    const away = Math.abs(v) > FLING_VELOCITY || Math.abs(dx) > FLING_DISTANCE;
    setDragging(false);
    gesture.drag = null;
    if (away) {
      const dir = (Math.abs(v) > FLING_VELOCITY ? v : dx) > 0 ? 1 : -1;
      setLast((dir > 0 ? 'Kept ' : 'Skipped ') + CARDS[index % CARDS.length].title + ' at ' + v.toFixed(2) + ' px/ms');
      setDx(dir * 600);
      setTimeout(() => {
        setIndex(index + 1);
        setDx(0);
      }, 260);
    } else {
      setLast('Back (' + v.toFixed(2) + ' px/ms)');
      setDx(0);
    }
  };
  const cancel = () => {
    setDragging(false);
    gesture.drag = null;
    setDx(0);
  };

  const top = CARDS[index % CARDS.length];
  const next = CARDS[(index + 1) % CARDS.length];
  return (
    <View className="page">
      <Text className="hint">{'Card ' + (index + 1) + ' · fling or drag past ' + FLING_DISTANCE + ' px'}</Text>
      <View className="deck">
        <View className="card under" style={{ backgroundColor: next.color }}>
          {next.title}
        </View>
        <View
          className={dragging ? 'card dragging' : 'card'}
          testID="top-card"
          style={{ backgroundColor: top.color, transform: 'translateX(' + dx + 'px) rotate(' + dx / 20 + 'deg)' }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={cancel}
        >
          {top.title}
        </View>
      </View>
      <Text className="log" testID="log">
        {last}
      </Text>
      <View className="actions">
        <Pressable
          className="reset"
          onPress={() => {
            setIndex(0);
            setDx(0);
            setLast('Drag the card');
            inlineTracker.props = [];
            setInlineActive(false);
            setInlineDone('Inline idle');
          }}
        >
          Start over
        </Pressable>
        <Pressable className="reset" testID="inline-kick-btn" onPress={triggerInlineTransition}>
          Inline transition
        </Pressable>
      </View>
      <View className="inline-kick">
        <View className="inline-kick-track" testID="inline-kick-track">
          <View
            className="inline-kick-box"
            testID="inline-kick-target"
            style={{
              transform: 'translateX(' + (inlineActive ? 60 : 0) + 'px)',
              opacity: inlineActive ? 1 : 0.25,
            }}
            onTransitionEnd={onInlineTransitionEnd}
          />
        </View>
        <Text className="log" testID="inline-kick-status">
          {inlineDone}
        </Text>
      </View>
    </View>
  );
}
