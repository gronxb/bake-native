import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

// crypto.randomUUID() and crypto.getRandomValues() (tests/e2e/scenarios/web-crypto) on every target, as in
// Chromium: values from the OS random source, read in an event handler (a first render may not
// read them: the bake must stay deterministic), and the web's errors.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const COUNT = 200;

/** The error's name, or 'none' when the call did not throw. */
function thrown(call: () => unknown): string {
  try {
    call();
    return 'none';
  } catch (e) {
    return (e as Error).name;
  }
}

function generate() {
  const ids = Array.from({ length: COUNT }, () => crypto.randomUUID());
  const words = crypto.getRandomValues(new Uint32Array(64));
  // Only the view's bytes: the guard bytes around a subarray stay zero.
  const guarded = new Uint8Array(12);
  crypto.getRandomValues(guarded.subarray(2, 10));
  return {
    first: ids[0],
    uuids: `${ids.filter((id) => UUID_V4.test(id)).length} v4, ${new Set(ids).size} unique`,
    words: `${new Set(words).size} distinct words`,
    guards: `guards ${guarded[0]}${guarded[1]}${guarded[10]}${guarded[11]}`,
    errors: [
      thrown(() => crypto.getRandomValues(new Uint8Array(65536))),
      thrown(() => crypto.getRandomValues(new Uint8Array(65537))),
      thrown(() => crypto.getRandomValues(new Float32Array(4) as unknown as Uint8Array)),
      thrown(() => crypto.getRandomValues([1, 2] as unknown as Uint8Array)),
    ].join(' '),
  };
}

export function App() @{
  const [result, setResult] = useState<ReturnType<typeof generate> | null>(null);

  <>
    <style>
      body { margin: 0 }
      .page { display: flex; flex-direction: column; gap: 12px; padding: 80px 16px 16px; font-family: var(--font-sans, system-ui); font-size: 15px }
      .action { padding: 12px; font-size: 16px; background-color: rgba(127, 127, 127, 0.16); border: 1px solid rgba(127, 127, 127, 0.32); border-radius: 6px; align-items: center; justify-content: center; text-align: center }
    </style>
    <View accessibilityRole="main" class="page">
      <Pressable class="action" onPress={() => setResult(generate())}>Generate</Pressable>
      @if (result) {
        <>
          <Text accessibilityRole="paragraph">{result.first}</Text>
          <Text accessibilityRole="paragraph">{result.uuids}</Text>
          <Text accessibilityRole="paragraph">{result.words}</Text>
          <Text accessibilityRole="paragraph">{result.guards}</Text>
          <Text accessibilityRole="paragraph">{result.errors}</Text>
        </>
      } @else {
        <Text accessibilityRole="paragraph">Not generated</Text>
      }
    </View>
  </>
}
