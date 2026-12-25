import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { ScreenStack } from '@bake-native/react/screens';
import { Header } from '@bake-native/react/ui';
import type { ScreenEntry } from '@bake-native/screens';
import { useState } from 'react';

// The app owns this list of screens itself, without a router. The note owns its text, so the text is gone when the
// screen is. With text in it `preventDismiss` keeps the screen, and each try to leave opens the question.
const list = { key: 'notes' };
const closed: ScreenEntry[] = [list];
// On iOS 18 and later a zoomed screen can also be dragged down or pinched away.
const zoom = { template: 'zoom', context: { sourceId: 'zoomed-note' } } as const;

const withNote = (zoomed: boolean, preventDismiss: boolean): ScreenEntry[] => [
  list,
  { key: 'note', preventDismiss, ...(zoomed && zoom) },
];

interface NoteProps {
  asking: boolean;
  tries: number;
  onText: (text: string) => void;
  onAsk: (asking: boolean) => void;
  onLeave: () => void;
}

function Note({ asking, tries, onText, onAsk, onLeave }: NoteProps) {
  const [text, setText] = useState('');
  return (
    <View className="page">
      <Header title="Note" />
      <TextInput
        className="field"
        accessibilityLabel="Note text"
        value={text}
        onChangeText={(next) => {
          setText(next);
          onText(next);
        }}
      />
      <Text className="small">{`Tried to leave ${tries} times`}</Text>
      <Pressable className="action" onPress={() => (text ? onAsk(true) : onLeave())}>
        Close note
      </Pressable>
      {asking && (
        <View className="question">
          <Text className="small">Discard the text?</Text>
          <Pressable className="action" onPress={() => onAsk(false)}>
            Keep
          </Pressable>
          <Pressable className="action" onPress={onLeave}>
            Discard
          </Pressable>
        </View>
      )}
    </View>
  );
}

export default function Notes({ onBack }: { onBack: () => void }) {
  const [screens, setScreens] = useState(closed);
  const [zoomed, setZoomed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [tries, setTries] = useState(0);
  const [left, setLeft] = useState(0);
  const write = (zoom: boolean) => {
    setZoomed(zoom);
    setScreens(withNote(zoom, false));
  };
  const leave = () => {
    setScreens(closed);
    setAsking(false);
    setLeft((n) => n + 1);
  };
  return (
    <ScreenStack
      screens={screens}
      onDismiss={leave}
      onDismissPrevented={() => {
        setAsking(true);
        setTries((n) => n + 1);
      }}
      renderScreen={({ key }) =>
        key === 'note' ? (
          <Note
            asking={asking}
            tries={tries}
            onText={(text) => setScreens(withNote(zoomed, text !== ''))}
            onAsk={setAsking}
            onLeave={leave}
          />
        ) : (
          <View accessibilityRole="main" className="page">
            <Text className="small">{`Notes closed ${left}`}</Text>
            <Pressable className="action" onPress={() => write(false)}>
              Write a note
            </Pressable>
            <Pressable nativeID="zoomed-note" className="action" onPress={() => write(true)}>
              Write a note that zooms
            </Pressable>
            <Pressable className="action" onPress={onBack}>
              Back to photos
            </Pressable>
          </View>
        )
      }
    />
  );
}
