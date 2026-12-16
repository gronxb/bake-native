import { Text, View } from '@bake-native/react';

// A class that sets a property the primitives give a default (position, border-width,
// flex-direction, font-size, white-space) wins over that default, as a class wins over a
// browser's defaults: each View or Text renders as the same class on a div or span. Properties
// no class sets keep the primitives' defaults. tests/e2e/scenarios/view-defaults compares the boxes, the
// border pixels and the accessibility tree on web, iOS and Android (Brownfield row react/view-defaults).
export default function App() {
  return (
    <main className="page">
      <div className="stage" data-testid="view-stage">
        <span className="tag" data-testid="view-stage-label">
          pin
        </span>
        <View className="pin" testID="view-pin" />
      </div>
      <div className="stage" data-testid="div-stage">
        <span className="tag" data-testid="div-stage-label">
          pin
        </span>
        <div className="pin" data-testid="div-pin" />
      </div>
      <View className="row" testID="view-row">
        <View className="cell">
          <Text testID="view-row-1">1</Text>
        </View>
        <View className="cell">
          <Text testID="view-row-2">2</Text>
        </View>
      </View>
      <div className="row" data-testid="div-row">
        <div className="cell">
          <span data-testid="div-row-1">1</span>
        </div>
        <div className="cell">
          <span data-testid="div-row-2">2</span>
        </div>
      </div>
      <View testID="view-plain">
        <View className="cell">
          <Text testID="view-plain-1">1</Text>
        </View>
        <View className="cell">
          <Text testID="view-plain-2">2</Text>
        </View>
      </View>
      <div className="narrow">
        <Text className="label" testID="text-label">
          Label text that runs past its box
        </Text>
      </div>
      <div className="narrow">
        <span className="label" data-testid="span-label">
          Label text that runs past its box
        </span>
      </div>
      <View aria-hidden testID="hidden">
        <Text>Decoration</Text>
        <button type="button" aria-label="Hidden action">
          Hidden
        </button>
      </View>
      <button type="button" aria-label="Visible action">
        Visible
      </button>
    </main>
  );
}
