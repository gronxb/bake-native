import { useEffect, useState } from 'octane';
import { Image, Text, View } from '@bake-native/octane';
import { ADDRESS } from './address.ts';

// The page counts the warnings itself, so that a screenshot is the proof.
const seen: string[] = [];
const warn = console.warn;
console.warn = (...args: unknown[]) => {
  if (String(args[0]).includes('image-svg-text')) seen.push(String(args[0]));
  warn(...args);
};

const chart = ADDRESS + '/chart.svg';
const plain = ADDRESS + '/plain.svg';
const picture = { width: 240, height: 120, backgroundColor: '#e2e8f0' };

export function App() @{
  const [render, setRender] = useState(0);
  const [loaded, setLoaded] = useState(0);
  const [failed, setFailed] = useState(0);
  const [warnings, setWarnings] = useState(0);
  const [done, setDone] = useState(false);
  const load = () => setLoaded((n) => n + 1);
  const fail = () => setFailed((n) => n + 1);
  useEffect(() => {
    // No image in the pre-rendered first screen: it could load before this page counts.
    // The images are mounted, mounted again after 4 s, and the count is final 4 s later.
    setRender(1);
    const again = setTimeout(() => setRender(2), 4000);
    const end = setTimeout(() => setDone(true), 8000);
    const count = setInterval(() => setWarnings(seen.length), 250);
    return () => {
      clearTimeout(again);
      clearTimeout(end);
      clearInterval(count);
    };
  }, []);
  <View style={{ flex: 1, backgroundColor: 'white', paddingTop: 100, paddingLeft: 24, gap: 12 }}>
    @for (const file of (render ? [chart, chart, plain] : []).map((uri, i) => ({ uri, id: render + '-' + i })); key file.id) {
      <Image source={{ uri: file.uri }} alt={file.id} style={picture} onLoad={load} onError={fail} />
    }
    <Text>{`Renders: ${render}`}</Text>
    <Text>{`Images loaded: ${loaded}, failed: ${failed}`}</Text>
    <Text>{`SVG text warnings: ${warnings}`}</Text>
    <Text>{done ? 'Check finished' : 'Check runs'}</Text>
  </View>
}
