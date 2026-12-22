import { Modal, Pressable, Text, TextInput, View } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';

type Box = { x: number; y: number; width: number; height: number };
function frame({ x, y, width, height }: Box) {
  return Math.round(width) + 'x' + Math.round(height) + '@' + Math.round(x) + ',' + Math.round(y);
}
function height(e: unknown) {
  return Math.round((e as { currentTarget: Element }).currentTarget.getBoundingClientRect().height);
}

function MeasureButton({ label, measure }: { label: string; measure: () => void }) {
  const [down, setDown] = useState(0);
  const [up, setUp] = useState(0);
  return (
    <>
      <Pressable
        className="action secondary measure-action"
        onPressIn={(event) => setDown(height(event))}
        onPressOut={(event) => setUp(height(event))}
        onPress={measure}
      >
        <Text>{label}</Text>
      </Pressable>
      <Text className="status">{`${label} heights ${down}/${up}`}</Text>
    </>
  );
}

// The full modal and content-sized sheet report their own border boxes.
export default function App() {
  const full = useRef<Box | null>(null);
  const sheet = useRef<Box | null>(null);
  const [pageTaps, setPageTaps] = useState(0);
  const [paintHit, setPaintHit] = useState('none');
  const [blockCancel, setBlockCancel] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalReturn, setModalReturn] = useState('none');
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState('');
  const [modalCancels, setModalCancels] = useState(0);
  const [fullFrame, setFullFrame] = useState('0x0@0,0');
  const [fullSafeTop, setFullSafeTop] = useState(0);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetCloses, setSheetCloses] = useState(0);
  const [sheetFrame, setSheetFrame] = useState('0x0@0,0');

  // React Native's Modal: Android's back reaches onRequestClose. The first request is kept open,
  // as an app asking to confirm would; the second hides it.
  const [rnOpen, setRnOpen] = useState(false);
  const [rnRequests, setRnRequests] = useState(0);
  const requestCloseRn = () => {
    const n = rnRequests + 1;
    setRnRequests(n);
    if (n % 2 === 0) setRnOpen(false);
  };

  const measureFull = () => {
    if (full.current) setFullFrame(frame(full.current));
  };
  const measureSheet = () => {
    if (sheet.current) setSheetFrame(frame(sheet.current));
  };
  const openFullModal = () => {
    setDraft(note);
    setModalOpen(true);
  };
  const requestCloseFull = () => {
    setModalCancels((n) => n + 1);
    if (blockCancel) return;
    setModalReturn('requested');
    setModalOpen(false);
  };
  const closeFull = () => {
    setNote(draft);
    setModalReturn('done');
    setModalOpen(false);
  };
  const closeSheet = () => {
    setSheetOpen(false);
    setSheetCloses((n) => n + 1);
  };

  const active = modalOpen ? 'full' : sheetOpen ? 'sheet' : rnOpen ? 'rn' : null;
  useEffect(() => {
    if (import.meta.env.BAKE_TARGET !== 'web' || !active) return;
    const trigger = document.getElementById('open-' + active);
    const panel = document.getElementById('panel-' + active);
    panel?.querySelector('button')?.focus();
    return () => trigger?.focus();
  }, [active]);
  return (
    <View className="page">
      <Text accessibilityRole="heading" aria-level={1} className="title">
        Modal dialog
      </Text>
      <Pressable className="action secondary" onPress={() => setPageTaps((n) => n + 1)} accessibilityLabel="Page tap">
        <Text>Page tap</Text>
      </Pressable>
      <Text className="status">{`page taps: ${pageTaps}`}</Text>
      <Pressable className="action secondary" aria-pressed={blockCancel} onPress={() => setBlockCancel((b) => !b)}>
        <Text>{blockCancel ? 'Block cancel: on' : 'Block cancel: off'}</Text>
      </Pressable>
      <Pressable className="action" nativeID="open-full" onPress={openFullModal} accessibilityLabel="Open full modal">
        <Text>Open full modal</Text>
      </Pressable>
      <Pressable
        className="action"
        nativeID="open-sheet"
        onPress={() => setSheetOpen(true)}
        accessibilityLabel="Open sheet"
      >
        <Text>Open sheet</Text>
      </Pressable>
      <Text className="status">{`modal status: ${modalOpen ? 'open' : 'closed'}`}</Text>
      <Text className="status">{`modal return: ${modalReturn}`}</Text>
      <Text className="status">{`Saved note: ${note || 'none'}`}</Text>
      <Text className="status">{`modal cancels: ${modalCancels}`}</Text>
      <Text className="status">{`sheet status: ${sheetOpen ? 'open' : 'closed'}`}</Text>
      <Text className="status">{`sheet closes: ${sheetCloses}`}</Text>
      <Text className="status">{`full frame: ${fullFrame}`}</Text>
      <Text className="status">{`sheet frame: ${sheetFrame}`}</Text>
      <Pressable
        className="action"
        nativeID="open-rn"
        onPress={() => setRnOpen(true)}
        accessibilityLabel="Open RN modal"
      >
        <Text>Open RN modal</Text>
      </Pressable>
      <Text className="status">{`rn modal requests: ${rnRequests}`}</Text>
      <View className="paint-stage" accessibilityLabel="Paint order stage">
        <Pressable className="paint-abs" onPress={() => setPaintHit('abs')} accessibilityLabel="Absolute layer" />
        <View className="paint-wrap">
          <Pressable className="paint-inner" onPress={() => setPaintHit('inner')} accessibilityLabel="Nested relative">
            <Text>Nested relative</Text>
          </Pressable>
        </View>
      </View>
      <Text className="status" role="status">{`Paint hit: ${paintHit}`}</Text>

      <Modal
        nativeID="panel-rn"
        visible={rnOpen}
        onKeyDown={(e) => {
          if (e.key === 'Escape') requestCloseRn();
        }}
        onRequestClose={requestCloseRn}
      >
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <Text>RN modal open</Text>
          <Pressable className="action secondary" onPress={requestCloseRn}>
            <Text>Request close</Text>
          </Pressable>
          <Text testID="rn-requests">{`rn modal requests: ${rnRequests}`}</Text>
        </View>
      </Modal>

      <Modal
        visible={modalOpen}
        onRequestClose={requestCloseFull}
        onKeyDown={(e) => {
          if (e.key === 'Escape') requestCloseFull();
        }}
      >
        <View
          nativeID="panel-full"
          role="dialog"
          aria-modal="true"
          accessibilityLabel="Full modal"
          className="full-modal"
          onLayout={({ nativeEvent }) => {
            full.current = nativeEvent.layout;
            console.log(`MODAL full ${frame(nativeEvent.layout)}`);
            measureFull();
          }}
        >
          <View className="full-inner">
            <View
              onLayout={({ nativeEvent }) => {
                console.log(`MODAL safe top ${Math.round(nativeEvent.layout.y)}`);
                setFullSafeTop(Math.round(nativeEvent.layout.y));
              }}
            >
              <Text className="modal-title">Full modal open</Text>
            </View>
            <Text className="modal-info" testID="full-rect">
              {`full frame: ${fullFrame}`}
            </Text>
            <Text className="modal-info" testID="full-safe-top">
              {`safe top: ${fullSafeTop}`}
            </Text>
            <Text className="modal-info" testID="modal-cancels">
              {`modal cancels: ${modalCancels}`}
            </Text>
            <MeasureButton label="Measure full" measure={measureFull} />
            <TextInput
              className="modal-note"
              accessibilityLabel="Modal note"
              placeholder="Modal note"
              value={draft}
              testID="modal-note"
              onChangeText={setDraft}
            />
            <Pressable className="action modal-close" onPress={closeFull} accessibilityLabel="Close full">
              <Text>Close full</Text>
            </Pressable>
            <Pressable
              className="action secondary"
              aria-pressed={blockCancel}
              onPress={() => setBlockCancel((b) => !b)}
            >
              <Text>{blockCancel ? 'Modal block cancel: on' : 'Modal block cancel: off'}</Text>
            </Pressable>
            <Pressable className="action secondary" onPress={requestCloseFull} accessibilityLabel="Request close">
              <Text>Request close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={sheetOpen}
        transparent
        onRequestClose={closeSheet}
        onKeyDown={(e) => {
          if (e.key === 'Escape') closeSheet();
        }}
      >
        <View className="sheet-stage">
          <View
            nativeID="panel-sheet"
            className="sheet-dialog"
            role="dialog"
            aria-modal="true"
            accessibilityLabel="Sheet"
            onLayout={({ nativeEvent }) => {
              sheet.current = nativeEvent.layout;
              measureSheet();
            }}
          >
            <View className="sheet-inner">
              <Text className="sheet-title">Sheet dialog open</Text>
              <Text className="status" testID="sheet-rect">
                {`sheet frame: ${sheetFrame}`}
              </Text>
              <MeasureButton label="Measure sheet" measure={measureSheet} />
              <TextInput className="modal-note" accessibilityLabel="Sheet note" placeholder="Sheet note" />
              <Pressable className="action" onPress={closeSheet} accessibilityLabel="Close sheet">
                <Text>Close sheet</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
