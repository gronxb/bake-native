import { KeyboardAvoidingView, Text, TextInput, View } from '@bake-native/react';
import './styles.css';

/** A page as high as its viewport, with a field at its end that makes room for the keyboard. */
export default function App() {
  return (
    <KeyboardAvoidingView style={{ height: '100vh', backgroundColor: '#bfdbfe' }}>
      <View nativeID="first" style={{ height: 32, justifyContent: 'center', backgroundColor: '#fde68a' }}>
        <Text>first line</Text>
      </View>
      <View style={{ flex: 1 }} />
      <View nativeID="last" style={{ height: 32, justifyContent: 'center', backgroundColor: '#fca5a5' }}>
        <Text>line above the field</Text>
      </View>
      <TextInput value="Text field" style={{ height: 40, backgroundColor: '#ffffff', paddingLeft: 8 }} />
    </KeyboardAvoidingView>
  );
}
