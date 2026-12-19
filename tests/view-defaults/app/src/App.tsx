import { Pressable } from '@bake-native/react';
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

function PositionedOrder() {
  const [poAbsClicks, setPoAbsClicks] = useState(0);
  const [poFixedClicks, setPoFixedClicks] = useState(0);
  const [poUnderClicks, setPoUnderClicks] = useState(0);

  return (
    <View className="page" testID="view-defaults-page">
      <View className="po-fixed-wrapper">
        <Pressable
          className="po-fixed-overlay"
          testID="po-fixed-overlay"
          accessibilityLabel="Fixed overlay"
          onPress={() => {
            setPoFixedClicks((c) => c + 1);
          }}
        />
        <Pressable
          className="po-under-block po-fixed-under"
          testID="po-fixed-under"
          onPress={() => {
            setPoUnderClicks((c) => c + 1);
          }}
        >
          <Text>{'Fixed underlay text\nSecond line\nThird line'}!</Text>
        </Pressable>
      </View>
      <View className="po-abs-stage" testID="po-abs-stage">
        <Pressable
          className="po-abs-overlay"
          testID="po-abs-overlay"
          accessibilityLabel="Absolute overlay"
          onPress={() => {
            setPoAbsClicks((c) => c + 1);
          }}
        />
        <Pressable
          className="po-under-block po-abs-under"
          testID="po-abs-under"
          onPress={() => {
            setPoUnderClicks((c) => c + 1);
          }}
        >
          <Text>{'Absolute underlay text\nSecond line'}!</Text>
        </Pressable>
      </View>
      <Text testID="po-status">{`po:abs=${poAbsClicks},fixed=${poFixedClicks},under=${poUnderClicks}`}</Text>
    </View>
  );
}

const CLAMP_PART_A = 'First sentence wraps across multiple lines ';
const CLAMP_PART_B = 'inside the narrow container box so two-line clamping clearly truncates the overflow.';
const CLAMP_SAMPLE = CLAMP_PART_A + CLAMP_PART_B;
const LH_SAMPLE = 'Unitless inline line height wraps cleanly across multiple lines without overlapping.';
const LH_INHERIT_SAMPLE = 'Larger child inherits factor';
const PW_WRAP_SAMPLE = 'Wrapped pre-wrap line sample text';

// Compare class-based defaults with explicit reference geometry, then exercise each interactive sample.
export default function App() {
  const [faded, setFaded] = useState(false);
  const [relayoutTick, setRelayoutTick] = useState(0);
  const [showKeepAll, setShowKeepAll] = useState(false);
  const [showLineThrough, setShowLineThrough] = useState(false);
  const [showLineClamp, setShowLineClamp] = useState(false);
  const [dynamicClamped, setDynamicClamped] = useState(true);
  const [showMask, setShowMask] = useState(false);
  const [maskRose, setMaskRose] = useState(false);
  const [showJustifySelf, setShowJustifySelf] = useState(false);
  const [dynamicEnd, setDynamicEnd] = useState(true);
  const [showCurrentColor, setShowCurrentColor] = useState(false);
  const [ccEmerald, setCcEmerald] = useState(false);
  const [showLineHeight, setShowLineHeight] = useState(false);
  const [showLogical, setShowLogical] = useState(false);
  const [logicalWide, setLogicalWide] = useState(true);
  const [showGradBgSize, setShowGradBgSize] = useState(false);
  const [gradBottom, setGradBottom] = useState(false);
  const [showInlineMixed, setShowInlineMixed] = useState(false);
  const [imoCentered, setImoCentered] = useState(false);
  const [showVerticalAlign, setShowVerticalAlign] = useState(false);
  const [showLineBreaks, setShowLineBreaks] = useState(false);
  const [showPositionedOrder, setShowPositionedOrder] = useState(false);
  if (showPositionedOrder) return <PositionedOrder />;

  return (
    <ThemeContext.Provider value="ctx-ok">
      <View className="page" testID="view-defaults-page">
        <View className="stage" testID="view-stage">
          <Text className="tag" testID="view-stage-label">
            pin
          </Text>
          <View className="pin" testID="view-pin" />
        </View>
        <View style={{ position: 'relative', width: 100, height: 100 }} testID="div-stage">
          <Text className="tag" testID="div-stage-label">
            pin
          </Text>
          <View
            style={{
              position: 'absolute',
              left: 10,
              top: 10,
              width: 20,
              height: 20,
              borderWidth: 2,
              borderStyle: 'solid',
              borderColor: 'red',
            }}
            testID="div-pin"
          />
        </View>
        <View className="row" testID="view-row">
          <View className="cell">
            <Text testID="view-row-1">1</Text>
          </View>
          <View className="cell">
            <Text testID="view-row-2">2</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 4 }} testID="div-row">
          <View className="cell">
            <Text testID="div-row-1">1</Text>
          </View>
          <View className="cell">
            <Text testID="div-row-2">2</Text>
          </View>
        </View>
        <View testID="view-plain">
          <View className="cell">
            <Text testID="view-plain-1">1</Text>
          </View>
          <View className="cell">
            <Text testID="view-plain-2">2</Text>
          </View>
        </View>
        <View className="narrow">
          <Text className="label" testID="text-label">
            Label text that runs past its box
          </Text>
        </View>
        <View className="narrow">
          <Text className="label" testID="span-label">
            Label text that runs past its box
          </Text>
        </View>
        <View aria-hidden testID="hidden">
          <Text>Decoration</Text>
          <Pressable accessibilityLabel="Hidden action">
            <Text>Hidden</Text>
          </Pressable>
        </View>
        <Pressable accessibilityLabel="Visible action">
          <Text>Visible</Text>
        </Pressable>
        <ContextEcho />
        <View className="preline-stack">
          <Text className="preline-title" testID="preline-title">
            {'Line One\nLine Two'}
          </Text>
          <Text className="preline-after" testID="preline-after">
            After pre-line
          </Text>
          <Text className="strike-sample" testID="strike-sample">
            Struck price
          </Text>
        </View>
        <View className="fade-row">
          <Pressable
            className="sample-action"
            onPress={() => {
              setFaded(true);
            }}
            accessibilityLabel="Fade out"
          >
            <Text>Fade out</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setRelayoutTick((n) => n + 1);
            }}
            accessibilityLabel="Trigger relayout"
          >
            <Text>Trigger relayout</Text>
          </Pressable>
          <View className={`fade-box${faded ? ' faded' : ''}${relayoutTick > 0 ? ' wider' : ''}`} testID="fade-box" />
          <Text testID="relayout-status">{`relayout:${relayoutTick}`}</Text>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowKeepAll(true);
            }}
            accessibilityLabel="Keep-all"
          >
            <Text>Keep-all</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowLineThrough(true);
            }}
            accessibilityLabel="Line-through"
          >
            <Text>Line-through</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowLineClamp(true);
            }}
            accessibilityLabel="Line-clamp"
          >
            <Text>Line-clamp</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowMask(true);
            }}
            accessibilityLabel="Show mask"
          >
            <Text>Show mask</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowJustifySelf(true);
            }}
            accessibilityLabel="Justify-self"
          >
            <Text>Justify-self</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowCurrentColor(true);
            }}
            accessibilityLabel="CurrentColor"
          >
            <Text>CurrentColor</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowLineHeight(true);
            }}
            accessibilityLabel="Line-height"
          >
            <Text>Line-height</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowLogical(true);
            }}
            accessibilityLabel="Logical props"
          >
            <Text>Logical props</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowGradBgSize(true);
            }}
            accessibilityLabel="Gradient size"
          >
            <Text>Gradient size</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowInlineMixed(true);
            }}
            accessibilityLabel="Inline mixed"
          >
            <Text>Inline mixed</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowVerticalAlign(true);
            }}
            accessibilityLabel="Vertical-align"
          >
            <Text>Vertical-align</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowLineBreaks(true);
            }}
            accessibilityLabel="Line breaks"
          >
            <Text>Line breaks</Text>
          </Pressable>
          <Pressable
            className="sample-action"
            onPress={() => {
              setShowPositionedOrder(true);
            }}
            accessibilityLabel="Positioned order"
          >
            <Text>Positioned order</Text>
          </Pressable>
        </View>
        {showKeepAll && (
          <View className="keep-all-section">
            <View className="keep-all-row">
              <Text className="min-content-normal" testID="min-content-normal">
                안녕하세요 세계
              </Text>
              <Text className="min-content-keep-all" testID="min-content-keep-all">
                안녕하세요 세계
              </Text>
            </View>
            <Text testID="keep-all-end">keep-all-end</Text>
          </View>
        )}
        {showLineThrough && (
          <View className="line-through-section">
            <Text className="line-through-inline" testID="line-through-inline">
              Was{' '}
              <Text className="strike" testID="tag-s">
                $10
              </Text>{' '}
              <Text className="strike" testID="tag-strike">
                $20
              </Text>{' '}
              <Text className="strike" testID="tag-del">
                $30
              </Text>
            </Text>
            <Text testID="line-through-end">line-through-end</Text>
          </View>
        )}
        {showLineClamp && (
          <View className="line-clamp-section">
            <View className="line-clamp-grid">
              <Text className="clamp-box" testID="clamp-plain" numberOfLines={2}>
                {CLAMP_SAMPLE}
              </Text>
              <Text className="clamp-box" testID="clamp-span" numberOfLines={2}>
                <Text>{CLAMP_SAMPLE}</Text>
              </Text>
              <Text className="clamp-box" testID="clamp-nested" numberOfLines={2}>
                <Text>
                  <Text style={{ fontWeight: '700' }}>{CLAMP_SAMPLE}</Text>
                </Text>
              </Text>
              <Text className="clamp-box" testID="clamp-multi" numberOfLines={2}>
                <Text>{CLAMP_PART_A}</Text>
                <Text>{CLAMP_PART_B}</Text>
              </Text>
              <Text style={{ width: 140, fontSize: 14, lineHeight: 20 }} testID="clamp-inline-style" numberOfLines={2}>
                {CLAMP_SAMPLE}
              </Text>
              <Text className="clamp-box" testID="clamp-dynamic" numberOfLines={dynamicClamped ? 2 : undefined}>
                {CLAMP_SAMPLE}
              </Text>
              <Text className="clamp-box" testID="clamp-unclamped">
                {CLAMP_SAMPLE}
              </Text>
            </View>
            <Pressable
              className="sample-action"
              onPress={() => {
                setDynamicClamped((c) => !c);
              }}
              accessibilityLabel="Toggle clamp"
            >
              <Text>Toggle clamp</Text>
            </Pressable>
            <Text testID="line-clamp-end">line-clamp-end</Text>
          </View>
        )}
        {showMask && (
          <View className="mask-section">
            <View className="mask-stage">
              <View
                testID="mask-icon"
                style={{
                  width: 48,
                  height: 48,
                  backgroundColor: maskRose ? '#e11d48' : '#2563eb',
                  borderRadius: 24,
                }}
              />
            </View>
            <View className="mask-stage">
              <View
                className="mask-span-icon"
                testID="mask-span-icon"
                style={{ backgroundColor: maskRose ? '#9333ea' : '#0d9488' }}
              />
            </View>
            <Pressable
              className="sample-action"
              onPress={() => {
                setMaskRose(true);
              }}
              accessibilityLabel="Retint mask"
            >
              <Text>Retint mask</Text>
            </Pressable>
            <Text testID="mask-status">{maskRose ? 'mask:rose' : 'mask:blue'}</Text>
          </View>
        )}
        {showJustifySelf && (
          <View className="justify-self-section">
            <View className="justify-self-grid" testID="grid-js-container">
              <View className="js-box js-start" testID="grid-js-start" />
              <View className="js-box js-center" testID="grid-js-center" />
              <View className="js-box js-end" testID="grid-js-end" />
              <View
                testID="grid-js-inline-end"
                style={{ alignSelf: 'flex-end', width: 60, height: 20, backgroundColor: '#7c3aed' }}
              />
              <View className="js-auto-end" testID="grid-js-auto-end">
                <View className="js-auto-inner" />
              </View>
              <View className={`js-box ${dynamicEnd ? 'js-end' : 'js-start'}`} testID="grid-js-dynamic" />
            </View>
            <Pressable
              className="sample-action"
              onPress={() => {
                setDynamicEnd((v) => !v);
              }}
              accessibilityLabel="Toggle justify-self"
            >
              <Text>Toggle justify-self</Text>
            </Pressable>
            <Text testID="justify-self-status">{dynamicEnd ? 'js:end' : 'js:start'}</Text>
          </View>
        )}
        {showCurrentColor && (
          <View className="currentcolor-section">
            <View className={ccEmerald ? 'cc-row cc-emerald' : 'cc-row cc-rose'} testID="cc-container">
              <View testID="cc-inherited-bg" className="swatch fill" />
              <View testID="cc-own-inline-bg" className="swatch fill blue" />
              <View testID="cc-border-box" className="swatch outline" />
              <View testID="cc-override-bg" className="swatch cc-bg-override fill" />
            </View>
            <Pressable
              className="sample-action"
              onPress={() => {
                setCcEmerald((v) => !v);
              }}
              accessibilityLabel="Toggle currentColor"
            >
              <Text>Toggle currentColor</Text>
            </Pressable>
            <Text testID="currentcolor-status">{ccEmerald ? 'cc:emerald' : 'cc:rose'}</Text>
          </View>
        )}
        {showLineHeight && (
          <View className="line-height-section">
            <View className="lh-grid">
              <Text className="lh-box lh-p factor" testID="lh-unitless-num">
                {LH_SAMPLE}
              </Text>
              <Text className="lh-box lh-p factor" testID="lh-unitless-str">
                {LH_SAMPLE}
              </Text>
              <Text className="lh-box lh-p" testID="lh-explicit-px" style={{ fontSize: 16, lineHeight: 24 }}>
                {LH_SAMPLE}
              </Text>
              <View className="lh-box lh-24">
                <Text className="lh-p" testID="lh-inherited-child" style={{ fontSize: 28, lineHeight: 42 }}>
                  {LH_INHERIT_SAMPLE}
                </Text>
              </View>
              <View className="lh-box lh-24">
                <Text className="lh-p" testID="lh-fixed-child" style={{ fontSize: 28, lineHeight: 24 }}>
                  {LH_INHERIT_SAMPLE}
                </Text>
              </View>
              <View className="lh-box lh-48">
                <Text className="lh-p" testID="lh-normal-child">
                  Normal line
                </Text>
              </View>
            </View>
            <Text testID="lh-status">lh:ready</Text>
          </View>
        )}
        {showLogical && (
          <View className="logical-section">
            <View className="lp-group" testID="lp-ltr-group">
              <View
                className="lp-pad-box"
                testID="lp-ltr-pad-box"
                style={{ paddingLeft: 8, paddingRight: 24, marginTop: 12, marginBottom: 12 }}
              >
                <View className="lp-bar lp-blue" testID="lp-ltr-pad-child" />
              </View>
              <View
                className="lp-pad-box lp-phys-left"
                testID="lp-ltr-start-box"
                style={{ paddingLeft: logicalWide ? 28 : 10 }}
              >
                <View className="lp-bar lp-indigo" testID="lp-ltr-start-child" />
              </View>
            </View>
            <View className="lp-group" testID="lp-rtl-group">
              <View
                className="lp-pad-box"
                testID="lp-rtl-pad-box"
                style={{ paddingLeft: 24, paddingRight: 8, marginTop: 12, marginBottom: 12 }}
              >
                <View className="lp-bar lp-rose" testID="lp-rtl-pad-child" />
              </View>
              <View
                className="lp-pad-box lp-phys-left"
                testID="lp-rtl-start-box"
                style={{ paddingRight: logicalWide ? 28 : 10 }}
              >
                <View className="lp-bar lp-amber" testID="lp-rtl-start-child" />
              </View>
            </View>
            <View className="lp-stages">
              <View className="lp-stage" testID="lp-ltr-stage">
                <View
                  testID="lp-ltr-pin"
                  style={{
                    position: 'absolute',
                    left: logicalWide ? 16 : 44,
                    top: 10,
                    width: 32,
                    height: 24,
                    backgroundColor: '#2563eb',
                  }}
                />
              </View>
              <View className="lp-stage" testID="lp-rtl-stage">
                <View
                  testID="lp-rtl-pin"
                  style={{
                    position: 'absolute',
                    right: logicalWide ? 16 : 44,
                    top: 10,
                    width: 32,
                    height: 24,
                    backgroundColor: '#e11d48',
                  }}
                />
              </View>
            </View>
            <Pressable
              className="sample-action"
              onPress={() => {
                setLogicalWide((v) => !v);
              }}
              accessibilityLabel="Toggle logical"
            >
              <Text>Toggle logical</Text>
            </Pressable>
            <Text testID="lp-status">{logicalWide ? 'lp:wide' : 'lp:narrow'}</Text>
          </View>
        )}
        {showGradBgSize && (
          <View className="grad-size-section">
            <View className="grad-size-grid">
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
            </View>
            <Pressable
              className="sample-action"
              onPress={() => {
                setGradBottom((v) => !v);
              }}
              accessibilityLabel="Toggle grad pos"
            >
              <Text>Toggle grad pos</Text>
            </Pressable>
            <Text testID="grad-size-status">{gradBottom ? 'grad:bottom' : 'grad:top'}</Text>
          </View>
        )}
        {showInlineMixed && (
          <View className="imo-section">
            <View className="imo-box" testID="imo-mixed-box">
              <Text className="imo-block" testID="imo-mixed-top">
                Top block
              </Text>
              <View className="chips">
                <Text className="imo-chip" testID="imo-mixed-span1">
                  Alpha
                </Text>
                <Text className="imo-chip" testID="imo-mixed-span2">
                  Beta
                </Text>
                <Pressable className="imo-ifx-btn" testID="imo-mixed-btn" accessibilityLabel="Action">
                  <Text>Action</Text>
                </Pressable>
              </View>
              <Text className="imo-block" testID="imo-mixed-bottom">
                Bottom block
              </Text>
            </View>
            <View className="imo-box chips" testID="imo-overflow-box">
              <Text className="imo-chip" testID="imo-ov-span1">
                One
              </Text>
              <Text className="imo-chip" testID="imo-ov-span2">
                Two
              </Text>
              <Pressable className="imo-ifx-btn" testID="imo-ov-btn" accessibilityLabel="Run">
                <Text>Run</Text>
              </Pressable>
            </View>
            <View className={`imo-box${imoCentered ? ' imo-center' : ''}`} testID="imo-solo-box">
              <Text className="imo-block" testID="imo-solo-top">
                Header
              </Text>
              <Pressable className="imo-ifx-btn" testID="imo-solo-btn" accessibilityLabel="Solo">
                <Text>Solo</Text>
              </Pressable>
            </View>
            <Pressable
              className="sample-action"
              onPress={() => {
                setImoCentered((v) => !v);
              }}
              accessibilityLabel="Toggle align"
            >
              <Text>Toggle align</Text>
            </Pressable>
            <Text testID="imo-status">{imoCentered ? 'imo:center' : 'imo:left'}</Text>
          </View>
        )}
        {showVerticalAlign && (
          <View className="va-section">
            <View className="va-wrap-row">
              {['base', 'mid', 'inline'].map((mode) => (
                <View key={mode} className="va-wrap-p" testID={'va-wrap-' + mode + '-p'}>
                  <Text>Long wrapped sentence across</Text>
                  <View className="chips">
                    <Text>two lines </Text>
                    <View
                      className={mode === 'base' ? 'mark baseline' : 'mark middle'}
                      testID={'va-wrap-' + mode + '-box'}
                    />
                  </View>
                </View>
              ))}
            </View>
            <View className="va-single-p chips" testID="va-svg-single-p">
              <Text>Icon</Text>
              <View className="mark square baseline" testID="va-svg-base-box" />
              <View className="mark square middle" testID="va-svg-mid-box" />
              <View className="mark baseline" testID="va-ifx-base-box" />
              <View className="mark middle" testID="va-ifx-mid-box" />
            </View>
            <Text testID="va-status">va:ready</Text>
          </View>
        )}
        {showLineBreaks && (
          <View className="br-section">
            <View className="br-grid">
              {[
                ['hello', 'Hello'],
                ['hello-trail', 'Hello\n'],
                ['two-lines', 'Line 1\nLine 2'],
                ['two-lines-trail', 'Line 1\nLine 2\n'],
                ['sole', '\n'],
                ['double-trail', 'Hello\n\n'],
                ['pw-ref', PW_WRAP_SAMPLE],
                ['pw-br2-after', PW_WRAP_SAMPLE + '\n\nAfter'],
                ['pw-br2-trail', PW_WRAP_SAMPLE + '\n\n'],
                ['pw-nl-br2-after', PW_WRAP_SAMPLE + '\n\n\nAfter'],
              ].map(([name, sample]) => (
                <Text key={name} testID={'br-' + name} className="br-box">
                  {sample}
                </Text>
              ))}
            </View>
            <Text testID="br-status">br:ready</Text>
          </View>
        )}
      </View>
    </ThemeContext.Provider>
  );
}
