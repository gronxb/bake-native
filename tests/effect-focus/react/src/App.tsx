/** @jsxImportSource @bake-native/react */
import { Pressable, Text, View } from '@bake-native/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// "Sound" keeps itself as the target. Another button changes `mode` in a timer, outside its event, and the
// effect moves the focus back to "Sound", as when a dialog closes. Its `onFocus` sets state, and the effect must
// still run once: "Count" writes how often it did (#801). A press can leave the focus on "Sound",
// so the other button takes it away first. An effect that starts itself again stops after `LIMIT` runs: without
// that the app hangs, and "Count" cannot say why.
const LIMIT = 10;
export default function App() {
  const [mode, setMode] = useState('');
  const [heard, setHeard] = useState(0);
  const [counted, setCounted] = useState(0);
  const runs = useRef(0);
  const target = useRef<HTMLElement>(null);
  const counting = useRef(false);
  useLayoutEffect(() => {
    if (mode !== 'Layout effect') return;
    runs.current++;
    target.current?.focus();
  }, [mode]);
  useEffect(() => {
    if (mode !== 'Effect' && mode !== 'There and back') return;
    if (++runs.current > LIMIT) return;
    target.current?.focus();
    if (mode === 'There and back') target.current?.blur();
  }, [mode]);
  return (
    <View className="page">
      <Text testID="mode">{mode || 'Ready'}</Text>
      <Text testID="state">{`Focus ${heard}`}</Text>
      <Text testID="runs">{`Runs ${counted}`}</Text>
      <View
        className="box"
        role="button"
        tabIndex={0}
        accessibilityLabel="Sound"
        onClick={(event) => {
          target.current = event.currentTarget as HTMLElement;
        }}
        onFocus={() => {
          if (counting.current) setHeard((n) => n + 1);
        }}
      >
        <Text>Sound</Text>
      </View>
      {['Layout effect', 'Effect', 'There and back'].map((name) => (
        <Pressable
          key={name}
          className="box"
          accessibilityLabel={name}
          onPress={() => {
            target.current?.blur();
            setTimeout(() => {
              counting.current = true;
              setMode(name);
            }, 50);
          }}
        >
          <Text>{name}</Text>
        </Pressable>
      ))}
      <Pressable className="box" accessibilityLabel="Count" onPress={() => setCounted(runs.current)}>
        <Text>Count</Text>
      </Pressable>
    </View>
  );
}
