import { List, Pressable, Text, View } from '@bake-native/octane';
import { useEffect, useRef, useState } from 'octane';
import { count, first, height, label, listen, next, rendered } from './steps.js';

const keyOf = (item) => item.key;

export function App() @{
  const [dynamic, setDynamic] = useState(false);
  const [state, setState] = useState(first);
  const list = useRef(null);
  rendered(state.data);
  const run = (step) => {
    if (step === 'jump') list.current?.scrollToIndex({ index: 40, animated: false });
    else if (step === 'dynamic') { setState(first); setDynamic(true); }
    else setState((old) => next(old, step));
  };
  useEffect(() => { count(); listen(run); }, []);

  <View>
    @for (const step of ['mount', 'change', 'dynamic']; key step) {
      <Pressable onPress={() => run(step)}><Text>{step}</Text></Pressable>
    }
    @if (state.shown && !dynamic) {
      <List ref={list} data={state.data} itemHeight={50} style={{ height: 300 }} keyExtractor={keyOf}
        renderItem={({ item }) => (
          <View testID={label(item)} style={{ height: height(item.key, false) + 'px' }}><Text>{label(item)}</Text></View>
        )} />
    }
    @if (state.shown && dynamic) {
      <List ref={list} data={state.data} estimatedItemHeight={50} style={{ height: 300 }} keyExtractor={keyOf}
        renderItem={({ item }) => (
          <View testID={label(item)} style={{ height: height(item.key, true) + 'px' }}><Text>{label(item)}</Text></View>
        )} />
    }
  </View>
}
