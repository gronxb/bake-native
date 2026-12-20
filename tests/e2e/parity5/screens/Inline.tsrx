import { Text, View } from '@bake-native/octane';

// app-inline only. Keep runs inside Text so wrapping uses the surrounding line.
// Keep the badges with their adjacent words across soft line breaks.
const nbsp = '\u00a0';

export function Inline() @{
  <View accessibilityRole="main" class="demo inline-demo">
    <Text accessibilityRole="heading" aria-level={2} class="demo-title">Inline layout</Text>
    <Text class="ifc lead">
      Release notes{nbsp}<Text class="pill">new</Text>{nbsp}for the{nbsp}
      <Text class="big">spring</Text> update, with a{nbsp}
      <Text class="pill pill-tall">tall badge</Text>{nbsp}and text that wraps across several lines inside a narrow card.
    </Text>
    <View class="ifc center">
      <Text>Centered <Text class="pill">2</Text> line with{' '}
        <Text class="highlight">marked text</Text> that</Text>
      <Text>wraps{'\n'}after a forced break</Text>
    </View>
    <Text class="ifc metrics">H<Text class="low">2</Text>O, x<Text class="high">2</Text>,{' '}
      <Text class="dot mid" /> text-top, <Text class="dot top" /> top and{' '}
      <Text class="dot bottom" /> bottom.</Text>
    <Text class="ifc tags">
      <Text class="tag">alpha</Text>{' '}<Text class="tag">beta</Text>{' '}<Text class="tag">gamma</Text>{' '}
      <Text class="tag">delta</Text>{' '}<Text class="tag">epsilon</Text>{' '}<Text class="tag">zeta</Text>
    </Text>
    <Text class="ifc nested">Outer <Text class="outer">nested{' '}
      <Text class="inner">smaller <Text class="pill">box</Text> text</Text> back</Text> end.</Text>
  </View>
}
