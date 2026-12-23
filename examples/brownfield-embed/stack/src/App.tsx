// Test only (#785): not for merging. Compose views in a page, a list, a modal and sheets,
// see probes/785/device.ts.
import { defineCustomView, List, Modal, Pressable, Text, View, type ViewProps } from '@bake-native/react';
import { BottomSheet, Host } from '@bake-native/react/ui';
import { createElement, useState } from 'react';

const ComposeCard = defineCustomView<ViewProps & { label: string }>({ name: 'Compose785', props: ['label'] });
const ROWS = Array.from({ length: 60 }, (_, i) => i);
// The element of a sheet that has a window of its own. No public component makes it.
const WINDOW_SHEET = ['bake', 'modal'].join('-');

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ height: 44, justifyContent: 'center', backgroundColor: '#bfdbfe' }}>
      <Text>{label}</Text>
    </Pressable>
  );
}

function Content({ name, close }: { name: string; close: () => void }) {
  return (
    <View style={{ padding: 16, gap: 8, backgroundColor: '#ffffff' }}>
      <ComposeCard label={name} style={{ height: 80 }} />
      <Button label={`Hide ${name}`} onPress={close} />
    </View>
  );
}

export default function App() {
  const [open, setOpen] = useState('');
  const close = () => setOpen('');
  return (
    <View style={{ padding: 16, gap: 8, backgroundColor: '#ffffff' }}>
      <ComposeCard label="page" style={{ height: 48 }} />
      <Button label="Show modal" onPress={() => setOpen('modal')} />
      <Button label="Show sheet" onPress={() => setOpen('sheet')} />
      <Button label="Show window" onPress={() => setOpen('window')} />
      <List
        data={ROWS}
        itemHeight={48}
        renderItem={({ item }) => <ComposeCard label={`row ${item}`} style={{ height: 48 }} />}
        style={{ height: 192 }}
      />
      <Modal visible={open === 'modal'} onRequestClose={close}>
        <Content name="modal" close={close} />
      </Modal>
      <Host>
        <BottomSheet isPresented={open === 'sheet'} onIsPresentedChange={close}>
          <Content name="sheet" close={close} />
        </BottomSheet>
      </Host>
      {open === 'window'
        ? createElement(
            WINDOW_SHEET,
            { role: 'dialog', open: true, style: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 180 } },
            <Content name="window" close={close} />,
          )
        : null}
    </View>
  );
}
