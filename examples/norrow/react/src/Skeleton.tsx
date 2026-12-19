import { View } from '@bake-native/react';
// The React version of ../src/Skeleton.tsrx. Skeleton screens: grey blocks in the shape of the
// content they stand in for, with a light band sweeping across them (a transform keyframe, run by
// the compositor). The rules live in styles.css (.sk ...).

/** One block. `w` a CSS length (default 100%), `h` in px, `r` a radius. */
export function Sk({ w, h, r }: { w?: number | `${number}%`; h: number; r?: number }) {
  return (
    <View className="sk" style={{ width: w ?? '100%', height: h, borderRadius: r ?? 8 }}>
      <View className="sk-shine"></View>
    </View>
  );
}

const range = (n: number) => Array.from({ length: n }, (_, k) => k);

/** A grid of product cards: a square picture, a name, a price. */
export function GridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <View className="sk-grid" accessibilityLabel="Loading products">
      {range(count).map((i) => (
        <View className="sk-col" key={i}>
          <Sk h={164} r={12} />
          <Sk w={i % 2 ? '70%' : '84%'} h={14} />
          <Sk w="52%" h={12} />
          <Sk w="32%" h={14} />
        </View>
      ))}
    </View>
  );
}

/** List rows: a picture, two lines, a price on the right. */
export function RowSkeletons({ count = 6 }: { count?: number }) {
  return (
    <View className="sk-rows" accessibilityLabel="Loading products">
      {range(count).map((i) => (
        <View className="sk-row" key={i}>
          <Sk w={64} h={64} r={12} />
          <View className="sk-col" style={{ flex: 1 }}>
            <Sk w={i % 2 ? '60%' : '72%'} h={14} />
            <Sk w={i % 3 ? '44%' : '52%'} h={12} />
          </View>
          <View className="sk-side">
            <Sk w={48} h={14} />
            <Sk w={32} h={12} />
          </View>
        </View>
      ))}
    </View>
  );
}
