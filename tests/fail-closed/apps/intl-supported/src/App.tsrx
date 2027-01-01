// expect: (none)
// target: android
import { Text } from '@bake-native/octane';
// Android Hermes has Intl: locale formatting after the first render builds (it was rejected
// before, intl-locale-arguments / global-Intl).
import { useEffect, useState } from 'octane';

export function App() @{
  const [text, setText] = useState('Loading');
  useEffect(() => {
    const day = new Date(Date.UTC(2026, 11, 5)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const price = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(1234.5);
    const sorted = ['b', 'a'].sort(new Intl.Collator('en').compare).join(' ');
    setText(day + ' ' + price + ' ' + sorted + ' ' + 'i'.toLocaleUpperCase('tr'));
  }, []);
  <Text>{text}</Text>
}
