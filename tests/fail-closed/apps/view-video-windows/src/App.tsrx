// expect: (none)
// target: windows
// This host has no video player yet (#587).
import { CustomView } from '@bake-native/octane';

export function App() @{
  <CustomView customTypeId={2} customPayload={{ src: 'https://example.com/clip.mp4' }} style={{ width: 320, height: 180 }} />
}
