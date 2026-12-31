import { useEffect, useState } from 'react';
import { Pressable, Text, View, host } from '@bake-native/react';
import { Clipboard } from '../native/clipboard/Clipboard.native';
import { Linking } from '../native/linking/Linking.native';
import { Share } from '../native/share/Share.native';
import { FrameSamplePanel } from './FrameSamplePanel';
import './styles.css';

// The React version of tests/system-modules-app (src/App.tsrx): the registry modules in native/
// (bake add clipboard linking share), imported from their specs.

// One button per system-module call; each result line shows what the call settled with
// ("ok: …" or "<code>: <message>"), so a device run reads it off the screen.
const show = (p: Promise<unknown>) =>
  p.then(
    (v) => 'ok: ' + (v === undefined ? '-' : JSON.stringify(v)),
    (e) => (e?.code ?? 'error') + ': ' + e?.message,
  );

export default function App() {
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
    return host.on('url', (url: unknown) => setIncoming(String(url)));
  }, []);

  return (
    <View role="main" className="page">
      <View className="row">
        <Pressable className="action"
          onPress={() => {
            show(Clipboard.writeText('bakenative clipboard ' + (Date.now() % 1000))).then(setCopied);
          }}
        >
          Copy text
        </Pressable>
        <Text className="out">{'copy ' + copied}</Text>
      </View>
      <View className="row">
        <Pressable className="action"
          onPress={() => {
            show(Clipboard.readText()).then(setPasted);
          }}
        >
          Paste text
        </Pressable>
        <Text className="out">{'paste ' + pasted}</Text>
      </View>
      <View className="row">
        <Pressable className="action"
          onPress={() => {
            show(Linking.openURL('https://example.com/')).then(setOpened);
          }}
        >
          Open example.com
        </Pressable>
        <Text className="out">{'open ' + opened}</Text>
      </View>
      <View className="row">
        <Pressable className="action"
          onPress={() => {
            Promise.all([
              Linking.canOpenURL('https://example.com/'),
              Linking.canOpenURL('nosuchapp-bake://x'),
            ]).then((r) => setCanOpen(JSON.stringify(r)));
          }}
        >
          Can open
        </Pressable>
        <Text className="out">{'canopen ' + canOpen}</Text>
      </View>
      <View className="row">
        <Pressable className="action"
          onPress={() => {
            show(
              Share.share({ title: 'BakeNative', text: 'Have a look', url: 'https://bake-native.com/' }),
            ).then(setShared);
          }}
        >
          Share
        </Pressable>
        <Text className="out">{'share ' + shared}</Text>
      </View>
      <Text className="out">{'initial ' + initial}</Text>
      <Text className="out">{'incoming ' + incoming}</Text>
      <FrameSamplePanel />
    </View>
  );
}
