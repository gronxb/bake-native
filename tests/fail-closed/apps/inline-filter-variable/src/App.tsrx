// expect: css-filter-function
// An inline custom property gives a keyframe's filter a value the build cannot tell.
import { useState } from 'octane';
import { View } from '@bake-native/octane';
export function App() @{
  const [on] = useState(false);
  <View>
    <View class="in" style={{ '--tw-enter-blur': on ? '3px' : '0px' }}>Card</View>
    <style>
      @keyframes enter { from { opacity: 0; filter: blur(var(--tw-enter-blur, 0)); } }
      .in { animation: enter 150ms ease; }
    </style>
  </View>
}
