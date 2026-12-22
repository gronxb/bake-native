import { Pressable, Text, View } from '@bake-native/octane';
import { createScope } from 'octane/signals';
import { useState } from 'octane';

const scope = createScope({ scopeKey: 'signal-style' });
const style$ = scope.signal$(null, { width: 60, backgroundColor: '#2563eb' });
const width$ = scope.signal$(null, 80);
const move$ = scope.signal$(null, 40);
const step$ = scope.signal$(null, 'Initial styles');
const seen = { renders: 0 };
const base = { width: 200, height: 20, backgroundColor: '#94a3b8' };

const steps = [
  ['Changed styles', { width: 160, backgroundColor: '#dc2626' }, 120, 90],
  ['No signal style', null, null, null],
];

function next() {
  const step = steps.shift();
  if (!step) return;
  step$.set(step[0]);
  style$.set(step[1]);
  width$.set(step[2]);
  move$.set(step[3]);
}

function Bars() @{
  seen.renders++;
  <View class="bars">
    <View testID="whole" class="bar" style={style$} />
    <View testID="array" style={[base, style$]} />
    <View testID="one" class="bar" style={{ width: width$ }} />
    <View testID="moved" class="bar" style={{ transform: [{ translateX: move$ }, { scaleY: 0.5 }] }} />
  </View>
}

export function App() @{
  const [renders, setRenders] = useState('Renders: ?');
  <View class="sample">
    <Text>{step$}</Text>
    <Bars />
    <Pressable testID="advance" class="advance" onPress={next}><Text>Next styles</Text></Pressable>
    <Pressable testID="count" class="advance" onPress={() => setRenders('Bar renders: ' + seen.renders)}>
      <Text>{renders}</Text>
    </Pressable>
  </View>
}
