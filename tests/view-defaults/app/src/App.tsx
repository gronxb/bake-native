import { useContext, useMemo, useState } from 'react';
import { Text, View } from '@bake-native/react';
import { ThemeContext } from './theme-context';

function ContextEcho() {
  const value = useContext(ThemeContext);
  const memoStyle = useMemo(() => ({ paddingTop: 2, paddingBottom: 2 }), []);
  return (
    <View style={memoStyle} testID="context-echo">
      <Text>{value}</Text>
    </View>
  );
}

// A class that sets a property the primitives give a default (position, border-width,
// flex-direction, font-size, white-space) wins over that default, as a class wins over a
// browser's defaults: each View or Text renders as the same class on a div or span. Properties
// no class sets keep the primitives' defaults. tests/e2e/scenarios/view-defaults compares the boxes, the
// border pixels and the accessibility tree on web, iOS and Android (Brownfield row react/view-defaults).
export default function App() {
  const [faded, setFaded] = useState(false);
  const [relayoutTick, setRelayoutTick] = useState(0);
  const [showKeepAll, setShowKeepAll] = useState(false);
  const [showLineThrough, setShowLineThrough] = useState(false);

  return (
    <ThemeContext.Provider value="ctx-ok">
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
        <ContextEcho />
        <div className="preline-stack">
          <p className="preline-title" data-testid="preline-title">
            {'Line One\nLine Two'}
          </p>
          <p className="preline-after" data-testid="preline-after">
            After pre-line
          </p>
          <p className="strike-sample" data-testid="strike-sample">
            Struck price
          </p>
        </div>
        <div className="fade-row">
          <button
            type="button"
            onClick={() => {
              setFaded(true);
            }}
          >
            Fade out
          </button>
          <button
            type="button"
            onClick={() => {
              setRelayoutTick((n) => n + 1);
            }}
          >
            Trigger relayout
          </button>
          <div
            className={`fade-box${faded ? ' faded' : ''}${relayoutTick > 0 ? ' wider' : ''}`}
            data-testid="fade-box"
          />
          <span data-testid="relayout-status">{`relayout:${relayoutTick}`}</span>
          <button
            type="button"
            onClick={() => {
              setShowKeepAll(true);
            }}
          >
            Keep-all
          </button>
          <button
            type="button"
            onClick={() => {
              setShowLineThrough(true);
            }}
          >
            Line-through
          </button>
        </div>
        {showKeepAll && (
          <div className="keep-all-section">
            <div className="keep-all-row">
              <div className="min-content-normal" data-testid="min-content-normal">
                안녕하세요 세계
              </div>
              <div className="min-content-keep-all" data-testid="min-content-keep-all">
                안녕하세요 세계
              </div>
            </div>
            <span data-testid="keep-all-end">keep-all-end</span>
          </div>
        )}
        {showLineThrough && (
          <div className="line-through-section">
            <p className="line-through-inline" data-testid="line-through-inline">
              Was <s data-testid="tag-s">$10</s> <strike data-testid="tag-strike">$20</strike>{' '}
              <del data-testid="tag-del">$30</del>
            </p>
            <span data-testid="line-through-end">line-through-end</span>
          </div>
        )}
      </main>
    </ThemeContext.Provider>
  );
}
