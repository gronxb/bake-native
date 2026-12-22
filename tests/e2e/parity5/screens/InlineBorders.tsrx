import { Text, View } from '@bake-native/octane';

// parity5 fixture (#294): text-shadow on inline spans, wrapped rounded pills (CSS Break 3 slice),
// dashed rounded badges, 4 per-side border colors, nested span opacity, and RTL mixed inline boxes.
export function InlineBorders() @{
  <View accessibilityRole="main" class="demo inline-borders-demo">
    <Text accessibilityRole="heading" aria-level={2} class="demo-title">Inline borders</Text>
    <Text class="ib-para ib-shadow">
      Shadowed <Text class="ib-pill">rounded pill</Text> and{' '}
      <Text class="ib-dashed">dashed badge</Text> in one line.
    </Text>
    <Text class="ib-para ib-narrow">
      Prefix <Text class="ib-wrap-pill">a wrapped rounded pill spanning across two lines</Text> suffix.
    </Text>
    <Text class="ib-para ib-narrow">
      Alert <Text class="ib-wrap-dashed">dashed inline pill wrapping onto line two</Text> end.
    </Text>
    <Text class="ib-para">
      Sides <Text class="ib-four-sides">four colors</Text> and{' '}
      <Text class="ib-fade">faded <Text class="ib-fade-inner">nested</Text></Text>.
    </Text>
    <Text class="ib-para ib-rtl">
      גרסה <Text class="ib-wrap-pill">תג עגול עטוף בשתי שורות</Text> עם{' '}
      <Text class="ib-dashed">RTL</Text> ו-120 תיקונים.
    </Text>
  </View>
}
