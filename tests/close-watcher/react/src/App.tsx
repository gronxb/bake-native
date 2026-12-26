import {
  BackHandler,
  KeyboardAwareScrollView,
  Pressable,
  Text,
  TextInput,
  useKeyboardState,
  View,
} from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';

// A panel can consume Back without closing while the user has unsaved work.
export default function App() {
  const kb = useKeyboardState();
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState(false);
  const [closes, setCloses] = useState(0);
  const [kept, setKept] = useState(0);
  const [overflowHits, setOverflowHits] = useState(0);
  const [backHits, setBackHits] = useState(0);
  const [clippedHits, setClippedHits] = useState(0);
  const [clippedBackHits, setClippedBackHits] = useState(0);
  const [coveredHits, setCoveredHits] = useState(0);
  const keepRef = useRef(keep);
  keepRef.current = keep;
  useEffect(() => {
    if (!open) return;
    return BackHandler.addEventListener('hardwareBackPress', () => {
      if (keepRef.current) setKept((n) => n + 1);
      else {
        setOpen(false);
        setCloses((n) => n + 1);
      }
      return true;
    }).remove;
  }, [open]);
  return (
    <KeyboardAwareScrollView style={{ height: '100dvh' }} contentContainerClassName="page" bottomOffset={72}>
      <Text accessibilityRole="heading" aria-level={1} className="title">
        Close watcher
      </Text>
      <Text className="note">Open the panel, then press back: the panel closes and the screen stays.</Text>
      <Pressable className="action" onPress={() => setOpen(true)} accessibilityLabel="Open panel">
        <Text>Open panel</Text>
      </Pressable>
      <Pressable className="action secondary" aria-pressed={keep} onPress={() => setKeep((k) => !k)}>
        <Text>{keep ? 'Keep the panel: on' : 'Keep the panel: off'}</Text>
      </Pressable>
      <Text className="state">{open ? 'Panel open' : 'Panel closed'}</Text>
      <Text className="count">{`Closed by back: ${closes}`}</Text>
      <Text className="count">{`Kept on back: ${kept}`}</Text>
      {open && (
        <View className="panel" role="region" accessibilityLabel="Panel">
          <Text className="panel-title">Panel</Text>
          <Text className="count">{kb.visible ? 'Keyboard: open' : 'Keyboard: closed'}</Text>
          <TextInput
            className="panel-input"
            testID="panel-input"
            accessibilityLabel="Panel input"
            placeholder="Type in panel"
          />
          <Pressable className="action" onPress={() => setOpen(false)} accessibilityLabel="Close panel">
            <Text>Close panel</Text>
          </Pressable>
        </View>
      )}
      <View className="overflow-stage">
        <Pressable className="back-btn" onPress={() => setBackHits((n) => n + 1)} accessibilityLabel="Back sibling">
          <Text>Back sibling</Text>
        </Pressable>
        <View className="overflow-parent-visible">
          <Pressable
            className="overflow-child"
            onPress={() => setOverflowHits((n) => n + 1)}
            accessibilityLabel="Overflow child"
          >
            <Text>Overflow child</Text>
          </Pressable>
        </View>
      </View>
      <Text className="count">{`Overflow child: ${overflowHits}, Back sibling: ${backHits}`}</Text>
      <View className="overflow-stage">
        <Pressable
          className="back-btn"
          onPress={() => setClippedBackHits((n) => n + 1)}
          accessibilityLabel="Behind clipped"
        >
          <Text>Behind clipped</Text>
        </Pressable>
        <View className="overflow-parent-hidden">
          <Pressable
            className="overflow-child"
            onPress={() => setClippedHits((n) => n + 1)}
            accessibilityLabel="Clipped child"
          >
            <Text>Clipped child</Text>
          </Pressable>
        </View>
      </View>
      <Text className="count">{`Clipped child: ${clippedHits}, Behind clipped: ${clippedBackHits}`}</Text>
      <View className="overflow-stage">
        <Pressable className="back-btn" onPress={() => setCoveredHits((n) => n + 1)} accessibilityLabel="Under a layer">
          <Text>Under a layer</Text>
        </Pressable>
        <View style={{ position: 'absolute', inset: 0, alignItems: 'center', pointerEvents: 'none' }}>
          <View className="layer-mark" />
        </View>
      </View>
      <Text className="count">{`Under a layer: ${coveredHits}`}</Text>
    </KeyboardAwareScrollView>
  );
}
