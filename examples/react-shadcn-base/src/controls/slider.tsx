import { View } from '@bake-native/react';
import type { PointerEvent } from 'react';

export function Slider({
  id,
  value,
  onValueChange,
}: {
  id: string;
  value: number;
  onValueChange: (value: number) => void;
}) {
  function slide(e: PointerEvent<Element>) {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width) onValueChange(Math.max(0, Math.min(100, Math.round(((e.clientX - box.left) * 100) / box.width))));
  }
  return (
    <View
      nativeID={id}
      role="slider"
      aria-label="Quality"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className="relative flex flex-row h-7 items-center"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        slide(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) slide(e);
      }}
      onPointerUp={(e) => {
        slide(e);
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
    >
      <View className="pointer-events-none h-1.5 w-full rounded-full bg-muted">
        <View className="h-full rounded-full bg-primary" style={{ width: `${value}%` }} />
      </View>
      <View
        className="pointer-events-none absolute size-4 rounded-full border-2 border-primary bg-white"
        style={{ left: `${value}%`, transform: 'translateX(-50%)' }}
      />
    </View>
  );
}
