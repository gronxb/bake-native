// modules: Share
// The Share module in native/share (bake add share).
import { Pressable } from '@bake-native/octane';
import { Share } from '../native/share/Share.native';

export function App() @{
  <Pressable onPress={() => { Share.share({ url: 'https://example.com' }); }}>Share</Pressable>
}
