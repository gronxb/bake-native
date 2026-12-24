import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Modal,
  PixelRatio,
  Pressable,
  ScrollView,
  Text,
  View,
  type LayoutChangeEvent,
  type ScrollViewHandle,
  type ViewRef,
} from '@bake-native/react';

type Rect = { x: number; y: number; width: number; height: number };
const fmtRect = (r: Rect | null) =>
  r ? `${r.x.toFixed(2)},${r.y.toFixed(2)},${r.width.toFixed(2)},${r.height.toFixed(2)}` : 'Pending';

export default function App() {
  const [enabled, setEnabled] = useState(true);
  const [reading, setReading] = useState('Pending');
  const [count, setCount] = useState(0);
  const [wideMath, setWideMath] = useState(true);
  const [pressedWidth, setPressedWidth] = useState(0);
  const [releasedWidth, setReleasedWidth] = useState(0);
  const [pointerUpWidth, setPointerUpWidth] = useState(0);
  const [shrunkWidth, setShrunkWidth] = useState(0);
  const [mathVals, setMathVals] = useState([0, 0, 0, 0, 0]);
  // The bake renders the first screen in a made-up window, so the ratio is read after the first
  // commit (first-screen-read).
  const [dpr, setDpr] = useState<number | null>(null);
  useEffect(() => setDpr(PixelRatio.get()), []);

  // measureInWindow state: mount-effect freshness, transformed parent, scrolled box, Modal overlay alignment, detached ref.
  const miwViewRef = useRef<ViewRef>(null);
  const miwTextRef = useRef<ViewRef>(null);
  const miwTargetRef = useRef<ViewRef>(null);
  const miwPlainRef = useRef<ViewRef>(null);
  const miwScrollRef = useRef<ScrollViewHandle>(null);
  const miwScrollItemRef = useRef<ViewRef>(null);
  const miwCoverRef = useRef<ViewRef>(null);
  const miwCardTargetRef = useRef<ViewRef>(null);
  const miwRemovableRef = useRef<ViewRef>(null);
  const retainedRemovable = useRef<ViewRef | null>(null);

  const [mountViewRect, setMountViewRect] = useState<Rect | null>(null);
  const [mountTextRect, setMountTextRect] = useState<Rect | null>(null);
  const [mountPressRect, setMountPressRect] = useState<Rect | null>(null);
  const [plainRect, setPlainRect] = useState<Rect | null>(null);
  const [cardTargetRect, setCardTargetRect] = useState<Rect | null>(null);
  const [scrollItemRect, setScrollItemRect] = useState<Rect | null>(null);
  const [overlayRect, setOverlayRect] = useState<Rect | null>(null);
  const [modalCoverRect, setModalCoverRect] = useState<Rect | null>(null);
  const [showRemovable, setShowRemovable] = useState(true);
  const [detachedRect, setDetachedRect] = useState<Rect | null>(null);

  useLayoutEffect(() => {
    miwViewRef.current?.measureInWindow((x, y, width, height) => setMountViewRect({ x, y, width, height }));
    miwTextRef.current?.measureInWindow((x, y, width, height) => setMountTextRect({ x, y, width, height }));
    miwTargetRef.current?.measureInWindow((x, y, width, height) => setMountPressRect({ x, y, width, height }));
    miwPlainRef.current?.measureInWindow((x, y, width, height) => setPlainRect({ x, y, width, height }));
    miwCardTargetRef.current?.measureInWindow((x, y, width, height) => setCardTargetRect({ x, y, width, height }));
    miwScrollItemRef.current?.measureInWindow((x, y, width, height) => setScrollItemRect({ x, y, width, height }));
    retainedRemovable.current = miwRemovableRef.current;
  }, []);

  useLayoutEffect(() => {
    if (!overlayRect) {
      setModalCoverRect(null);
      return;
    }
    miwCoverRef.current?.measureInWindow((x, y, width, height) => setModalCoverRect({ x, y, width, height }));
  }, [overlayRect]);

  useEffect(() => {
    if (!showRemovable) {
      retainedRemovable.current?.measureInWindow((x, y, width, height) => setDetachedRect({ x, y, width, height }));
    }
  }, [showRemovable]);

  function measure({ nativeEvent: { layout } }: LayoutChangeEvent) {
    setReading([layout.x, layout.y, layout.width, layout.height].join(','));
    setCount((n) => n + 1);
  }
  function setMathSlot(index: number, value: number) {
    const rounded = Math.round(value);
    setMathVals((prev) => (prev[index] === rounded ? prev : prev.map((v, i) => (i === index ? rounded : v))));
  }
  const measureWidth = (event: unknown) =>
    Math.round((event as { currentTarget: Element }).currentTarget.getBoundingClientRect().width);
  const probe = useRef<Element | null>(null);
  // One word per event of "Probe active", in the order they came.
  const [pressOrder, setPressOrder] = useState('');
  const heard = (event: string) => setPressOrder((order) => `${order} ${event}`);
  return (
    <View>
      <Pressable onPress={() => setEnabled((e) => !e)}>
        <Text style={{ fontSize: 14 }}>Toggle listener</Text>
        <Text style={{ fontSize: 14 }}></Text>
      </Pressable>
      <Text nativeID="listening" style={{ fontSize: 14 }}>
        {enabled ? 'Listening' : 'Not listening'}
      </Text>
      <View nativeID="outer">
        <View nativeID="parent">
          <View nativeID="spacer" />
          <Pressable nativeID="box" onLayout={enabled ? measure : undefined}>
            <Text style={{ fontSize: 14 }}>Measure</Text>
            <Text style={{ fontSize: 14 }}></Text>
          </Pressable>
          <View style={{ height: 200, flexShrink: 0 }} />
        </View>
      </View>
      <Text nativeID="reading" style={{ fontSize: 14 }}>
        {reading}
      </Text>
      <Text nativeID="count" style={{ fontSize: 14 }}>
        Events {count}
      </Text>
      <Text nativeID="dpr" style={{ fontSize: 14 }}>
        {dpr === null ? 'Device pixel ratio pending' : `Device pixel ratio ${dpr}`}
      </Text>
      <Pressable onPress={() => setWideMath((w) => !w)}>
        <Text style={{ fontSize: 14 }}>Toggle math container</Text>
        <Text style={{ fontSize: 14 }}></Text>
      </Pressable>
      <View nativeID="math-container" style={{ width: wideMath ? 300 : 100 }}>
        <View nativeID="math-min" onLayout={({ nativeEvent: { layout } }) => setMathSlot(0, layout.width)} />
        <View nativeID="math-clamp" onLayout={({ nativeEvent: { layout } }) => setMathSlot(1, layout.width)} />
        <View nativeID="math-calc" onLayout={({ nativeEvent: { layout } }) => setMathSlot(2, layout.width)} />
        <View nativeID="math-pad">
          <View nativeID="math-pad-child" onLayout={({ nativeEvent: { layout } }) => setMathSlot(3, layout.x)} />
        </View>
        <View nativeID="math-inline">
          <View
            style={{ width: '100%', height: 8 }}
            onLayout={({ nativeEvent: { layout } }) => setMathSlot(4, layout.width)}
          />
        </View>
      </View>
      <Text nativeID="math-reading" style={{ fontSize: 14 }}>
        Math {mathVals.join('/')}
      </Text>
      <View nativeID="press-area">
        <Pressable
          nativeID="press-probe"
          onPressIn={(event) => {
            heard('in');
            setPressedWidth(measureWidth(event));
          }}
          onPressOut={(event) => {
            heard('out');
            probe.current = (event as { currentTarget: Element }).currentTarget;
            setPointerUpWidth(measureWidth(event));
          }}
          onPress={() => {
            heard('press');
            setReleasedWidth(Math.round(probe.current?.getBoundingClientRect().width ?? 0));
          }}
          accessibilityLabel="Probe active"
        >
          <Text style={{ fontSize: 14 }}>Probe active</Text>
        </Pressable>
      </View>
      <Text style={{ fontSize: 14 }}>
        Press widths {pressedWidth}/{releasedWidth}
      </Text>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Text style={{ fontSize: 14 }}>Pointer up width {pointerUpWidth}</Text>
        <Text testID="press-order" style={{ fontSize: 14 }}>
          {`Press order${pressOrder}`}
        </Text>
      </View>
      <Pressable
        nativeID="shrink-probe"
        onPressIn={(event) => setShrunkWidth(measureWidth(event))}
        accessibilityLabel="Shrink"
      >
        <Text style={{ fontSize: 14 }}>Shrink</Text>
      </Pressable>
      <Text style={{ fontSize: 14 }}>Shrunk width {shrunkWidth}</Text>

      <View nativeID="miw-section" style={{ paddingLeft: 20, paddingTop: 10 }}>
        <View ref={miwViewRef} testID="miw-view" style={{ width: 92, height: 26 }}>
          <Text ref={miwTextRef} testID="miw-text" style={{ fontSize: 14 }}>
            Window target text
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 12, paddingBottom: 16 }}>
          <View ref={miwPlainRef} testID="miw-plain" style={{ width: 80, height: 32 }} />
          <View style={{ transform: 'translate(18px, 12px)' }}>
            <Pressable
              ref={miwTargetRef}
              testID="miw-target"
              accessibilityLabel="Window target"
              style={{ width: 112, height: 32 }}
              onPress={() => {
                miwTargetRef.current?.measureInWindow((x, y, width, height) => setOverlayRect({ x, y, width, height }));
              }}
            >
              <Text style={{ fontSize: 14 }}>Window target</Text>
            </Pressable>
          </View>
        </View>
        <View
          testID="miw-offset-card"
          style={{
            marginLeft: 24,
            marginTop: 12,
            width: 220,
            height: 64,
            paddingLeft: 14,
            paddingTop: 12,
            backgroundColor: '#f1f5f9',
          }}
        >
          <Pressable
            ref={miwCardTargetRef}
            testID="miw-card-target"
            accessibilityLabel="Offset card target"
            style={{ width: 120, height: 32 }}
            onPress={() => {
              miwCardTargetRef.current?.measureInWindow((x, y, width, height) =>
                setOverlayRect({ x, y, width, height }),
              );
            }}
          >
            <Text style={{ fontSize: 14 }}>Offset card target</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityLabel="Scroll and remeasure"
          onPress={() => {
            miwScrollRef.current?.scrollTo({ x: 0, y: 30, animated: false });
            miwScrollItemRef.current?.measureInWindow((x, y, width, height) =>
              setScrollItemRect({ x, y, width, height }),
            );
          }}
        >
          <Text style={{ fontSize: 14 }}>Scroll and remeasure</Text>
        </Pressable>
        <Pressable accessibilityLabel="Unmount and measure" onPress={() => setShowRemovable(false)}>
          <Text style={{ fontSize: 14 }}>Unmount and measure</Text>
        </Pressable>
        <Text testID="miw-mount-view" style={{ fontSize: 14 }}>
          MountView {fmtRect(mountViewRect)}
        </Text>
        <Text testID="miw-mount-text" style={{ fontSize: 14 }}>
          MountText {fmtRect(mountTextRect)}
        </Text>
        <Text testID="miw-mount-press" style={{ fontSize: 14 }}>
          MountPress {fmtRect(mountPressRect)}
        </Text>
        <Text testID="miw-plain-reading" style={{ fontSize: 14 }}>
          PlainRect {fmtRect(plainRect)}
        </Text>
        <Text testID="miw-card-reading" style={{ fontSize: 14 }}>
          CardTarget {fmtRect(cardTargetRect)}
        </Text>
        <Text testID="miw-scroll-reading" style={{ fontSize: 14 }}>
          ScrollItem {fmtRect(scrollItemRect)}
        </Text>
        <Text testID="miw-detached-reading" style={{ fontSize: 14 }}>
          Detached {fmtRect(detachedRect)}
        </Text>
        {/* Only measured, never looked at: below the readings, so those are on the screen of a small phone too. */}
        <ScrollView ref={miwScrollRef} testID="miw-scroller" style={{ width: 220, height: 48 }}>
          <View style={{ height: 40, flexShrink: 0 }} />
          <View ref={miwScrollItemRef} testID="miw-scroll-item" style={{ width: 100, height: 24, flexShrink: 0 }} />
          <View style={{ height: 120, flexShrink: 0 }} />
        </ScrollView>
        {showRemovable ? <View ref={miwRemovableRef} testID="miw-removable" style={{ width: 60, height: 18 }} /> : null}
      </View>
      {/* Taller than any test screen, so the page always scrolls: a touch shows its press differently where nothing does. */}
      <View style={{ height: 3000, flexShrink: 0 }} />

      <Modal visible={overlayRect !== null} transparent onRequestClose={() => setOverlayRect(null)}>
        <View style={{ flex: 1 }}>
          <Text testID="miw-modal-reading" style={{ position: 'absolute', left: 16, top: 80, fontSize: 14 }}>
            ModalCover {fmtRect(modalCoverRect)}
          </Text>
          {overlayRect ? (
            <View
              ref={miwCoverRef}
              testID="miw-cover"
              style={{
                position: 'absolute',
                left: overlayRect.x,
                top: overlayRect.y,
                width: overlayRect.width,
                height: overlayRect.height,
                backgroundColor: 'rgba(22, 163, 74, 0.35)',
              }}
            >
              <Pressable accessibilityLabel="Close overlay" onPress={() => setOverlayRect(null)}>
                <Text style={{ fontSize: 14 }}>Close overlay</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}
