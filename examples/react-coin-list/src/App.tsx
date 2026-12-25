import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from '@bake-native/react';
import './styles.css';

// Probe pages for one row per repair on a real Android host. Not for main.
// "Step" makes one commit, "Page" goes to the next page with a new state.

/** The press comes only at step 1, so the paragraph has its view before it has a handler. */
function Press({ step }: { step: number }) {
  const [presses, setPresses] = useState(0);
  return (
    <>
      <Text testID="paragraph" style={{ fontSize: 24 }}>
        Read{' '}
        <Text testID="link" style={{ color: 'blue' }} onPress={step % 2 ? () => setPresses((n) => n + 1) : undefined}>
          the long story of it
        </Text>
      </Text>
      <Text testID="result">presses {presses}</Text>
    </>
  );
}

/** Each step puts a new row at the top. */
function Places({ step }: { step: number }) {
  const rows = Array.from({ length: step + 3 }, (_, i) => step + 2 - i);
  return (
    <View testID="rows">
      {rows.map((row) => (
        <View key={row} testID={`row-${row}`} className="place">
          <Text>row {row}</Text>
        </View>
      ))}
    </View>
  );
}

/** The button has no label of its own: its name is the text in it. */
function Name({ step }: { step: number }) {
  return (
    <Pressable testID="named" role="button" style={{ padding: 12, backgroundColor: '#dddddd' }} onPress={() => {}}>
      <View>
        {step === 2 ? null : <Text>{step === 1 ? 'Close' : 'Open'}</Text>}
        {step === 3 ? <Text>now</Text> : null}
      </View>
    </Pressable>
  );
}

const WORDS = ['old', 'old', 'new words', 'new words'];

/** 0 with an icon, 1 without, 2 other words, 3 with an icon again. */
function Icon({ step }: { step: number }) {
  const icon = step % 4 === 0 || step % 4 === 3;
  return (
    <>
      <Text testID="with-icon" style={{ fontSize: 20 }}>
        <Text testID="words" style={{ backgroundColor: '#ffcc00', transform: 'translateX(20px)' }}>
          {WORDS[step % 4]}
        </Text>
        {icon && <View testID="icon" style={{ width: 16, height: 16, backgroundColor: 'red' }} />}
      </Text>
      <Text testID="fixed-line" style={{ fontSize: 20 }}>
        <Text style={{ width: 160, height: 28 }}>{WORDS[step % 4]}</Text>
        {icon && <View style={{ width: 16, height: 16, backgroundColor: 'red' }} />}
      </Text>
    </>
  );
}

/** Left: the inner box leaves its layer while the box around it gets one. Right: emptied while hidden. */
function Layers({ step }: { step: number }) {
  const after = step % 2 === 1;
  const hidden = step % 3 === 1;
  const empty = step % 3 === 2;
  return (
    <>
      <View style={after ? { height: 100, margin: 7 } : { height: 100, margin: 7, overflow: 'scroll' }}>
        <View style={{ margin: 25, opacity: after ? 0.5 : 1 }}>
          <View
            testID="layer"
            style={{
              position: 'relative',
              top: 3,
              height: 30,
              backgroundColor: 'blue',
              ...(after ? {} : { zIndex: 2 }),
            }}
          />
        </View>
      </View>
      <View style={hidden ? { display: 'none' } : { width: empty ? 0 : 160 }}>
        <View testID="badge" className="badge">
          <View style={{ height: empty || hidden ? 0 : 40 }} />
        </View>
      </View>
    </>
  );
}

const PAGES = ['press', 'places', 'name', 'icon', 'layers'];

export default function App() {
  const [{ page, step }, set] = useState({ page: 0, step: 0 });
  const title = PAGES[page];
  return (
    <ScrollView style={{ flex: 1 }}>
      <Text testID="title">
        {title} {step}
      </Text>
      <View style={{ flexDirection: 'row', gap: 12, marginTop: 40 }}>
        <Pressable testID="step" role="button" className="go" onPress={() => set({ page, step: step + 1 })}>
          <Text>Step</Text>
        </Pressable>
        <Pressable
          testID="page"
          role="button"
          className="go"
          onPress={() => set({ page: (page + 1) % PAGES.length, step: 0 })}
        >
          <Text>Page</Text>
        </Pressable>
      </View>
      <View key={title} style={{ margin: 16, gap: 12 }}>
        {page === 0 && <Press step={step} />}
        {page === 1 && <Places step={step} />}
        {page === 2 && <Name step={step} />}
        {page === 3 && <Icon step={step} />}
        {page === 4 && <Layers step={step} />}
      </View>
    </ScrollView>
  );
}
