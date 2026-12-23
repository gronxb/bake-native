// expect: event-signal-handle
// A signal handle binds ordinary props; as an event handler it is a build error.
import { View } from '@bake-native/octane';
import { signal$ } from 'octane/signals';

const handler$ = signal$(() => {});

export function App() @{
  // bake-allow aot-signals -- the handle as a handler is what this fixture checks: the native build error for it
  <View onClick={handler$}>Go</View>
}
