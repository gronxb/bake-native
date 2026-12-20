// expect: (none)
// bake: yes
// visualViewport reads and resize/scroll listeners.
import { useEffect, useState } from 'octane';
import { Text } from '@bake-native/octane';
export function App() @{
  const [height, setHeight] = useState(visualViewport.height);
  useEffect(() => {
    const onResize = () => setHeight(window.visualViewport.height);
    visualViewport.addEventListener('resize', onResize);
    return () => visualViewport.removeEventListener('resize', onResize);
  }, []);
  <Text>{String(height)}</Text>
}
