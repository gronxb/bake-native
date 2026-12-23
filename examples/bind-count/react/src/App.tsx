import { List, Pressable, Text, TextInput, View, type ListHandle } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';
import { count, first, heard, height, label, listen, next, nextField, rendered } from '../../src/steps.js';

type Item = { key: string; version: number };

// Neighbours differ, so a picture shows where a row ends.
const color = (key: string) => ['#fca5a5', '#86efac', '#93c5fd'][Number(key.split('-').pop()) % 3];

const row = (dynamic: boolean) =>
  function Row({ item }: { item: Item }) {
    return (
      <View testID={label(item)} style={{ height: height(item.key, dynamic), backgroundColor: color(item.key) }}>
        <Text>{label(item)}</Text>
      </View>
    );
  };
const [Fixed, Dynamic] = [row(false), row(true)];
type Field = { kind: string; action: string; when: string; gone: string };
const keyOf = (item: Item) => item.key;

export default function App() {
  const [dynamic, setDynamic] = useState(false);
  const [state, setState] = useState(first);
  const [field, setField] = useState<Field | null>(null);
  const list = useRef<ListHandle>(null);
  rendered(state.data);
  const run = (step: string) => {
    if (step === 'jump') list.current?.scrollToIndex({ index: 40, animated: false });
    else if (step === 'leave' || step.startsWith('field')) setField((old) => nextField(old, step));
    else if (step === 'dynamic') {
      setState(first);
      setDynamic(true);
    } else setState((old) => next(old, step));
  };
  useEffect(() => {
    count();
    listen(run);
  }, []);
  const onFocus = () => {
    heard('focus', field);
    if (field?.when === 'event') run('leave');
  };
  return (
    <View>
      {field && field.gone !== 'remove' && (
        <View style={{ display: field.gone === 'hide' ? 'none' : 'flex', height: 60 }}>
          <TextInput
            multiline={field.kind === 'area'}
            style={{ height: 50 }}
            onFocus={onFocus}
            onBlur={() => heard('blur', field)}
          />
        </View>
      )}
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
