import { Pressable, Text, View } from '@bake-native/react';
import { useCallback, useEffect, useRef, useState } from 'react';

// `onLayout` gives its own box another height on every call, so the layout never settles. The app must go on:
// frames run, and a press is answered.
export default function App() {
  const [running, setRunning] = useState(false);
  const [height, setHeight] = useState(40);
  const [taps, setTaps] = useState(0);
  const [report, setReport] = useState('');
  const calls = useRef(0);
  const frames = useRef(0);
  const flip = useCallback(() => {
    calls.current += 1;
    setHeight((now) => (now === 40 ? 60 : 40));
  }, []);
  useEffect(() => {
    if (!running) return;
    let id = requestAnimationFrame(function count() {
      frames.current += 1;
      id = requestAnimationFrame(count);
    });
    return () => cancelAnimationFrame(id);
  }, [running]);
  return (
    <View className="page">
      <Pressable className="button" accessibilityLabel="Start" onPress={() => setRunning(true)}>
        <Text>Start</Text>
      </Pressable>
      <Pressable
        className="button"
        accessibilityLabel="Tap"
        onPress={() => {
          setTaps(taps + 1);
          setReport(calls.current + ' calls in ' + frames.current + ' frames');
        }}
      >
        <Text>Tap</Text>
      </Pressable>
      <Text testID="taps">{'Taps ' + taps}</Text>
      <Text testID="report">{report || 'No report'}</Text>
      {running ? <View className="box" style={{ height }} onLayout={flip} /> : null}
    </View>
  );
}
