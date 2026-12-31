import { Text, View } from '@bake-native/octane';

// parity5 fixture (#294): text-shadow on inline spans, wrapped rounded pills (CSS Break 3 slice),
// rounded pills with a color and a width per side, square per-side colors, nested span opacity, and
// RTL mixed inline boxes.
export function InlineBorders() @{
  <View accessibilityRole="main" class="demo inline-borders-demo">
    <Text accessibilityRole="heading" aria-level={2} class="demo-title">Inline borders</Text>
    <Text class="ib-para ib-shadow">
      Shadowed <Text class="ib-pill">rounded pill</Text> and{' '}
      <Text class="ib-sides">uneven badge</Text> in one line.
    </Text>
    <Text class="ib-para ib-narrow">
      Prefix <Text class="ib-wrap-pill">a wrapped rounded pill spanning across two lines</Text> suffix.
    </Text>
    <Text class="ib-para ib-narrow">
      Alert <Text class="ib-wrap-sides">uneven inline pill wrapping onto line two</Text> end.
    </Text>
    <Text class="ib-para">
      Sides <Text class="ib-four-sides">four colors</Text> and{' '}
      <Text class="ib-fade">faded <Text class="ib-fade-inner">nested</Text></Text>.
    </Text>
    <Text class="ib-para ib-rtl">
      גרסה <Text class="ib-wrap-pill">תג עגול עטוף בשתי שורות</Text> עם{' '}
      <Text class="ib-sides">RTL</Text> ו-120 תיקונים.
    </Text>
  </View>
}
