/** @jsxImportSource @bake-native/react */
import { Pressable, ScrollView, Text, View } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';
import './styles.css';

// Throw-away page of #844, never for `main`: bytes and layout passes of a text field on Android. The host's
// FieldMeter reads the part from the marker field's placeholder and writes one line to logcat.
const PARTS = ['empty', 'known', 'line', 'area', 'controlled', 'idle', 'commits', 'scroll'] as const;
type Part = (typeof PARTS)[number];
const long = '0123456789'.repeat(20);

function Field({ part }: { part: Part }) {
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  useEffect(() => {
    if (part !== 'empty' && part !== 'known') ref.current?.focus();
  }, [part]);
  const plain = { autoCapitalize: 'none', autoCorrect: false } as const;
  if (part === 'area') return <input ref={ref} multiline={true} className="area" accessibilityLabel="Field" {...plain} />;
  if (part === 'controlled')
    return <input ref={ref} className="field" accessibilityLabel="Field" value={value} onChangeText={setValue} {...plain} />;
  const filled = part === 'idle' || part === 'commits' || part === 'scroll';
  return <input ref={ref} className="field" accessibilityLabel="Field" defaultValue={filled ? long : ''} {...plain} />;
}

/** Another view that gets a new colour in every frame: one commit a frame that leaves the field alone. */
function Blinker({ on }: { on: boolean }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let frame = requestAnimationFrame(function next() {
      setTick((n) => n + 1);
      frame = requestAnimationFrame(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [on]);
  return <View className="blinker" style={{ backgroundColor: tick % 2 ? '#2563eb' : '#16a34a' }} />;
}

export default function App() {
  const [run, setRun] = useState<{ part: Part; n: number } | null>(null);
  return (
    <View className="page">
      {PARTS.map((part, i) => (
        <Pressable
          key={part}
          className="btn"
          style={{ left: 8 + (i % 4) * 88, top: 8 + Math.floor(i / 4) * 48 }}
          accessibilityLabel={part}
          onPress={() => setRun((last) => ({ part, n: (last?.n ?? 0) + 1 }))}
        >
          <Text>{part}</Text>
        </Pressable>
      ))}
      <input className="marker" accessibilityLabel="Marker" placeholder={run ? `meter:${run.part}:${run.n}` : 'meter:none:0'} />
      <View className="slot">{run ? <Field key={run.n} part={run.part} /> : null}</View>
      <Blinker on={run?.part === 'commits'} />
      <ScrollView className="scroll">
        {Array.from({ length: 60 }, (_, i) => (
          <Text key={i} className="row">{`Row ${i + 1}`}</Text>
        ))}
      </ScrollView>
    </View>
  );
}
