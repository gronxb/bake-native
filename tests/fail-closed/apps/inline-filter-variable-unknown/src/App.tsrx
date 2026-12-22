// expect: css-filter-function
// The build cannot tell which value an inline style gives the variable a filter reads.
import { useState } from 'octane';
import { View } from '@bake-native/octane';
export function App() @{
  const [blur] = useState(3);
  <View>
    <View class="in" style={{ '--tw-enter-blur': String(blur) + 'px' }}>Card</View>
    <style>
      @keyframes enter { from { opacity: 0; filter: blur(var(--tw-enter-blur, 0)); } }
      .in { animation: enter 150ms ease; }
    </style>
  </View>
}
