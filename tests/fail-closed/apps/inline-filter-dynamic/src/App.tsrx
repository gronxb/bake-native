// expect: css-filter-function
// The build cannot tell which filter an inline style gets.
import { useState } from 'octane';
import { View } from '@bake-native/octane';
export function App() @{
  const [filter] = useState('none');
  <View style={{ width: 40, height: 40, filter }} />
}
