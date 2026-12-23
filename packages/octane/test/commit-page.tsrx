import { Image, List, Pressable, ScrollView, Text, TextInput, View } from '@bake-native/octane';
import { useLayoutEffect, useState } from 'octane';

const rows = Array.from({ length: 20 }, (_, row) => ({ key: String(row) }));

// The page of `commit-page-cases.ts` in core.
export function App({ report, counts }) @{
  const [mode, setMode] = useState('start');
  const [second, setSecond] = useState(0);
  const [value, setValue] = useState('old');
  const [seen, setSeen] = useState('');
  const saw = (name) => { report(name, mode); setSeen((s) => s + ' ' + name); };
  useLayoutEffect(() => { if (mode === 'twice') setSecond(1); }, [mode]);

  <View>
    @for (const to of ['once', 'twice', 'hide', 'remove']; key to) {
      <Pressable accessibilityLabel={to} onPress={() => setMode(to)}><Text>{to}</Text></Pressable>
    }
    <Pressable accessibilityLabel="submit" onPress={() => report('submit', value)}><Text>Submit</Text></Pressable>
    <Text>{'Mode ' + mode + ' ' + second}</Text>
    <Text>{'Seen' + seen}</Text>
    @if (mode !== 'remove') {
      <View style={{ display: mode === 'hide' ? 'none' : 'flex' }}>
        <TextInput accessibilityLabel="field" style={{ opacity: second ? 0.5 : 1 }} value={value}
          onChangeText={(text) => { setValue(text); saw('input'); }} onBlur={() => saw('blur')} />
      </View>
    }
    <View accessibilityLabel="box" onLayout={() => saw('layout')} />
    <ScrollView accessibilityLabel="scroll" onScroll={() => saw('scroll')}><Text>Row</Text></ScrollView>
    @for (const name of ['list', 'recycled']; key name) {
      <List className={name} recycleItems={name === 'recycled'} data={rows.slice(0, counts[second])} itemHeight={20}
        style={{ height: 40 }} renderItem={({ item }) => <Text>{'Row ' + item.key + ' ' + mode}</Text>} />
    }
    <Image accessibilityLabel="image" source={{ uri: 'https://a.test/a.png' }} onLoad={() => saw('load')} />
    <View accessibilityLabel="moving" onTransitionEnd={() => saw('transitionend')} onAnimationEnd={() => saw('animationend')} />
  </View>
}
