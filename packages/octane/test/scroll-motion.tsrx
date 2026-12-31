import { ScrollView } from '@bake-native/octane';
import { useState } from 'octane';

export function App({ first, ready }) @{
  const [state, set] = useState(first);
  ready(set);

  <ScrollView {...state} />
}
