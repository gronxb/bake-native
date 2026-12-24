/** @jsxImportSource @bake-native/react */
import { Pressable, Text, View } from '@bake-native/react';
import { useEffect, useState } from 'react';
import './styles.css';

// Throw-away page, never for `main`: bytes per commit on Android with a default font of two files. The host's
// FieldMeter reads the part from the marker field's placeholder and writes one line to logcat.
const PARTS = ['empty', 'known', 'color', 'text'] as const;
type Part = (typeof PARTS)[number];

/** One commit a frame: `color` changes only a background, `text` turns one text bold and another regular. */
function Blinker({ part }: { part: 'color' | 'text' }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let frame = requestAnimationFrame(function next() {
      setTick((n) => n + 1);
      frame = requestAnimationFrame(next);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const odd = tick % 2 === 1;
  if (part === 'color') return <View className="blinker" style={{ backgroundColor: odd ? '#2563eb' : '#16a34a' }} />;
  return (
    <View>
      <Text className="sample" style={{ fontWeight: odd ? '700' : '400' }}>Hamburgefonstiv</Text>
      <Text className="sample" style={{ fontWeight: odd ? '400' : '700' }}>Hamburgefonstiv</Text>
    </View>
  );
}

export default function App() {
  const [run, setRun] = useState<{ part: Part; n: number } | null>(null);
  return (
    <View className="page">
      {PARTS.map((part, i) => (
        <Pressable
          key={part}
          className="btn"
          style={{ left: 8 + i * 88, top: 8 }}
          accessibilityLabel={part}
          onPress={() => setRun((last) => ({ part, n: (last?.n ?? 0) + 1 }))}
        >
          <Text>{part}</Text>
        </Pressable>
      ))}
      <input className="marker" accessibilityLabel="Marker" placeholder={run ? `meter:${run.part}:${run.n}` : 'meter:none:0'} />
      <View className="slot">
        {run?.part === 'color' || run?.part === 'text' ? <Blinker key={run.n} part={run.part} /> : null}
      </View>
    </View>
  );
}
