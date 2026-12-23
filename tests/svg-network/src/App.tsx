import { useEffect, useState } from 'react';
import { Image, Text, View } from '@bake-native/react';

// A line at half height, and the text "Mon" under it. jsDelivr serves it as image/svg+xml.
const SVG =
  'https://cdn.jsdelivr.net/gh/gronxb/bake-native@131d33776a037bb32e2cda4d06fec7faa2bde99f/tests/fail-closed/apps/image-svg-text/src/chart.svg';

// The page counts the warnings itself, so that a screenshot is the proof.
const seen: string[] = [];
const warn = console.warn;
console.warn = (...args: unknown[]) => {
  if (String(args[0]).includes('image-svg-text')) seen.push(String(args[0]));
  warn(...args);
};

export default function App() {
  const [loaded, setLoaded] = useState(0);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setCount(seen.length), 500);
    return () => clearInterval(timer);
  }, []);
  const image = { width: 240, height: 120, backgroundColor: '#e2e8f0' };
  return (
    <View style={{ flex: 1, backgroundColor: 'white', paddingTop: 100, paddingLeft: 24, gap: 16 }}>
      <Image source={{ uri: SVG }} alt="First" style={image} onLoad={() => setLoaded((n) => n + 1)} />
      <Image source={{ uri: SVG }} alt="Second" style={image} onLoad={() => setLoaded((n) => n + 1)} />
      <Text testID="loaded">{`Images loaded: ${loaded}`}</Text>
      <Text testID="warnings">{`SVG text warnings: ${count}`}</Text>
    </View>
  );
}
