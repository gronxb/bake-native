// expect: (none)
// target: android
// The host has a player for this view, so the bundle builds.
import { CustomView } from '@bake-native/octane';

export function App() @{
  <CustomView customTypeId={2} customPayload={{ src: 'https://example.com/clip.mp4' }} style={{ width: 320, height: 180 }} />
}
