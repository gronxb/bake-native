// expect: first-screen-empty
// target: ios
// A camera attaches after the first frame, and the black behind it fills the root.
import { View, defineCustomView } from '@bake-native/octane';

const CameraView = defineCustomView({ name: 'CameraView' });

export function App() @{
  <View style={{ width: '100%', height: '100%', backgroundColor: 'black' }}>
    <CameraView style={{ width: '100%', height: '100%' }} />
  </View>
}
