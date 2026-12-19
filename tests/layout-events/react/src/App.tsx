import { useEffect, useState } from 'react';
import { PixelRatio, Pressable, Text, View, type LayoutChangeEvent } from '@bake-native/react';

export default function App() {
  const [enabled, setEnabled] = useState(true);
  const [reading, setReading] = useState('Pending');
  const [count, setCount] = useState(0);
  const [wideMath, setWideMath] = useState(true);
  const [pressedWidth, setPressedWidth] = useState(0);
  const [releasedWidth, setReleasedWidth] = useState(0);
  const [pointerUpWidth, setPointerUpWidth] = useState(0);
  const [shrunkWidth, setShrunkWidth] = useState(0);
  const [mathVals, setMathVals] = useState([0, 0, 0, 0, 0]);
  // The bake renders the first screen in a made-up window, so the ratio is read after the first
  // commit (first-screen-read).
  const [dpr, setDpr] = useState<number | null>(null);
  useEffect(() => setDpr(PixelRatio.get()), []);
  function measure({ nativeEvent: { layout } }: LayoutChangeEvent) {
    setReading([layout.x, layout.y, layout.width, layout.height].join(','));
    setCount((n) => n + 1);
  }
  function setMathSlot(index: number, value: number) {
    const rounded = Math.round(value);
    setMathVals((prev) => (prev[index] === rounded ? prev : prev.map((v, i) => (i === index ? rounded : v))));
  }
  return (
    <View>
      <Pressable onPress={() => setEnabled((e) => !e)}>
        <Text>Toggle listener</Text>
      </Pressable>
      <Text nativeID="listening">{enabled ? 'Listening' : 'Not listening'}</Text>
      <View nativeID="outer">
        <div id="parent">
          <div id="spacer" />
          <Pressable nativeID="box" onLayout={enabled ? measure : undefined}>
            <Text>Measure</Text>
          </Pressable>
          <div style={{ height: 200 }} />
        </div>
      </View>
      <Text nativeID="reading">{reading}</Text>
      <Text nativeID="count">Events {count}</Text>
      <Text nativeID="dpr">{dpr === null ? 'Device pixel ratio pending' : `Device pixel ratio ${dpr}`}</Text>
      <Pressable onPress={() => setWideMath((w) => !w)}>
        <Text>Toggle math container</Text>
      </Pressable>
      <View nativeID="math-container" style={{ width: wideMath ? 300 : 100 }}>
        <View nativeID="math-min" onLayout={({ nativeEvent: { layout } }) => setMathSlot(0, layout.width)} />
        <View nativeID="math-clamp" onLayout={({ nativeEvent: { layout } }) => setMathSlot(1, layout.width)} />
        <View nativeID="math-calc" onLayout={({ nativeEvent: { layout } }) => setMathSlot(2, layout.width)} />
        <View nativeID="math-pad">
          <View nativeID="math-pad-child" onLayout={({ nativeEvent: { layout } }) => setMathSlot(3, layout.x)} />
        </View>
        <div id="math-inline" style={{ width: 'min(180px, 100%)' }}>
          <View
            style={{ width: '100%', height: 8 }}
            onLayout={({ nativeEvent: { layout } }) => setMathSlot(4, layout.width)}
          />
        </div>
      </View>
      <Text nativeID="math-reading">Math {mathVals.join('/')}</Text>
      <div id="press-area">
        <button
          type="button"
          id="press-probe"
          onPointerDown={(event) => setPressedWidth(Math.round(event.currentTarget.getBoundingClientRect().width))}
          onPointerUp={(event) => setPointerUpWidth(Math.round(event.currentTarget.getBoundingClientRect().width))}
          onClick={(event) => setReleasedWidth(Math.round(event.currentTarget.getBoundingClientRect().width))}
        >
          Probe active
        </button>
      </div>
      <Text>
        Press widths {pressedWidth}/{releasedWidth}
      </Text>
      <Text>Pointer up width {pointerUpWidth}</Text>
      <button
        type="button"
        id="shrink-probe"
        onPointerDown={(event) => setShrunkWidth(Math.round(event.currentTarget.getBoundingClientRect().width))}
      >
        Shrink
      </button>
      <Text>Shrunk width {shrunkWidth}</Text>
    </View>
  );
}
