// expect: global-document
import { Text } from '@bake-native/octane';
export function App() @{
  const title = document.title;
  <Text>{title}</Text>
}
