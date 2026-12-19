import './styles.css';
import { Pressable, Text, View } from '@bake-native/octane';
import { useEffect, useRef, useState } from 'octane';

// document.visibilityState, document.hidden and visibilitychange (tests/e2e/page-visibility): the
// app going to the background is a hidden tab, coming back a visible one. The first render reads
// the state too: always "visible", on the web and in a baked first screen.
const first = document.visibilityState;
const log: string[] = [];

export function App() @{
  const [text, setText] = useState('changes: none');
  const [now, setNow] = useState(document.visibilityState);
  const [listening, setListening] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [revealEnded, setRevealEnded] = useState(0);
  const [stepOpacity, setStepOpacity] = useState(0);
  const [stepEnded, setStepEnded] = useState(0);
  const listenerRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const changed = () => {
      log.push(`${document.visibilityState}/${document.hidden}`);
      setNow(document.visibilityState);
      setText(`changes: ${log.join(' ')}`);
    };
    listenerRef.current = changed;
    document.addEventListener('visibilitychange', changed);
    return () => {
      document.removeEventListener('visibilitychange', changed);
      if (listenerRef.current === changed) listenerRef.current = null;
    };
  }, []);
  const stopListening = () => {
    if (listenerRef.current) {
      document.removeEventListener('visibilitychange', listenerRef.current);
      listenerRef.current = null;
    }
    setListening(false);
  };

  <View accessibilityRole="main" class="page">
    <Text accessibilityRole="paragraph">{`first render: ${first}`}</Text>
    <Text accessibilityRole="paragraph">{`now: ${now}`}</Text>
    <Text accessibilityRole="paragraph">{text}</Text>
    <Text accessibilityRole="paragraph">{`listening: ${listening ? 'on' : 'off'}`}</Text>
    <Pressable class="action" onPress={stopListening}>Stop listening</Pressable>
    <View class="opacity-controls">
      <Pressable class="action opacity-btn" onPress={() => setRevealed(!revealed)}>Reveal half-opacity</Pressable>
      <Pressable class="action opacity-btn" onPress={() => setStepOpacity(0.5)}>Fade to 0.5</Pressable>
      <Pressable class="action opacity-btn" onPress={() => setStepOpacity(0.2)}>Fade to 0.2</Pressable>
    </View>
    <Text accessibilityRole="paragraph" testID="opacity-status">
      {`Opacity: reveal=${revealed ? 'shown' : 'hidden'}/${revealEnded} step=${stepOpacity}/${stepEnded}`}
    </Text>
    <View class="opacity-stage" testID="opacity-stage">
      <View
        class={revealed ? 'swatch reveal-swatch shown' : 'swatch reveal-swatch'}
        testID="reveal-swatch"
        onTransitionEnd={() => setRevealEnded(revealEnded + 1)}
      />
      <View
        class="swatch step-swatch"
        testID="step-swatch"
        style={{ opacity: stepOpacity }}
        onTransitionEnd={() => setStepEnded(stepEnded + 1)}
      />
    </View>
  </View>
}
