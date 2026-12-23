import { Text, TextInput, View } from '@bake-native/react';
import './styles.css';

// Nothing gives these fields a width except `size` and the font: layout asks the host for the advance of 'x' and '0'
// (on Android Paint.getTextRunAdvances). The text in a field must not change its width, so one field of a pair has Korean text.
// Each ruler is a line of 30 'x', measured by the other way through the text layout. `fixed` is the control with a width of its own.
const FONTS = ['sans', 'bold', 'mono'];

export default function App() {
  return (
    <View className="page">
      {FONTS.map((font) => (
        <View key={font} style={{ gap: 6 }}>
          <Text className={`ruler ${font}`} testID={`ruler-${font}`}>
            {'x'.repeat(30)}
          </Text>
          <TextInput className={`field ${font}`} testID={`empty-8-${font}`} size={8} />
          <TextInput className={`field ${font}`} testID={`korean-8-${font}`} size={8} defaultValue="안녕하세요 세계" />
          <TextInput
            className={`field ${font}`}
            testID={`korean-30-${font}`}
            size={30}
            placeholder="주소를 입력하세요"
          />
        </View>
      ))}
      <TextInput className="field" testID="default-sans" defaultValue="기본 너비" />
      <TextInput className="field fixed" testID="fixed" defaultValue="고정 너비" />
    </View>
  );
}
