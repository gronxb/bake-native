import { useEffect, useState } from 'octane';
import { Pressable, Text, View, host } from '@bake-native/octane';
import { Clipboard } from '../native/clipboard/Clipboard.native';
import { Linking } from '../native/linking/Linking.native';
import { Share } from '../native/share/Share.native';

// The registry modules in native/ (bake add clipboard linking share), imported from their specs.

// One button per system-module call; each result line shows what the call settled with
// ("ok: …" or "<code>: <message>"), so a device run reads it off the screen.
const show = (p) => p.then((v) => 'ok: ' + (v === undefined ? '-' : JSON.stringify(v)), (e) => (e?.code ?? 'error') + ': ' + e?.message);

export function App() @{
  const [copied, setCopied] = useState('');
  const [pasted, setPasted] = useState('');
  const [opened, setOpened] = useState('');
  const [canOpen, setCanOpen] = useState('');
  const [shared, setShared] = useState('');
  const [initial, setInitial] = useState('');
  const [incoming, setIncoming] = useState('none');

  useEffect(() => {
    show(Linking.getInitialURL()).then(setInitial);
    // Incoming URLs are the host's own event (BakeNativeLinking.open sends them).
    return host.on('url', (url) => setIncoming(String(url)));
  }, []);

  <>
    <style>
      .page { display: flex; flex-direction: column; gap: 10px; padding: 16px; font-family: var(--font-sans, system-ui); }
      .row { display: flex; flex-direction: column; gap: 4px; }
      .action { justify-content: center; padding: 10px 12px; border: 1px solid #888; border-radius: 8px; background: #f2f2f2; color: #111; font-size: 16px; text-align: left; }
      .out { font-size: 13px; color: #333; }
    </style>
    <View accessibilityRole="main" class="page">
      <View class="row">
        <Pressable class="action" onPress={() => { show(Clipboard.writeText('bakenative clipboard ' + Date.now() % 1000)).then(setCopied); }}>Copy text</Pressable>
        <Text class="out">{'copy ' + copied}</Text>
      </View>
      <View class="row">
        <Pressable class="action" onPress={() => { show(Clipboard.readText()).then(setPasted); }}>Paste text</Pressable>
        <Text class="out">{'paste ' + pasted}</Text>
      </View>
      <View class="row">
        <Pressable class="action" onPress={() => { show(Linking.openURL('https://example.com/')).then(setOpened); }}>Open example.com</Pressable>
        <Text class="out">{'open ' + opened}</Text>
      </View>
      <View class="row">
        <Pressable class="action" onPress={() => { Promise.all([Linking.canOpenURL('https://example.com/'), Linking.canOpenURL('nosuchapp-bake://x')]).then((r) => setCanOpen(JSON.stringify(r))); }}>Can open</Pressable>
        <Text class="out">{'canopen ' + canOpen}</Text>
      </View>
      <View class="row">
        <Pressable class="action" onPress={() => { show(Share.share({ title: 'BakeNative', text: 'Have a look', url: 'https://bake-native.com/' })).then(setShared); }}>Share</Pressable>
        <Text class="out">{'share ' + shared}</Text>
      </View>
      <Text class="out">{'initial ' + initial}</Text>
      <Text class="out">{'incoming ' + incoming}</Text>
    </View>
  </>
}
