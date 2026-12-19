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
    <main className="page" data-testid="view-defaults-page">
      <div className="po-fixed-wrapper">
        <button
          type="button"
          className="po-fixed-overlay"
          data-testid="po-fixed-overlay"
          aria-label="Fixed overlay"
          onClick={() => {
            setPoFixedClicks((c) => c + 1);
          }}
        />
        <div
          className="po-under-block po-fixed-under"
          data-testid="po-fixed-under"
          onClick={() => {
            setPoUnderClicks((c) => c + 1);
          }}
        >
          {'Fixed underlay text\nSecond line\nThird line'}
          <span>!</span>
        </div>
      </div>
      <div className="po-abs-stage" data-testid="po-abs-stage">
        <button
          type="button"
          className="po-abs-overlay"
          data-testid="po-abs-overlay"
          aria-label="Absolute overlay"
          onClick={() => {
            setPoAbsClicks((c) => c + 1);
          }}
        />
        <div
          className="po-under-block po-abs-under"
          data-testid="po-abs-under"
          onClick={() => {
            setPoUnderClicks((c) => c + 1);
          }}
        >
          {'Absolute underlay text\nSecond line'}
          <span>!</span>
        </div>
      </div>
      <span data-testid="po-status">{`po:abs=${poAbsClicks},fixed=${poFixedClicks},under=${poUnderClicks}`}</span>
    </main>
  );
}

const CLAMP_PART_A = 'First sentence wraps across multiple lines ';
const CLAMP_PART_B = 'inside the narrow container box so two-line clamping clearly truncates the overflow.';
const CLAMP_SAMPLE = CLAMP_PART_A + CLAMP_PART_B;
const LH_SAMPLE = 'Unitless inline line height wraps cleanly across multiple lines without overlapping.';
const LH_INHERIT_SAMPLE = 'Larger child inherits factor';
const PW_WRAP_SAMPLE = 'Wrapped pre-wrap line sample text';

const MASK_CIRCLE_SVG =
  'url("data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20viewBox=%270%200%2024%2024%27%3E%3Ccircle%20cx=%2712%27%20cy=%2712%27%20r=%2710%27%20fill=%27black%27/%3E%3C/svg%3E")';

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
      <main className="page" data-testid="view-defaults-page">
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
          <button
            type="button"
            onClick={() => {
              setShowLineClamp(true);
            }}
          >
            Line-clamp
          </button>
          <button
            type="button"
            onClick={() => {
              setShowMask(true);
            }}
          >
            Show mask
          </button>
          <button
            type="button"
            onClick={() => {
              setShowJustifySelf(true);
            }}
          >
            Justify-self
          </button>
          <button
            type="button"
            onClick={() => {
              setShowCurrentColor(true);
            }}
          >
            CurrentColor
          </button>
          <button
            type="button"
            onClick={() => {
              setShowLineHeight(true);
            }}
          >
            Line-height
          </button>
          <button
            type="button"
            onClick={() => {
              setShowLogical(true);
            }}
          >
            Logical props
          </button>
          <button
            type="button"
            onClick={() => {
              setShowGradBgSize(true);
            }}
          >
            Gradient size
          </button>
          <button
            type="button"
            onClick={() => {
              setShowInlineMixed(true);
            }}
          >
            Inline mixed
          </button>
          <button
            type="button"
            onClick={() => {
              setShowVerticalAlign(true);
            }}
          >
            Vertical-align
          </button>
          <button
            type="button"
            onClick={() => {
              setShowLineBreaks(true);
            }}
          >
            Line breaks
          </button>
          <button
            type="button"
            onClick={() => {
              setShowPositionedOrder(true);
            }}
          >
            Positioned order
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
        {showLineClamp && (
          <div className="line-clamp-section">
            <div className="line-clamp-grid">
              <div className="clamp-box clamp-2" data-testid="clamp-plain">
                {CLAMP_SAMPLE}
              </div>
              <div className="clamp-box clamp-2" data-testid="clamp-span">
                <span>{CLAMP_SAMPLE}</span>
              </div>
              <div className="clamp-box clamp-2" data-testid="clamp-nested">
                <span>
                  <strong>{CLAMP_SAMPLE}</strong>
                </span>
              </div>
              <div className="clamp-box clamp-2" data-testid="clamp-multi">
                <span>{CLAMP_PART_A}</span>
                <span>{CLAMP_PART_B}</span>
              </div>
              <div
                className="clamp-box"
                data-testid="clamp-inline-style"
                style={{
                  display: '-webkit-box',
                  WebkitBoxOrient: 'vertical',
                  WebkitLineClamp: 2,
                  overflow: 'hidden',
                }}
              >
                <span>{CLAMP_SAMPLE}</span>
              </div>
              <div className={`clamp-box${dynamicClamped ? ' clamp-2' : ''}`} data-testid="clamp-dynamic">
                <span>{CLAMP_SAMPLE}</span>
              </div>
              <div className="clamp-box" data-testid="clamp-unclamped">
                <span>{CLAMP_SAMPLE}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDynamicClamped((c) => !c);
              }}
            >
              Toggle clamp
            </button>
            <span data-testid="line-clamp-end">line-clamp-end</span>
          </div>
        )}
        {showMask && (
          <div className="mask-section">
            <div className="mask-stage">
              <div
                data-testid="mask-icon"
                style={{
                  width: 48,
                  height: 48,
                  backgroundColor: maskRose ? '#e11d48' : '#2563eb',
                  maskImage: MASK_CIRCLE_SVG,
                  WebkitMaskImage: MASK_CIRCLE_SVG,
                  maskSize: 'contain',
                  WebkitMaskSize: 'contain',
                  maskPosition: 'center',
                  WebkitMaskPosition: 'center',
                  maskRepeat: 'no-repeat',
                  WebkitMaskRepeat: 'no-repeat',
                }}
              />
            </div>
            <div className="mask-stage">
              <span
                className="mask-span-icon"
                data-testid="mask-span-icon"
                style={{ backgroundColor: maskRose ? '#9333ea' : '#0d9488' }}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setMaskRose(true);
              }}
            >
              Retint mask
            </button>
            <span data-testid="mask-status">{maskRose ? 'mask:rose' : 'mask:blue'}</span>
          </div>
        )}
        {showJustifySelf && (
          <div className="justify-self-section">
            <div className="justify-self-grid" data-testid="grid-js-container">
              <div className="js-box js-start" data-testid="grid-js-start" />
              <div className="js-box js-center" data-testid="grid-js-center" />
              <div className="js-box js-end" data-testid="grid-js-end" />
              <div
                data-testid="grid-js-inline-end"
                style={{ justifySelf: 'end', width: 60, height: 20, backgroundColor: '#7c3aed' }}
              />
              <div className="js-auto-end" data-testid="grid-js-auto-end">
                <div className="js-auto-inner" />
              </div>
              <div className={`js-box ${dynamicEnd ? 'js-end' : 'js-start'}`} data-testid="grid-js-dynamic" />
            </div>
            <button
              type="button"
              onClick={() => {
                setDynamicEnd((v) => !v);
              }}
            >
              Toggle justify-self
            </button>
            <span data-testid="justify-self-status">{dynamicEnd ? 'js:end' : 'js:start'}</span>
          </div>
        )}
        {showCurrentColor && (
          <div className="currentcolor-section">
            <div className={ccEmerald ? 'cc-row cc-emerald' : 'cc-row cc-rose'} data-testid="cc-container">
              <div data-testid="cc-inherited-bg" style={{ width: 48, height: 48, backgroundColor: 'currentColor' }} />
              <div
                data-testid="cc-own-inline-bg"
                style={{ width: 48, height: 48, color: '#2563eb', backgroundColor: 'currentcolor' }}
              />
              <div
                data-testid="cc-border-box"
                style={{
                  width: 48,
                  height: 48,
                  backgroundColor: '#ffffff',
                  borderWidth: 8,
                  borderStyle: 'solid',
                  borderColor: 'currentColor',
                }}
              />
              <div
                className="cc-bg-override"
                data-testid="cc-override-bg"
                style={{ width: 48, height: 48, backgroundColor: 'CURRENTCOLOR' }}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setCcEmerald((v) => !v);
              }}
            >
              Toggle currentColor
            </button>
            <span data-testid="currentcolor-status">{ccEmerald ? 'cc:emerald' : 'cc:rose'}</span>
          </div>
        )}
        {showLineHeight && (
          <div className="line-height-section">
            <div className="lh-grid">
              <p className="lh-box lh-p" data-testid="lh-unitless-num" style={{ fontSize: 16, lineHeight: 1.5 }}>
                {LH_SAMPLE}
              </p>
              <p className="lh-box lh-p" data-testid="lh-unitless-str" style={{ fontSize: 16, lineHeight: '1.5' }}>
                {LH_SAMPLE}
              </p>
              <p className="lh-box lh-p" data-testid="lh-explicit-px" style={{ fontSize: 16, lineHeight: '24px' }}>
                {LH_SAMPLE}
              </p>
              <div className="lh-box" style={{ fontSize: 16, lineHeight: 1.5 }}>
                <p className="lh-p" data-testid="lh-inherited-child" style={{ fontSize: 28 }}>
                  {LH_INHERIT_SAMPLE}
                </p>
              </div>
              <div className="lh-box" style={{ fontSize: 16, lineHeight: '24px' }}>
                <p className="lh-p" data-testid="lh-fixed-child" style={{ fontSize: 28 }}>
                  {LH_INHERIT_SAMPLE}
                </p>
              </div>
              <div className="lh-box" style={{ fontSize: 16, lineHeight: '48px' }}>
                <p className="lh-p" data-testid="lh-normal-child" style={{ lineHeight: 'normal' }}>
                  Normal line
                </p>
              </div>
            </div>
            <span data-testid="lh-status">lh:ready</span>
          </div>
        )}
        {showLogical && (
          <div className="logical-section">
            <div className="lp-group" dir="ltr" data-testid="lp-ltr-group">
              <div
                className="lp-pad-box"
                data-testid="lp-ltr-pad-box"
                style={{ paddingInline: '8px 24px', marginBlock: 12 }}
              >
                <div className="lp-bar lp-blue" data-testid="lp-ltr-pad-child" />
              </div>
              <div
                className="lp-pad-box lp-phys-left"
                data-testid="lp-ltr-start-box"
                style={{ paddingInlineStart: logicalWide ? 28 : 10 }}
              >
                <div className="lp-bar lp-indigo" data-testid="lp-ltr-start-child" />
              </div>
            </div>
            <div className="lp-group" dir="rtl" data-testid="lp-rtl-group">
              <div
                className="lp-pad-box"
                data-testid="lp-rtl-pad-box"
                style={{ paddingInline: '8px 24px', marginBlock: 12 }}
              >
                <div className="lp-bar lp-rose" data-testid="lp-rtl-pad-child" />
              </div>
              <div
                className="lp-pad-box lp-phys-left"
                data-testid="lp-rtl-start-box"
                style={{ paddingInlineStart: logicalWide ? 28 : 10 }}
              >
                <div className="lp-bar lp-amber" data-testid="lp-rtl-start-child" />
              </div>
            </div>
            <div className="lp-stages">
              <div className="lp-stage" dir="ltr" data-testid="lp-ltr-stage">
                <div
                  data-testid="lp-ltr-pin"
                  style={{
                    position: 'absolute',
                    insetInlineStart: logicalWide ? 16 : 44,
                    insetBlockStart: 10,
                    inlineSize: 32,
                    blockSize: 24,
                    backgroundColor: '#2563eb',
                  }}
                />
              </div>
              <div className="lp-stage" dir="rtl" data-testid="lp-rtl-stage">
                <div
                  data-testid="lp-rtl-pin"
                  style={{
                    position: 'absolute',
                    insetInlineStart: logicalWide ? 16 : 44,
                    insetBlockStart: 10,
                    inlineSize: 32,
                    blockSize: 24,
                    backgroundColor: '#e11d48',
                  }}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setLogicalWide((v) => !v);
              }}
            >
              Toggle logical
            </button>
            <span data-testid="lp-status">{logicalWide ? 'lp:wide' : 'lp:narrow'}</span>
          </div>
        )}
        {showGradBgSize && (
          <div className="grad-size-section">
            <div className="grad-size-grid">
              <div className="grad-box grad-top-4px" data-testid="grad-size-top" />
              <div className="grad-box grad-bottom-4px" data-testid="grad-size-bottom" />
              <div
                className="grad-box"
                data-testid="grad-size-center-tile"
                style={{
                  backgroundColor: '#f1f5f9',
                  backgroundImage: 'linear-gradient(90deg, #16a34a, #16a34a)',
                  backgroundSize: '26px 16px',
                  backgroundPosition: 'center',
                  backgroundRepeat: 'no-repeat',
                }}
              />
              <div
                className={`grad-box ${gradBottom ? 'grad-bottom-4px' : 'grad-top-4px'}`}
                data-testid="grad-size-dynamic"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setGradBottom((v) => !v);
              }}
            >
              Toggle grad pos
            </button>
            <span data-testid="grad-size-status">{gradBottom ? 'grad:bottom' : 'grad:top'}</span>
          </div>
        )}
        {showInlineMixed && (
          <div className="imo-section">
            <div className="imo-box" data-testid="imo-mixed-box">
              <div className="imo-block" data-testid="imo-mixed-top">
                Top block
              </div>
              <span className="imo-chip" data-testid="imo-mixed-span1">
                Alpha
              </span>
              <span className="imo-chip" data-testid="imo-mixed-span2">
                Beta
              </span>
              <button type="button" className="imo-ifx-btn" data-testid="imo-mixed-btn">
                Action
              </button>
              <div className="imo-block" data-testid="imo-mixed-bottom">
                Bottom block
              </div>
            </div>
            <div className="imo-box imo-overflow-auto" data-testid="imo-overflow-box">
              <span className="imo-chip" data-testid="imo-ov-span1">
                One
              </span>
              <span className="imo-chip" data-testid="imo-ov-span2">
                Two
              </span>
              <button type="button" className="imo-ifx-btn" data-testid="imo-ov-btn">
                Run
              </button>
            </div>
            <div className={`imo-box${imoCentered ? ' imo-center' : ''}`} data-testid="imo-solo-box">
              <div className="imo-block" data-testid="imo-solo-top">
                Header
              </div>
              <button type="button" className="imo-ifx-btn" data-testid="imo-solo-btn">
                Solo
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setImoCentered((v) => !v);
              }}
            >
              Toggle align
            </button>
            <span data-testid="imo-status">{imoCentered ? 'imo:center' : 'imo:left'}</span>
          </div>
        )}
        {showVerticalAlign && (
          <div className="va-section">
            <div className="va-wrap-row">
              <p className="va-wrap-p" data-testid="va-wrap-base-p">
                Long wrapped sentence across two lines{' '}
                <span className="va-svg-box va-baseline" data-testid="va-wrap-base-box">
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="8" cy="8" r="6" fill="#2563eb" />
                  </svg>
                </span>
              </p>
              <p className="va-wrap-p" data-testid="va-wrap-mid-p">
                Long wrapped sentence across two lines{' '}
                <span className="va-svg-box va-middle" data-testid="va-wrap-mid-box">
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="8" cy="8" r="6" fill="#16a34a" />
                  </svg>
                </span>
              </p>
              <p className="va-wrap-p" data-testid="va-wrap-inline-p">
                Long wrapped sentence across two lines{' '}
                <span className="va-svg-box" data-testid="va-wrap-inline-box" style={{ verticalAlign: 'middle' }}>
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="8" cy="8" r="6" fill="#7c3aed" />
                  </svg>
                </span>
              </p>
            </div>
            <p className="va-single-p" data-testid="va-svg-single-p">
              Icon{' '}
              <span className="va-svg-box va-baseline" data-testid="va-svg-base-box">
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                  <rect x="2" y="2" width="12" height="12" rx="3" fill="#2563eb" />
                </svg>
              </span>{' '}
              <span className="va-svg-box va-middle" data-testid="va-svg-mid-box">
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                  <rect x="2" y="2" width="12" height="12" rx="3" fill="#16a34a" />
                </svg>
              </span>{' '}
              <span className="va-ifx-box va-baseline" data-testid="va-ifx-base-box">
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <circle cx="7" cy="7" r="5" fill="#d97706" />
                </svg>
              </span>{' '}
              <span className="va-ifx-box va-middle" data-testid="va-ifx-mid-box">
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <circle cx="7" cy="7" r="5" fill="#e11d48" />
                </svg>
              </span>
            </p>
            <span data-testid="va-status">va:ready</span>
          </div>
        )}
        {showLineBreaks && (
          <div className="br-section">
            <div className="br-grid">
              <p className="br-box" data-testid="br-hello">
                Hello
              </p>
              <p className="br-box" data-testid="br-hello-trail">
                Hello
                <br />
              </p>
              <p className="br-box" data-testid="br-two-lines">
                Line 1
                <br />
                Line 2
              </p>
              <p className="br-box" data-testid="br-two-lines-trail">
                Line 1
                <br />
                Line 2
                <br />
              </p>
              <p className="br-box" data-testid="br-sole">
                <br />
              </p>
              <p className="br-box" data-testid="br-double-trail">
                Hello
                <br />
                <br />
              </p>
              <p className="br-box br-pw" data-testid="br-pw-ref">
                {PW_WRAP_SAMPLE}
              </p>
              <p className="br-box br-pw" data-testid="br-pw-br2-after">
                {PW_WRAP_SAMPLE}
                <br />
                <br />
                After
              </p>
              <p className="br-box br-pw" data-testid="br-pw-br2-trail">
                {PW_WRAP_SAMPLE}
                <br />
                <br />
              </p>
              <p className="br-box br-pw" data-testid="br-pw-nl-br2-after">
                {`${PW_WRAP_SAMPLE}\n`}
                <br />
                <br />
                After
              </p>
            </div>
            <span data-testid="br-status">br:ready</span>
          </div>
        )}
      </main>
    </ThemeContext.Provider>
  );
}
