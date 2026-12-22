import { useState } from 'octane';
import { mountRootLifetime } from '@bake-native/core/host';
import { Alert, Pressable, Text, View, useAlert } from '@bake-native/octane';
import './styles.css';

// Browsers return synchronously. Native system dialogs resolve after dismissal.
export function App() @{
  const [log, setLog] = useState<string[]>([]);
  const note = (entry: string) => setLog((entries) => [...entries, entry]);
  const alerts = useAlert();
  const retire = () => {
    const embedded = mountRootLifetime();
    try {
      Alert.alert('Ambiguous');
    } catch (error) {
      note((error as Error & { code: string }).code);
    }
    embedded.alert.alert('Old screen', '', [{ onPress: () => note('stale') }]);
    embedded.alert.alert('Discarded');
    // Give the tester time to see the live dialog. No button is pressed.
    setTimeout(() => {
      embedded.dispose();
      note('disposed');
    }, 2000);
  };
  const owned = () => {
    const sibling = mountRootLifetime();
    try {
      alerts.alert('First choice', '', [{ onPress: () => note('first') }]);
      alerts.alert('Second choice', '', [{ onPress: () => note('second') }]);
    } finally {
      sibling.dispose();
    }
  };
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
    <Pressable class="action" onPress={retire}><Text>Retire screen</Text></Pressable>
    <Pressable class="action" onPress={owned}><Text>Show choices</Text></Pressable>
    <Text accessibilityRole="status">{'log: ' + log.join(' ')}</Text>
  </View>
}
