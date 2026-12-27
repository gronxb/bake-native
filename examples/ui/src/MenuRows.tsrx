import { List, Pressable, Text, View } from '@bake-native/octane';
import { useCallback, useRef, useState } from 'octane';
import { BakeView, Button, ContextMenu, Host } from '@bake-native/octane/ui/swift-ui';

// Chat rows in a recycled List (iOS): a tap opens the chat, a sideways swipe marks it, and a long press
// opens the SwiftUI menu. The line above the list counts what happened and names the row.
const CHATS = Array.from({ length: 60 }, (_, i) => 'Chat ' + (i + 1));
const ROW = 64;
const SWIPE = 40;

function MenuRow({ chat, say }) @{
  const start = useRef(null);
  const move = (e) => {
    if (start.current === null || Math.abs(e.clientX - start.current) < SWIPE) return;
    start.current = null;
    say('swiped ' + chat);
  };
  const end = () => {
    start.current = null;
  };
  @if (import.meta.env.BAKE_TARGET === 'ios') {
    <Host style={{ height: '64px' }}>
      <ContextMenu>
        <ContextMenu.Trigger>
          <BakeView style={{ height: '64px', display: 'flex', flexDirection: 'column' }}>
            <Pressable
              accessibilityLabel={chat}
              style={{ height: '64px', padding: '0 16px', justifyContent: 'center', touchAction: 'pan-y' }}
              onPress={() => say('opened ' + chat)}
              onPointerDown={(e) => { start.current = e.clientX; }}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
            >
              <Text style={{ fontSize: '16px', color: '#111827' }}>{chat}</Text>
            </Pressable>
          </BakeView>
        </ContextMenu.Trigger>
        <ContextMenu.Items>
          <Button label={'Mute ' + chat} systemImage="speaker.slash" onPress={() => say('muted ' + chat)} />
        </ContextMenu.Items>
      </ContextMenu>
    </Host>
  }
}

export function MenuRows() @{
  const [log, setLog] = useState({ count: 0, last: 'nothing' });
  const say = useCallback((last) => setLog(({ count }) => ({ count: count + 1, last })), []);
  <View style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
    <Text style={{ padding: '0 16px' }}>{log.count + ': ' + log.last}</Text>
    <View testID="menu-rows" style={{ height: '384px' }}>
      <List data={CHATS} itemHeight={ROW} renderItem={({ item }) => <MenuRow chat={item} say={say} />} />
    </View>
  </View>
}
