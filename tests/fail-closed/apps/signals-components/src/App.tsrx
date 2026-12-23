// expect: (none)
// A module that imports octane/signals and renders child components: the compiler's warm plan
// (child prefetch) must not bring the DOM runtime into a native bundle.
import { Text, View } from '@bake-native/octane';
import { signal$ } from 'octane/signals';

const count$ = signal$(0);

function Label(props) @{
  <Text class="label">{props.title as string}</Text>
}

function Count() @{
  <Text>{count$}</Text>
}

export function App() @{
  <View>
    <Label title="Count" />
    <Count />
    <View onClick={() => count$.set((value) => value + 1)}>Add</View>
  </View>
}
