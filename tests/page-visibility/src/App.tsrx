import './styles.css';
import { mountRootLifetime } from '@bake-native/core/host';
import { AppState, Pressable, Text, View, useAppState } from '@bake-native/octane';
import { useEffect, useRef, useState } from 'octane';

// document.visibilityState, document.hidden and visibilitychange (tests/e2e/page-visibility): the
// app going to the background is a hidden tab, coming back a visible one. The first render reads
// the state too: always "visible", on the web and in a baked first screen.
const first = document.visibilityState;
const log: string[] = [];

export function App() @{
  const appState = useAppState();
  const [status, setStatus] = useState('AppState ' + appState.currentState);
  useEffect(() => {
    const transitions: string[] = [];
    const subscription = appState.addEventListener('change', state => {
      transitions.push(state);
      setStatus('AppState ' + transitions.join(' '));
    });
    return () => subscription.remove();
  }, [appState]);
  const checkRoots = () => {
    const other = mountRootLifetime();
    const here: string[] = [];
    const there: string[] = [];
    const local = appState.addEventListener('change', state => here.push(state));
    other.appState.addEventListener('change', state => there.push(state));
    try {
      other.dispatch('hidden');
      other.dispatch('hidden');
      const summary = appState.currentState + '/' + here.length + ' ' + there.join(',');
      let binding = 'unrestricted';
      try {
        binding = AppState.currentState;
      } catch (error) {
        binding = (error as Error & { code: string }).code;
      }
      other.dispose();
      other.dispatch('visible');
      setStatus(summary + ' ' + binding + ' calls=' + there.length);
    } finally {
      other.dispose();
      local.remove();
    }
  };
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
    <Pressable class="action" onPress={checkRoots}>Hide embedded root</Pressable>
    <Text accessibilityRole="paragraph">{status}</Text>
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
