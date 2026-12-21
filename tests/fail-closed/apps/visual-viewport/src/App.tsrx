// expect: global-visualViewport
import { useEffect } from 'octane';
import { Text } from '@bake-native/octane';
export function App() @{
  useEffect(() => {
    console.log(visualViewport.height, window.visualViewport.width);
  }, []);
  <Text>Viewport</Text>
}
