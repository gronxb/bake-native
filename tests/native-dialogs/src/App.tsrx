import { useEffect, useState } from 'octane';
import { Modal, Pressable, Text, TextInput, View } from '@bake-native/octane';

type Request = { title: string; kind: 'ask' | 'tell' | 'prompt' | 'first' | 'second' };

export function App() @{
  const [queue, setQueue] = useState<Request[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [draft, setDraft] = useState('Ada');
  const current = queue[0];
  const push = (...items: Request[]) => setQueue((pending) => [...pending, ...items]);
  const finish = (ok: boolean) => {
    if (!current) return;
    const result = current.kind === 'ask' ? (ok ? 'ok' : 'cancel')
      : current.kind === 'prompt' ? 'prompt:' + (ok ? draft : 'null')
      : current.kind === 'tell' ? 'closed' : current.kind;
    setLog((entries) => [...entries, result]);
    setQueue((pending) => pending.slice(1));
  };
  useEffect(() => {
    if (import.meta.env.BAKE_TARGET !== 'web' || !current) return;
    const trigger = document.getElementById(current.kind === 'first' || current.kind === 'second' ? 'queue' : current.kind);
    document.getElementById(current.kind === 'prompt' ? 'name' : 'accept')?.focus();
    return () => trigger?.focus();
  }, [current]);

  <View class="page">
    <Pressable nativeID="ask" class="action" onPress={() => push({ title: 'Delete this item?', kind: 'ask' })}><Text>Ask</Text></Pressable>
    <Pressable nativeID="tell" class="action" onPress={() => push({ title: 'Saved', kind: 'tell' })}><Text>Tell</Text></Pressable>
    <Pressable nativeID="prompt" class="action" onPress={() => { setDraft('Ada'); push({ title: 'Your name?', kind: 'prompt' }); }}><Text>Prompt</Text></Pressable>
    <Pressable nativeID="queue" class="action" onPress={() => push({ title: 'First', kind: 'first' }, { title: 'Second', kind: 'second' })}><Text>Queue</Text></Pressable>
    <Text accessibilityRole="status">{'log: ' + log.join(' ')}</Text>
    <Modal visible={queue.length > 0} transparent={true} onRequestClose={() => finish(false)}
      onKeyDown={(e) => { if (e.key === 'Escape') finish(false); }}>
      <View class="scrim">
        <View class="sheet" accessibilityRole="alertdialog" accessibilityLabel={current?.title}>
          <Text class="title">{current?.title}</Text>
          @if (current?.kind === 'prompt') {
            <TextInput nativeID="name" testID="prompt-name" accessibilityLabel="Your name" class="field"
              autoFocus={true} value={draft} onChangeText={setDraft} onSubmitEditing={() => finish(true)} />
          }
          <View class="buttons">
            @if (current?.kind === 'prompt' || current?.kind === 'ask') {
              <Pressable class="action" onPress={() => finish(false)}><Text>Cancel</Text></Pressable>
            }
            <Pressable nativeID="accept" class="action" onPress={() => finish(true)}><Text>OK</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal>
  </View>
}
