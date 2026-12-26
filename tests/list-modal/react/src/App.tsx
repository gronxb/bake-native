/** @jsxImportSource @bake-native/react */
import { List, Modal, Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';

// The same menu, once in the page and once in each row of a List that is not at the corner of the page. A Modal
// covers the window, so the menu and the button at the bottom are at the same place each time.
const rows = ['A', 'B', 'C'];

function Menu({ from, onClose }: { from: string; onClose: (how: string) => void }) {
  return (
    <Modal transparent visible onRequestClose={() => onClose('request')}>
      <Pressable className="back" accessibilityLabel="Close menu" onPress={() => onClose('back')} />
      <View className="menu" testID="menu">
        <Text testID="from">{`Menu of ${from}`}</Text>
      </View>
      <Pressable className="dock" testID="dock" accessibilityLabel="Done" onPress={() => onClose('done')}>
        <Text>Done</Text>
      </Pressable>
    </Modal>
  );
}

export default function App() {
  const [open, setOpen] = useState('');
  const [closed, setClosed] = useState('none');
  const close = (how: string) => {
    setClosed(`${open} ${how}`);
    setOpen('');
  };
  return (
    <View className="page">
      <Pressable className="btn" accessibilityLabel="Menu page" onPress={() => setOpen('page')}>
        <Text>Menu of the page</Text>
      </Pressable>
      <Text testID="closed">{`Closed: ${closed}`}</Text>
      {open === 'page' ? <Menu from="page" onClose={close} /> : null}
      <List
        className="list"
        data={rows}
        extraData={open}
        keyExtractor={(row) => row}
        itemHeight={56}
        renderItem={({ item }) => (
          <View className="row">
            <Text>{`Row ${item}`}</Text>
            <Pressable className="btn" accessibilityLabel={`Menu ${item}`} onPress={() => setOpen(item)}>
              <Text>Menu</Text>
            </Pressable>
            {open === item ? <Menu from={item} onClose={close} /> : null}
          </View>
        )}
      />
    </View>
  );
}
