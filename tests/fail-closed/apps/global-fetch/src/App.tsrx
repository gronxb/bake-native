// expect: (none)
// Fetch and friends are native globals.
import { Pressable } from '@bake-native/octane';
export function App() @{
  const load = async () => {
    const url = new URL('https://example.com/items');
    url.searchParams.set('page', '1');
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    const res = await fetch(new Request(url, { headers: new Headers({ accept: 'application/json' }), signal }));
    if (!res.ok) throw new DOMException('bad status', 'NetworkError');
    return new Response(new Blob([await res.text()])).json();
  };
  <Pressable onPress={load}>Load</Pressable>
}
