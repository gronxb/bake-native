// modules: Clipboard, Linking, Share
// The registry modules in native/ (bake add clipboard linking share).
import { Pressable, View } from '@bake-native/octane';
import { Clipboard } from '../native/clipboard/Clipboard.native';
import { Linking } from '../native/linking/Linking.native';
import { Share } from '../native/share/Share.native';

export function App() @{
  <View style={{ display: "flex" }}>
    <Pressable onPress={() => { Clipboard.writeText('hi'); }}>Copy</Pressable>
    <Pressable onPress={() => { Linking.openURL('https://example.com'); }}>Open</Pressable>
    <Pressable onPress={() => { Share.share({ text: 'hi' }); }}>Share</Pressable>
  </View>
}
