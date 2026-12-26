import { useState } from 'octane';
import { createRouter, route, RouterProvider, usePreventDismiss, useRouter } from '../src/index.tsrx';

export { emitHostEvent, fireEvent, render, screen } from '@bake-native/testing-octane';
export { registerWebModule } from '@bake-native/core';

function Home() @{
  const router = useRouter();
  <pressable accessibilityRole="button" onPress={() => router.push('/note')}><text>Write</text></pressable>
}

function Note() @{
  const [text, setText] = useState('');
  const [tries, setTries] = useState(0);
  usePreventDismiss(text !== '', () => setTries(tries + 1));
  <view>
    <text>{'tries ' + tries}</text>
    <pressable accessibilityRole="button" accessibilityLabel="Type" onPress={() => setText('draft')} />
    <pressable accessibilityRole="button" accessibilityLabel="Save" onPress={() => setText('')} />
  </view>
}

export const router = createRouter([route('/', { component: Home }), route('/note', { component: Note })]);

export function App() @{
  <RouterProvider router={router} />
}
