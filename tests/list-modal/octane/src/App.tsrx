import { List, Modal, Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

const rows = ['A', 'B', 'C'];

function Menu({ from, onClose }) @{
  <Modal transparent={true} visible={true} onRequestClose={() => onClose('request')}>
    <Pressable class="back" accessibilityLabel="Close menu" onPress={() => onClose('back')} />
    <View class="menu" testID="menu"><Text testID="from">{'Menu of ' + from}</Text></View>
    <Pressable class="dock" testID="dock" accessibilityLabel="Done" onPress={() => onClose('done')}><Text>Done</Text></Pressable>
  </Modal>
}

function Row({ row, open, onOpen, onClose }) @{
  <View class="row">
    <Text>{'Row ' + row}</Text>
    <Pressable class="btn" accessibilityLabel={'Menu ' + row} onPress={() => onOpen(row)}><Text>Menu</Text></Pressable>
    @if (open === row) { <Menu from={row} onClose={onClose} /> }
  </View>
}

// The Octane version of ../../react/src/App.tsx.
export function App() @{
  const [open, setOpen] = useState('');
  const [closed, setClosed] = useState('none');
  const close = (how) => {
    setClosed(open + ' ' + how);
    setOpen('');
  };

  <View class="page">
    <Pressable class="btn" accessibilityLabel="Menu page" onPress={() => setOpen('page')}><Text>Menu of the page</Text></Pressable>
    <Text testID="closed">{'Closed: ' + closed}</Text>
    @if (open === 'page') { <Menu from="page" onClose={close} /> }
    <List class="list" data={rows} extraData={open} keyExtractor={(row) => row} itemHeight={56}
      renderItem={({ item }) => <Row row={item} open={open} onOpen={setOpen} onClose={close} />} />
  </View>
}
