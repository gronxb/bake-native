// Rule 1 (aot-trackable-expression): every template position below leaves the AOT path.
// expect: aot-trackable-expression 17 18 19 20 21 22 23 24 25 26
import { useState } from 'octane';
import { Text, View } from '@bake-native/octane';
let renders = 0;
export function bump() { renders++; }

function stamp(label) {
  return label + ':' + Math.random();
}

export function App() @{
  const [items, setItems] = useState([3, 1, 2]);
  let clicks = 0;

  <View onClick={() => { clicks++; setItems([...items]); }}>
    <View>{Math.random()}</View>
    <View title={String(Date.now())}>{'now'}</View>
    <View>{new Date()}</View>
    <View>{items.sort().join(',')}</View>
    <View>{stamp('a')}</View>
    <View>{renders}</View>
    <View>{clicks}</View>
    <View>{window.innerWidth}</View>
    <View>{console.log('render')}</View>
    @if (items.push(4) > 0) {
      <Text>{'x'}</Text>
    }
  </View>
}
