import { useState } from 'react';
import { Modal, Overlay, Pressable, Text, View } from '@bake-native/react';
import { BottomSheet } from '@bake-native/react/ui';
import './styles.css';

// Every layer a card can open (tests/e2e/platform/catalog/embedded-overlays.e2e.ts). The native host
// gives this root 280x360 at an offset: the fixed layer and the docked Overlay stay in the card, the
// others cover the window. Keep in step with the Octane version (../../src/App.tsrx).
type Layer = 'fixed' | 'dock' | 'modal' | 'sheet' | 'above' | 'blur';

const button = {
  height: 32,
  paddingHorizontal: 10,
  justifyContent: 'center',
  backgroundColor: '#e2e8f0',
  borderRadius: 6,
} as const;
const fill = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
const panel = {
  position: 'absolute',
  top: 120,
  left: 24,
  width: 220,
  padding: 12,
  gap: 8,
  backgroundColor: '#ffffff',
  borderRadius: 8,
} as const;

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityLabel={label} style={button} onPress={onPress}>
      <Text>{label}</Text>
    </Pressable>
  );
}

export default function App() {
  const [layer, setLayer] = useState<Layer | null>(null);
  const [nested, setNested] = useState(false);
  const [warm, setWarm] = useState(false);
  const close = () => setLayer(null);
  const closeModal = () => (nested ? setNested(false) : close());

  return (
    <View testID="card" className="card" style={{ padding: 12, gap: 8, backgroundColor: warm ? '#f59e0b' : '#ffffff' }}>
      <Button label="Fixed layer" onPress={() => setLayer('fixed')} />
      <Button label="Docked overlay" onPress={() => setLayer('dock')} />
      <Button label="Modal" onPress={() => setLayer('modal')} />
      <Button label="Sheet" onPress={() => setLayer('sheet')} />
      <Button label="Overlay above Modal" onPress={() => setLayer('above')} />
      <Button label="Blurred Modal" onPress={() => setLayer('blur')} />
      {layer === 'fixed' ? (
        <View testID="fixed-layer" className="fixed-layer">
          <Button label="Close fixed layer" onPress={close} />
        </View>
      ) : null}
      <Overlay visible={layer === 'dock'} onRequestClose={close}>
        <View
          testID="docked-overlay"
          style={{ position: 'absolute', right: 0, bottom: 0, left: 0, padding: 12, backgroundColor: '#fde68a' }}
        >
          <Button label="Close docked overlay" onPress={close} />
        </View>
      </Overlay>
      <BottomSheet
        isPresented={layer === 'sheet'}
        onIsPresentedChange={(shown) => (shown ? undefined : close())}
        accessibilityLabel="Sheet"
      >
        <View testID="sheet-row" style={{ height: 48, marginBottom: 8, backgroundColor: '#fca5a5' }} />
        <Button label="Open Modal from sheet" onPress={() => setNested(true)} />
      </BottomSheet>
      <Modal visible={layer === 'modal' || layer === 'above' || nested} transparent onRequestClose={closeModal}>
        <View testID="window-modal" style={{ ...fill, backgroundColor: 'rgba(30, 64, 175, 0.55)' }}>
          <View testID="modal-panel" style={panel}>
            <Button label="Close Modal" onPress={closeModal} />
          </View>
        </View>
      </Modal>
      <Overlay visible={layer === 'above'} level={2}>
        <View
          testID="overlay-aligned"
          style={{ position: 'absolute', top: 120, left: 252, width: 40, height: 40, backgroundColor: '#16a34a' }}
        />
        <View
          testID="overlay-bottom"
          style={{ position: 'absolute', right: 0, bottom: 0, left: 0, height: 96, padding: 12, backgroundColor: '#86efac' }}
        >
          <Text>Overlay above the Modal</Text>
        </View>
      </Overlay>
      <Modal visible={layer === 'blur'} transparent onRequestClose={close}>
        <View testID="blur-layer" className="blurred" style={fill}>
          <View style={panel}>
            <Button label="Recolor card" onPress={() => setWarm(!warm)} />
            <Button label="Close blurred Modal" onPress={close} />
          </View>
        </View>
      </Modal>
    </View>
  );
}
