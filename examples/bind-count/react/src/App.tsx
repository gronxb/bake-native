import { List, Pressable, Text, View, type ListHandle } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';
import { count, first, height, label, listen, next, rendered } from '../../src/steps.js';

type Item = { key: string; version: number };

const row = (dynamic: boolean) =>
  function Row({ item }: { item: Item }) {
    return (
      <View testID={label(item)} style={{ height: height(item.key, dynamic) }}>
        <Text>{label(item)}</Text>
      </View>
    );
  };
const [Fixed, Dynamic] = [row(false), row(true)];
const keyOf = (item: Item) => item.key;

export default function App() {
  const [dynamic, setDynamic] = useState(false);
  const [state, setState] = useState(first);
  const list = useRef<ListHandle>(null);
  rendered(state.data);
  const run = (step: string) => {
    if (step === 'jump') list.current?.scrollToIndex({ index: 40, animated: false });
    else if (step === 'dynamic') {
      setState(first);
      setDynamic(true);
    } else setState((old) => next(old, step));
  };
  useEffect(() => {
    count();
    listen(run);
  }, []);
  return (
    <View>
      {['mount', 'change', 'dynamic'].map((step) => (
        <Pressable key={step} onPress={() => run(step)}>
          <Text>{step}</Text>
        </Pressable>
      ))}
      {state.shown && !dynamic && (
        <List
          ref={list}
          data={state.data}
          itemHeight={50}
          style={{ height: 300 }}
          keyExtractor={keyOf}
          renderItem={Fixed}
        />
      )}
      {state.shown && dynamic && (
        <List
          ref={list}
          data={state.data}
          estimatedItemHeight={50}
          style={{ height: 300 }}
          keyExtractor={keyOf}
          renderItem={Dynamic}
        />
      )}
    </View>
  );
}
