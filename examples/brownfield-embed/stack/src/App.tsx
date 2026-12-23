// Test only (#776): not for merging. Two web views whose view leaves the window, see probes/776/device.sh.
import { Modal, Pressable, Text, View, WebView } from '@bake-native/react';
import { createRouter, route, RouterProvider, tab, tabs, useRouter } from '@bake-native/react-router';
import { useState } from 'react';

// The field fills the page. The page has a new id each time it is made, and says what is in its field.
const HTML = `<!DOCTYPE html><meta name="viewport" content="width=device-width">
<style>html,body,input{margin:0;width:100%;height:100%;box-sizing:border-box;font-size:20px}</style>
<input id="f" autocomplete="off" autocapitalize="off" spellcheck="false"><script>
var id = Math.random().toString(36).slice(2, 8), f = document.getElementById('f');
function tell() { window.ReactNativeWebView.postMessage('id=' + id + ' typed=' + f.value); }
f.addEventListener('input', tell);
tell();
</script>`;

function Page({ name }: { name: string }) {
  const [loads, setLoads] = useState(0);
  const [said, setSaid] = useState('');
  return (
    <View style={{ gap: 8 }}>
      <Text>{`Page ${name}: loads=${loads} ${said}`}</Text>
      <WebView
        html={HTML}
        backgroundColor="#fde68a"
        onLoad={() => setLoads((n) => n + 1)}
        onMessage={setSaid}
        style={{ height: 80 }}
      />
    </View>
  );
}

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ height: 48, justifyContent: 'center', backgroundColor: '#bfdbfe' }}>
      <Text>{label}</Text>
    </Pressable>
  );
}

function Home() {
  const router = useRouter<typeof appRouter>();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ padding: 16, gap: 8, backgroundColor: '#ffffff' }}>
      <Page name="A" />
      <Button label="Push screen" onPress={() => router.push('/other')} />
      <Button label="Show modal" onPress={() => setOpen(true)} />
      <Button label="Next tab" onPress={() => router.switchTab('second')} />
      <Modal visible={open} onRequestClose={() => setOpen(false)}>
        <View style={{ padding: 16, gap: 8, backgroundColor: '#ffffff' }}>
          <Page name="B" />
          <Button label="Hide modal" onPress={() => setOpen(false)} />
        </View>
      </Modal>
    </View>
  );
}

function Other() {
  const router = useRouter<typeof appRouter>();
  return (
    <View style={{ padding: 16, backgroundColor: '#ffffff' }}>
      <Button label="Pop screen" onPress={() => router.back()} />
    </View>
  );
}

function Second() {
  const router = useRouter<typeof appRouter>();
  return (
    <View style={{ padding: 16, backgroundColor: '#ffffff' }}>
      <Button label="First tab" onPress={() => router.switchTab('first')} />
    </View>
  );
}

const appRouter = createRouter([
  tabs([
    tab('first', {
      title: 'One',
      icon: 'home',
      routes: [route('/', { component: Home }), route('/other', { component: Other })],
    }),
    tab('second', { title: 'Two', icon: 'inbox', routes: [route('/second', { component: Second })] }),
  ]),
]);

export default function App() {
  return <RouterProvider router={appRouter} />;
}
