import { useState } from 'octane';
import { Pressable, Text, View } from '@bake-native/octane';
import './styles.css';

// Browsers return synchronously. Native system dialogs resolve after dismissal.
export function App() @{
  const [log, setLog] = useState<string[]>([]);
  const note = (entry: string) => setLog((entries) => [...entries, entry]);
  const ask = async () => note((await confirm('Delete this item?')) ? 'ok' : 'cancel');
  const tell = async () => {
    await alert('Saved');
    note('closed');
  };
  const askName = async () => {
    const answer = await prompt('Your name?', 'Ada');
    note('prompt:' + answer);
  };
  const queue = () => {
    // Issue both requests together so the host owns their presentation order.
    Promise.resolve(alert('First')).then(() => note('first'));
    Promise.resolve(alert('Second')).then(() => note('second'));
  };

  <View class="page">
    <Pressable nativeID="ask" class="action" onPress={ask}><Text>Ask</Text></Pressable>
    <Pressable nativeID="tell" class="action" onPress={tell}><Text>Tell</Text></Pressable>
    <Pressable nativeID="prompt" class="action" onPress={askName}><Text>Prompt</Text></Pressable>
    <Pressable nativeID="queue" class="action" onPress={queue}><Text>Queue</Text></Pressable>
    <Text accessibilityRole="status">{'log: ' + log.join(' ')}</Text>
  </View>
}
