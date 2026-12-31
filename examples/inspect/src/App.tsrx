import { useState, useEffect } from 'octane';
import { exposeState } from '@bake-native/octane/devtools';

// The `bake inspect` example: one source for web and Windows. A ticker on a 1 s
// interval (the clock fixture drives it), a greeting fetched from an API the test mocks (the
// net fixture answers it), and the app state exposed to `bake inspect state`.
// tests/e2e/tests/inspect.e2e.ts runs the same test file on both.
const API = 'https://api.example.com/greeting';

let ticksNow = 0;
let greetingNow = '';
exposeState('ticks', () => ticksNow);
exposeState('greeting', () => greetingNow);

export function App() @{
  const [ticks, setTicks] = useState(0);
  const [greeting, setGreeting] = useState('');
  const [status, setStatus] = useState('Idle');

  useEffect(() => {
    const id = setInterval(() => {
      ticksNow += 1;
      setTicks(ticksNow);
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const load = async () => {
    setStatus('Loading');
    try {
      const res = await fetch(API, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.json();
      greetingNow = body.message;
      setGreeting(body.message);
      setStatus('Loaded');
    } catch (e) {
      setStatus('Failed: ' + e.message);
    }
  };

  <view accessibilityRole="main" class="page">
    <text accessibilityRole="heading" aria-level={1} class="title">Inspect</text>
    <text class="ticks" testID="ticks">{'Ticks: ' + ticks}</text>
    <pressable accessibilityRole="button" class="load" testID="load" onPress={load}>Load greeting</pressable>
    <text class="status" testID="status">{status}</text>
    @if (greeting) {
      <text class="greeting" testID="greeting">{greeting}</text>
    }
  </view>
}
