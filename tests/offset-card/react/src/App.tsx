/** @jsxImportSource @bake-native/react */
import { Text, View } from '@bake-native/react';
import './styles.css';

// Only for a picture, not for a merge: what `html`, `body` and `#root` paint in a card that is smaller than the window.
export default function App() {
  return (
    <>
      <View className="kid" testID="page-draw-card-kid">
        <Text className="word">Kid</Text>
      </View>
      <View className="below" />
    </>
  );
}
