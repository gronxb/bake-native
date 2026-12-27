import { List, Pressable, Text, View } from '@bake-native/react';
import { type PointerEvent, useCallback, useRef, useState } from 'react';
import { BakeView, Button, ContextMenu, Host } from '@bake-native/react/ui/swift-ui';

// Chat rows in a recycled List (iOS): a tap opens the chat, a sideways swipe marks it, and a long press
// opens the SwiftUI menu. The line above the list counts what happened and names the row.
const CHATS = Array.from({ length: 60 }, (_, i) => 'Chat ' + (i + 1));
const ROW = 64;
const SWIPE = 40;

type Say = (what: string) => void;

function MenuRow({ chat, say }: { chat: string; say: Say }) {
  const start = useRef<number | null>(null);
  const move = (e: PointerEvent<Element>) => {
    if (start.current === null || Math.abs(e.clientX - start.current) < SWIPE) return;
    start.current = null;
    say('swiped ' + chat);
  };
  const end = () => {
    start.current = null;
  };
  return import.meta.env.BAKE_TARGET === 'ios' ? (
    <Host style={{ height: ROW }}>
      <ContextMenu>
        <ContextMenu.Trigger>
          <BakeView style={{ height: ROW, display: 'flex', flexDirection: 'column' }}>
            <Pressable
              accessibilityLabel={chat}
              style={{ height: ROW, paddingHorizontal: 16, justifyContent: 'center', touchAction: 'pan-y' }}
              onPress={() => say('opened ' + chat)}
              onPointerDown={(e) => {
                start.current = e.clientX;
              }}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
            >
              <Text style={{ fontSize: 16, color: '#111827' }}>{chat}</Text>
            </Pressable>
          </BakeView>
        </ContextMenu.Trigger>
        <ContextMenu.Items>
          <Button label={'Mute ' + chat} systemImage="speaker.slash" onPress={() => say('muted ' + chat)} />
        </ContextMenu.Items>
      </ContextMenu>
    </Host>
  ) : null;
}

export function MenuRows() {
  const [log, setLog] = useState({ count: 0, last: 'nothing' });
  const say = useCallback<Say>((last) => setLog(({ count }) => ({ count: count + 1, last })), []);
  return (
    <View style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Text style={{ paddingHorizontal: 16 }}>{log.count + ': ' + log.last}</Text>
      <View testID="menu-rows" style={{ height: ROW * 6 }}>
        <List
          data={CHATS}
          recycleItems
          itemHeight={ROW}
          initialCount={10}
          keyExtractor={(chat) => chat}
          renderItem={({ item }) => <MenuRow chat={item} say={say} />}
        />
      </View>
    </View>
  );
}
