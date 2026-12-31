import { type ComponentRef, useLayoutEffect, useRef, useState } from 'react';
import {
  Modal,
  Overlay,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useKeyboardState,
  View,
  type ViewRef,
} from '@bake-native/react';
import { ScreenStack } from '@bake-native/react/screens';
import { BottomSheet, Header } from '@bake-native/react/ui';
import './styles.css';

type Rect = { x: number; y: number; width: number; height: number };

const fmtRect = (r: Rect | null) =>
  r ? `${r.x.toFixed(2)},${r.y.toFixed(2)},${r.width.toFixed(2)},${r.height.toFixed(2)}` : 'Pending';

/** The keyboard height that the page gets. */
function KeyboardHeight({ testID }: { testID: string }) {
  const { height } = useKeyboardState();
  return (
    <Text testID={testID} style={{ fontSize: 12 }}>
      Keyboard {Math.round(height)}
    </Text>
  );
}

/** A strip that is `100vh` high. It says how high that is, and takes no room. */
function ViewportStrip({ onHeight }: { onHeight: (height: number) => void }) {
  return (
    <View
      onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
      style={{ position: 'absolute', left: 0, top: 0, width: 1, height: '100vh' }}
    />
  );
}

function ViewportHeight({ testID, height }: { testID: string; height: number | null }) {
  return (
    <Text testID={testID} style={{ fontSize: 12 }}>
      100vh {height === null ? 'Pending' : height.toFixed(2)}
    </Text>
  );
}

const home = [{ key: 'card' }];
const details = [...home, { key: 'details' }];
const sample = '한국어iiiiiiii';

export default function App() {
  const [screens, setScreens] = useState(home);
  const back = () => setScreens(home);
  return (
    <ScreenStack
      screens={screens}
      onDismiss={back}
      renderScreen={({ key }) =>
        key === 'card' ? (
          <Card onDetails={() => setScreens(details)} />
        ) : (
          <View style={{ flex: 1, padding: 12, gap: 8, backgroundColor: '#ffffff' }}>
            <Header title="Card details" />
            <Text>Card Korean</Text>
            <Text testID="card-korean" className="sample korean">
              {sample}
            </Text>
            <Text>Geist Mono</Text>
            <Text testID="card-mono" className="sample">
              {sample}
            </Text>
            <Pressable className="card-action" accessibilityLabel="Return to card" onPress={back}>
              <Text>Return to card</Text>
            </Pressable>
          </View>
        )
      }
    />
  );
}

function Card({ onDetails }: { onDetails: () => void }) {
  const [sheet, setSheet] = useState(false);
  const targetRef = useRef<ViewRef>(null);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [answers, setAnswers] = useState(false);
  const [cardText, setCardText] = useState('');
  const [modalText, setModalText] = useState('');
  const [measured, setMeasured] = useState<Rect | null>(null);
  const [cover, setCover] = useState<Rect | null>(null);
  const [typedOpen, setTypedOpen] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [layerOpen, setLayerOpen] = useState(false);
  const [pageHeight, setPageHeight] = useState<number | null>(null);
  const [modalHeight, setModalHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    targetRef.current?.measureInWindow((x, y, width, height) => setMeasured({ x, y, width, height }));
  }, []);

  const openModal = (typed: boolean) => {
    targetRef.current?.measureInWindow((x, y, width, height) => {
      const rect = { x, y, width, height };
      setMeasured(rect);
      setCover(rect);
      setTypedOpen(typed);
    });
  };

  return (
    <View style={{ flex: 1, padding: 12, gap: 8, backgroundColor: '#ffffff' }}>
      <Header title="Card header" />
      <ViewportStrip onHeight={setPageHeight} />
      <TextInput
        ref={inputRef}
        testID="offset-card-input"
        placeholder="Card input"
        value={cardText}
        // No suggestion bar: the Modal's field has the same keyboard, so the two heights can be compared.
        autoCorrect={false}
        // A word that ends in "z" opens the Modal, and closes it in the Modal's field: the keyboard stays up.
        onChangeText={(text) => {
          setCardText(text);
          if (text.endsWith('z')) openModal(true);
        }}
        style={{
          height: 32,
          paddingHorizontal: 8,
          borderWidth: 1,
          borderStyle: 'solid',
          borderColor: '#cbd5e1',
          borderRadius: 6,
        }}
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable
          ref={targetRef}
          testID="offset-card-target"
          accessibilityLabel="Measure card target"
          style={{
            width: 160,
            height: 36,
            paddingHorizontal: 10,
            justifyContent: 'center',
            backgroundColor: '#e2e8f0',
            borderRadius: 6,
          }}
          onPress={() => openModal(false)}
        >
          <Text style={{ fontSize: 14 }}>Measure card target</Text>
        </Pressable>
        <Pressable
          testID="offset-card-layer-btn"
          accessibilityLabel="Show dark layer"
          style={{
            width: 88,
            height: 36,
            paddingHorizontal: 8,
            justifyContent: 'center',
            backgroundColor: '#f1f5f9',
            borderRadius: 6,
          }}
          onPress={() => setLayerOpen(true)}
        >
          <Text style={{ fontSize: 14 }}>Dark layer</Text>
        </Pressable>
      </View>
      <Text testID="offset-card-reading" style={{ fontSize: 12 }}>
        CardMeasure {fmtRect(measured)}
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <KeyboardHeight testID="offset-card-keyboard" />
        <ViewportHeight testID="offset-card-vh" height={pageHeight} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable
          testID="offset-card-overlay-btn"
          accessibilityLabel="Toggle overlay"
          style={{
            width: 140,
            height: 30,
            paddingHorizontal: 8,
            justifyContent: 'center',
            backgroundColor: '#f1f5f9',
            borderRadius: 6,
          }}
          onPress={() => setOverlayOpen((v) => !v)}
        >
          <Text style={{ fontSize: 14 }}>{overlayOpen ? 'Hide overlay' : 'Show overlay'}</Text>
        </Pressable>
        {/* Two focus moves in one handler once hung the app (#638). The timer runs only if it still answers. */}
        <Pressable
          accessibilityLabel={answers ? 'Answers' : 'Focus then blur'}
          style={{
            width: 100,
            height: 30,
            paddingHorizontal: 8,
            justifyContent: 'center',
            backgroundColor: '#f1f5f9',
            borderRadius: 6,
          }}
          onPress={() => {
            setAnswers(false);
            setTimeout(() => setAnswers(true), 500);
            inputRef.current?.focus();
            inputRef.current?.blur();
          }}
        >
          <Text style={{ fontSize: 14 }}>{answers ? 'Answers' : 'Focus, blur'}</Text>
        </Pressable>
      </View>
      <ScrollView
        testID="offset-card-scroll"
        style={{
          height: 84,
          borderWidth: 1,
          borderStyle: 'solid',
          borderColor: '#e2e8f0',
          borderRadius: 6,
          padding: 6,
        }}
      >
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable className="card-action" accessibilityLabel="Card sheet" onPress={() => setSheet(true)}>
            <Text>Card sheet</Text>
          </Pressable>
          <Pressable className="card-action" accessibilityLabel="Card details" onPress={onDetails}>
            <Text>Card details</Text>
          </Pressable>
        </View>
        <Text style={{ height: 32, fontSize: 14 }}>Card row 2</Text>
        <Text style={{ height: 32, fontSize: 14 }}>Card row 3</Text>
        <Text style={{ height: 32, fontSize: 14 }}>Card row 4</Text>
        <Text style={{ height: 32, fontSize: 14 }}>Card row 5</Text>
      </ScrollView>

      <BottomSheet isPresented={sheet} onIsPresentedChange={setSheet} accessibilityLabel="Card options">
        <View style={{ padding: 16, gap: 12 }}>
          <Text>Card options</Text>
          <Pressable className="card-action" accessibilityLabel="Dismiss card sheet" onPress={() => setSheet(false)}>
            <Text>Dismiss card sheet</Text>
          </Pressable>
        </View>
      </BottomSheet>

      {layerOpen ? (
        <Pressable
          testID="offset-card-layer"
          accessibilityLabel="Close dark layer"
          onPress={() => setLayerOpen(false)}
          className="dark-layer"
        />
      ) : null}

      <Overlay visible={overlayOpen} onRequestClose={() => setOverlayOpen(false)}>
        <View
          testID="offset-card-overlay"
          style={{
            position: 'absolute',
            left: 24,
            bottom: 48,
            padding: 10,
            backgroundColor: '#0f172a',
            borderRadius: 8,
            gap: 6,
          }}
        >
          <Text style={{ color: '#ffffff', fontSize: 14 }}>Floating overlay</Text>
          <Pressable accessibilityLabel="Close overlay" onPress={() => setOverlayOpen(false)}>
            <Text style={{ color: '#93c5fd', fontSize: 14 }}>Close overlay</Text>
          </Pressable>
        </View>
      </Overlay>

      <Modal visible={cover !== null} transparent onRequestClose={() => setCover(null)}>
        <View style={{ flex: 1 }}>
          <ViewportStrip onHeight={setModalHeight} />
          {cover ? (
            <View
              testID="offset-card-cover"
              style={{
                position: 'absolute',
                left: cover.x,
                top: cover.y,
                width: cover.width,
                height: cover.height,
                overflow: 'hidden',
                justifyContent: 'center',
                paddingHorizontal: 8,
                backgroundColor: 'rgba(22, 163, 74, 0.35)',
              }}
            >
              <Pressable accessibilityLabel="Close modal" onPress={() => setCover(null)}>
                <Text style={{ fontSize: 14 }}>Close modal</Text>
              </Pressable>
            </View>
          ) : null}
          <View
            style={{
              position: 'absolute',
              left: 16,
              top: cover ? cover.y + cover.height + 8 : 0,
              width: 200,
              padding: 8,
              backgroundColor: '#ffffff',
              borderWidth: 1,
              borderStyle: 'solid',
              borderColor: '#cbd5e1',
              borderRadius: 8,
            }}
          >
            <TextInput
              testID="offset-card-modal-input"
              placeholder="Modal input"
              value={modalText}
              autoFocus={typedOpen}
              autoCorrect={false}
              onChangeText={(text) => {
                setModalText(text);
                if (text.endsWith('z')) setCover(null);
              }}
              style={{ height: 30, paddingHorizontal: 6 }}
            />
            <KeyboardHeight testID="offset-card-modal-keyboard" />
            <ViewportHeight testID="offset-card-modal-vh" height={modalHeight} />
          </View>
        </View>
      </Modal>
    </View>
  );
}
