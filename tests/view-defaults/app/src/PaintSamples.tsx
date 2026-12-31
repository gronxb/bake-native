import { Text, View } from '@bake-native/react';

// The browser stylesheet paints real CSS masks and background tiles on these boxes.
export function MaskIcons({ maskRose }: { maskRose: boolean }) {
  return (
    <>
      <View className="mask-stage">
        <View
          className="mask-icon"
          testID="mask-icon"
          style={{
            width: 48,
            height: 48,
            backgroundColor: maskRose ? '#e11d48' : '#2563eb',
          }}
        />
      </View>
      <View className="mask-stage">
        <View
          className="mask-icon mask-span-icon"
          testID="mask-span-icon"
          style={{ backgroundColor: maskRose ? '#9333ea' : '#0d9488' }}
        />
      </View>
    </>
  );
}

export function CurrentColorSwatches() {
  return (
    <>
      <View testID="cc-inherited-bg" className="swatch fill" />
      <View testID="cc-own-inline-bg" className="swatch fill blue" />
      <View testID="cc-border-box" className="swatch outline" />
      <View testID="cc-override-bg" className="swatch cc-bg-override fill" />
    </>
  );
}

export function BoxedWord() {
  return (
    <View className="boxed-word-section">
      <Text className="boxed-word-line" testID="boxed-word">
        before <Text className="boxed-word">boxed</Text> after
      </Text>
      <Text testID="boxed-word-status">boxed:ready</Text>
    </View>
  );
}

export function GradientTiles({ gradBottom }: { gradBottom: boolean }) {
  return (
    <>
      <View className="grad-box" testID="grad-size-top">
        <View className="stripe" />
      </View>
      <View className="grad-box bottom" testID="grad-size-bottom">
        <View className="stripe" />
      </View>
      <View className="grad-box center" testID="grad-size-center-tile">
        <View className="tile" />
      </View>
      <View className={gradBottom ? 'grad-box bottom' : 'grad-box'} testID="grad-size-dynamic">
        <View className="stripe" />
      </View>
    </>
  );
}
