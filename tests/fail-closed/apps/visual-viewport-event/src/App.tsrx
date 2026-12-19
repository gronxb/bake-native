// expect: visual-viewport-event
// visualViewport dispatches only resize and scroll.
import { useEffect } from 'octane';
import { Text } from '@bake-native/octane';
export function App() @{
  useEffect(() => {
    const onClick = () => console.log('click');
    visualViewport.addEventListener('click', onClick);
    return () => visualViewport.removeEventListener('resize', onClick);
  }, []);
  <Text>Viewport</Text>
}
