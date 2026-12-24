import { Image, Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';
import photo from './images/photo.png';
import tint from './images/tint.png';
import './styles.css';

// Images inside a clip that is turned, as in a flipped or tilted card, for #995
// (tests/e2e/scenarios/tilted-images, every platform). A red photo fills each print. The veil over it is a
// box with `overflow: hidden` and an opacity between 0 and 1, and its green image covers the left half.
//   tilted  one print, its clip turned by 30 degrees
//   stack   the same print eight times in one place, as the eight tiles of a card
//   plain   the same print without a turned clip
// EXPECTED on Android 9 (API 28), not proven yet: in `tilted` and `stack` the photo is missing, and the
// green image in the veil may be too, until "Veil" makes the veil opaque. `plain` tells whether the turn
// matters. The blue of the stage then shows in place of the photo.
// The same page in Octane is ../../octane.

function Print({ veil }: { veil: number }) {
  return (
    <View className="print">
      <Image className="photo" source={photo} alt="" />
      <View className="veil" style={{ opacity: veil }}>
        <Image className="tint" source={tint} alt="" />
      </View>
    </View>
  );
}

function Tilted({ veil }: { veil: number }) {
  return (
    <View className="layer">
      <View className="tilted-clip">
        <View className="upright">
          <Print veil={veil} />
        </View>
      </View>
    </View>
  );
}

const STACK = [0, 1, 2, 3, 4, 5, 6, 7];

export default function App() {
  const [solid, setSolid] = useState(false);
  const veil = solid ? 1 : 0.5;
  return (
    <View className="page">
      <Pressable className="button" onPress={() => setSolid((value) => !value)}>
        <Text>Veil</Text>
      </Pressable>
      <Text>{solid ? 'veil: solid' : 'veil: half'}</Text>
      <View className="row">
        <View className="stage" testID="tilted">
          <Tilted veil={veil} />
        </View>
        <View className="stage" testID="plain">
          <View className="layer">
            <Print veil={veil} />
          </View>
        </View>
      </View>
      <View className="stage" testID="stack">
        {STACK.map((i) => (
          <Tilted key={i} veil={veil} />
        ))}
      </View>
    </View>
  );
}
