// Test only (#811): not for merging. A page that opens a modal or a sheet by itself, see
// probes/811/pictures.ts.
import { Modal, Text, View } from '@bake-native/react';
import { BottomSheet, Host } from '@bake-native/react/ui';
import { createElement, useEffect, useState } from 'react';

// The element of a sheet that has a window of its own. No public component makes it.
const WINDOW_SHEET = ['bake', 'modal'].join('-');

export default function App({ show = '', black = false }: { show?: string; black?: boolean }) {
  const [open, setOpen] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setOpen(show), 1000);
    return () => clearTimeout(timer);
  }, [show]);
  const close = () => setOpen('');
  const background = black ? '#000000' : '#ffffff';
  // The script looks for the pink of what is open.
  const content = (name: string, top: number, color: string) => (
    <View style={{ flexGrow: 1, padding: 24, paddingTop: top, backgroundColor: background }}>
      <View style={{ height: 80, backgroundColor: color }}>
        <Text style={{ color: '#ffffff' }}>{name}</Text>
      </View>
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: background }}>
      {content('page', 24, '#2563eb')}
      <Modal visible={open === 'modal'} onRequestClose={close}>
        <View style={{ flex: 1, backgroundColor: background }}>{content('modal', 240, '#e11d8f')}</View>
      </Modal>
      <Host>
        <BottomSheet isPresented={open === 'sheet'} onIsPresentedChange={close}>
          {content('sheet', 24, '#e11d8f')}
        </BottomSheet>
      </Host>
      {open === 'window' || open === 'tall'
        ? createElement(
            WINDOW_SHEET,
            { role: 'dialog', open: true, style: { position: 'absolute', left: 0, right: 0, bottom: 0, height: open === 'tall' ? '105%' : 180 } },
            content('window', 24, '#e11d8f'),
          )
        : null}
    </View>
  );
}
