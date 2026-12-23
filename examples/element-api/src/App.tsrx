import { Text, View } from '@bake-native/octane';
import { useState } from 'octane';
import { SwiftRows } from './SwiftRows.tsrx';

// A throwaway check for #564: a system font inside a bundle font keeps the weight around it.
const MAC = import.meta.env.BAKE_TARGET === 'mac';

// [row, the row it must be as wide as]
const EQUAL = [
  ['bold around', 'bold'], ['700 around', 'bold'], ['bold around, nested text', 'bold'], ['light inside bold', 'light'],
  ...(MAC ? [
    ['swift bold around', 'swift bold'], ['swift weight around', 'swift weight'],
    ['swift bold inside light', 'swift bold'], ['swift light inside bold', 'swift light'],
  ] : []),
];
const DIFFERENT = [
  ['bold', 'regular'], ['light', 'bold'], ['brand', 'regular'],
  ...(MAC ? [['swift bold', 'swift regular'], ['swift weight', 'swift regular'], ['swift light', 'swift bold']] : []),
];

function verdict(widths) {
  const all = [...EQUAL, ...DIFFERENT].flat();
  if (all.some((name) => !(widths[name] > 0))) return 'measuring';
  const same = ([a, b]) => Math.abs(widths[a] - widths[b]) < 0.5;
  const show = ([a, b]) => a + ' ' + widths[a].toFixed(1) + ' / ' + b + ' ' + widths[b].toFixed(1);
  const setup = DIFFERENT.filter(same);
  if (setup.length > 0) return 'SETUP, equal but must differ: ' + setup.map(show).join('; ');
  const wrong = EQUAL.filter((pair) => !same(pair));
  return wrong.length > 0 ? 'FAIL: ' + wrong.map(show).join('; ') : 'PASS';
}

export function App() @{
  const [widths, setWidths] = useState({});
  const measure = (name) => ({ nativeEvent: { layout } }) => {
    setWidths((old) => old[name] === layout.width ? old : { ...old, [name]: layout.width });
  };
  <View class="app">
    <Text class="small" testID="verdict">{verdict(widths)}</Text>
    <View onLayout={measure('regular')}><Text class="system normal">{'WWWWWi'}</Text></View>
    <View onLayout={measure('light')}><Text class="system light">{'WWWWWi'}</Text></View>
    <View onLayout={measure('bold')}><Text class="system bold">{'WWWWWi'}</Text></View>
    <View onLayout={measure('brand')}><Text class="brand normal">{'WWWWWi'}</Text></View>
    <View class="brand bold" onLayout={measure('bold around')}><Text class="system">{'WWWWWi'}</Text></View>
    <View class="brand w700" onLayout={measure('700 around')}><Text class="system">{'WWWWWi'}</Text></View>
    <View onLayout={measure('bold around, nested text')}><Text class="brand bold"><Text class="system">{'WWWWWi'}</Text></Text></View>
    <View class="brand bold" onLayout={measure('light inside bold')}><Text class="system light">{'WWWWWi'}</Text></View>
    @if (MAC) { <SwiftRows measure={measure} /> }
  </View>
}
