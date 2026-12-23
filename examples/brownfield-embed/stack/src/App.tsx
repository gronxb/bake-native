// Test only (#785): not for merging. Compose views in a page, a list, a modal and sheets,
// see probes/785/device.ts.
import { defineCustomView, List, Modal, Pressable, Text, View, type ViewProps } from '@bake-native/react';
import { BottomSheet, Host } from '@bake-native/react/ui';
import { createElement, useEffect, useState } from 'react';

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

export default function App({ late = false }: { late?: boolean }) {
  // The first render is the baked one. Then the late card is there without a box, and gets one.
  const [lateCard, setLateCard] = useState<'none' | 'flex' | undefined>();
  useEffect(() => {
    if (!late) return;
    setLateCard('none');
    const timer = setTimeout(() => setLateCard('flex'), 6000);
    return () => clearTimeout(timer);
  }, [late]);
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
      {lateCard ? (
        <ComposeCard
          label="late"
          style={{ display: lateCard, position: 'absolute', top: 72, left: 16, right: 16, height: 44 }}
        />
      ) : null}
    </View>
  );
}
