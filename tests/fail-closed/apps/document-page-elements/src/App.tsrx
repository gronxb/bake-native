// expect: global-document-member
import { useEffect } from 'octane';
import { Text } from '@bake-native/octane';
export function App() @{
  useEffect(() => {
    document.documentElement.classList.add('dark');
    document.body.style.backgroundColor = '#121216';
    const key = 'documentElement';
    console.log(document[key]);
    const dynKey = Date.now() > 0 ? 'body' : 'documentElement';
    document[dynKey].classList.add('dark');
  }, []);
  <Text>Theme</Text>
}
