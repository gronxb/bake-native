// expect: (none)
// A component that reads a signal during render (`.get()`) and renders child components: the
// compiler's warm plan (child prefetch) and its memos must come from the universal core, not from
// the DOM runtime (`octane/internal/client` would bring `document` into a native bundle).
import { Text, View } from '@bake-native/octane';
import { signal$ } from 'octane/signals';

const count$ = signal$(0);

function Label(props) @{
  <Text class="label">{props.title as string}</Text>
}

function Badge(props) @{
  <Text class="badge">{props.value as number}</Text>
}

export function App() @{
  const count = count$.get();
  <View>
    <Label title="Count" />
    <Label title={count > 1 ? 'Many' : 'One'} />
    <Badge value={count * 2} />
    <View onClick={() => count$.set((value) => value + 1)}>Add</View>
  </View>
}
