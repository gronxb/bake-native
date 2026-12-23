import { useState } from 'react';
import { Pressable, Text, View } from '@bake-native/react';

// Each event is a console line, and the lines of a step are shown 300 ms after its last one.
let lines: string[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let show: (text: string) => void = () => {};
const note = (line: string) => {
  console.log('ev ' + line);
  lines.push(line);
  clearTimeout(timer);
  timer = setTimeout(() => {
    show('log: ' + lines.join(', '));
    lines = [];
  }, 300);
};
const button = (name: string) => ({
  accessibilityLabel: name,
  onPointerDown: () => note(name + ' pointerdown'),
  onPointerUp: () => note(name + ' pointerup'),
  onPress: () => note(name + ' onPress'),
});

export default function App() {
  const [text, setText] = useState('log:');
  show = setText;
  return (
    <View style={{ width: 360, height: 420 }}>
      <Pressable {...button('Large')} style={{ position: 'absolute', left: 20, top: 20, width: 300, height: 180, backgroundColor: '#3366cc' }}><Text>Large</Text></Pressable>
      <View onClick={() => note('Row click')} style={{ position: 'absolute', left: 20, top: 220, width: 300, height: 80, flexDirection: 'row' }}>
        <Pressable {...button('Left')} style={{ width: 150, height: 80, backgroundColor: '#cc6633' }}><Text>Left</Text></Pressable>
        <Pressable {...button('Right')} style={{ width: 150, height: 80, backgroundColor: '#339966' }}><Text>Right</Text></Pressable>
      </View>
      <Text style={{ position: 'absolute', left: 20, top: 320, width: 320 }}>{text}</Text>
    </View>
  );
}
