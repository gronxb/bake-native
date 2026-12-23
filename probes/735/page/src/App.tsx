import { Text, View } from '@bake-native/react';
import './styles.css';

/** A page as high as its viewport: what a bar covers, or space that is left, shows at both ends. */
export default function App() {
  return (
    <View style={{ height: '100vh', justifyContent: 'space-between', backgroundColor: '#bfdbfe' }}>
      <View nativeID="first" style={{ height: 32, justifyContent: 'center', backgroundColor: '#fde68a' }}>
        <Text>first line</Text>
      </View>
      <View nativeID="last" style={{ height: 32, justifyContent: 'center', backgroundColor: '#fca5a5' }}>
        <Text>last line</Text>
      </View>
    </View>
  );
}
