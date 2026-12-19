import { Image, Pressable, Text, View } from '@bake-native/react';
import { useRef, useState } from 'react';

export function Gallery({ preview, images = [] }: { preview: string; images?: string[] }) {
  const [index, setIndex] = useState(0);
  const start = useRef<number | null>(null);
  const move = (step: number) => setIndex((i) => (i + step + images.length) % images.length);

  return (
    <View className="gallery">
      <View
        className="hero"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          start.current = event.clientX;
        }}
        onPointerCancel={() => {
          start.current = null;
        }}
        onPointerUp={(event) => {
          if (start.current === null) return;
          const dx = event.clientX - start.current;
          start.current = null;
          if (images.length > 1 && Math.abs(dx) > 40) move(dx < 0 ? 1 : -1);
        }}
      >
        <Image resizeMode="contain" className="photo" source={images[index] ?? preview} alt="Product photo" />
      </View>
      {images.length > 1 && (
        <View className="controls">
          <Pressable className="control" onPress={() => move(-1)}>
            Previous
          </Pressable>
          <Text>{`${index + 1} / ${images.length}`}</Text>
          <Pressable className="control" onPress={() => move(1)}>
            Next
          </Pressable>
        </View>
      )}
    </View>
  );
}
