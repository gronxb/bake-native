import { Text, View } from '@bake-native/octane';
import { useEffect, useState } from 'octane';
import { deviceFacts } from '../../device-facts.ts';
import { scheme, watchScheme } from '../../watch-scheme.ts';
import './styles.css';

// One color scheme, asked in two ways. `first` is what the first render saw, `events` every change since.
// The same page in React, with its hook, is ../../react.
export default function App() @{
  const [first] = useState(scheme);
  const [plain, setPlain] = useState(scheme);
  const [events, setEvents] = useState([]);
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
  <View class="page">
    <Text class="in-light">css: light</Text>
    <Text class="in-dark">css: dark</Text>
    <Text>{'plain: ' + plain}</Text>
    <Text>{'first: ' + first}</Text>
    <Text>{'events: ' + (events.join(' ') || 'none')}</Text>
    <Text class="with-mouse">css: mouse</Text>
    <Text class="with-finger">css: finger</Text>
    <Text>{'device: ' + facts}</Text>
  </View>
}
