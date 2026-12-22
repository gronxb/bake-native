// expect: (none)
// target: ios
// The same screen, empty on purpose: bake.config.ts sets firstScreen: 'empty'.
import { View, defineCustomView } from '@bake-native/octane';

const CameraView = defineCustomView({ name: 'CameraView' });

export function App() @{
  <View style={{ width: '100%', height: '100%', backgroundColor: 'black' }}>
    <CameraView style={{ width: '100%', height: '100%' }} />
  </View>
}
