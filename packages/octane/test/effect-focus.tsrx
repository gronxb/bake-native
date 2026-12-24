import { Pressable, Text, View } from '@bake-native/octane';
import { useEffect, useLayoutEffect, useState } from 'octane';

// The page of `effect-focus-cases.ts` in core.
export function App({ kind, hook, quiet, call, log, live, api }) @{
  const [n, setN] = useState(0);
  const [f, setF] = useState(0);
  log('render');
  api.bump = () => setN((v) => v + 1);
  const heard = (type) => () => { log(`${type}(n${n} f${f})`); setF((v) => v + 1); };
  useLayoutEffect(() => { if (hook === 'layout' && live()) call(); }, [n]);
  useEffect(() => { if (hook === 'effect' && live()) call(); }, [n]);

  <View>
    <Pressable accessibilityLabel="go" onPress={() => setN((v) => v + 1)}><Text>Go</Text></Pressable>
    @if (kind === 'view') {
      <View tabIndex={0} accessibilityLabel="box" onFocus={heard('focus')} onBlur={quiet ? undefined : heard('blur')} />
    } @else {
      <Pressable accessibilityLabel="box" onFocus={heard('focus')} onBlur={quiet ? undefined : heard('blur')}><Text>Box</Text></Pressable>
    }
    <Text>{'N ' + n + ' F ' + f}</Text>
  </View>
}
