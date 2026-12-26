import { Text, useColorScheme, View } from '@bake-native/react';
import { useEffect, useState } from 'react';
import { deviceFacts } from '../../device-facts.ts';
import { scheme, watchScheme } from '../../watch-scheme.ts';
import './styles.css';

// One color scheme, asked in three ways. `first` is what the first render saw, `events` every change since.
// The same page in Octane is ../../octane.
export default function App() {
  const hook = useColorScheme();
  const [first] = useState(hook);
  const [plain, setPlain] = useState(scheme);
  const [events, setEvents] = useState<string[]>([]);
  // Not in the first render: a `.baked` screen cannot know the device.
  const [facts, setFacts] = useState('...');
  useEffect(() => setFacts(deviceFacts()), []);
  useEffect(
    () =>
      watchScheme((next) => {
        setPlain(next);
        setEvents((all) => [...all, next]);
      }),
    [],
  );
  return (
    <View className="page">
      <Text className="in-light">css: light</Text>
      <Text className="in-dark">css: dark</Text>
      <Text>{`plain: ${plain}`}</Text>
      <Text>{`hook: ${hook}`}</Text>
      <Text>{`first: ${first}`}</Text>
      <Text>{`events: ${events.join(' ') || 'none'}`}</Text>
      <Text className="with-mouse">css: mouse</Text>
      <Text className="with-finger">css: finger</Text>
      <Text>{`device: ${facts}`}</Text>
    </View>
  );
}
