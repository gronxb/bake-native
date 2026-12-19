// expect: intl-unsupported
// target: ios
import { Text } from '@bake-native/octane';
export function App() @{
  const one = new Intl.PluralRules('en').select(1);
  <Text>{one}</Text>
}
