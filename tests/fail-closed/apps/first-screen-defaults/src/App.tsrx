// expect: (none)
// bake: yes
// The same values with defaults in the code that reads them: a root parameter default for the
// host's props, and the clock read in an effect with a default in state. It bakes.
import { useEffect, useState } from 'octane';
import { Text } from '@bake-native/octane';
export function App({ name = 'there' }) @{
  const [year, setYear] = useState(2026);
  useEffect(() => setYear(new Date(Date.now()).getFullYear()), []);
  <Text>{'Hi ' + name + ' · © ' + year}</Text>
}
