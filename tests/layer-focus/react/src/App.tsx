/** @jsxImportSource @bake-native/react */
import { KeyboardAvoidingView, Modal, Overlay, Pressable, Text, TextInput, View } from '@bake-native/react';
import { BottomSheet } from '@bake-native/react/ui';
import { useState } from 'react';

// Layers above each other, and who has the focus when one of them closes (#726). A word that ends in
// "z" closes the first modal, so it closes while the user types in a field above it. The page is not
// in the accessibility tree while a modal is open, so each layer shows the state that a test reads.
// The plain modal and the sheet open with a field as their first control, without `autoFocus`.
// The memo opens with `autoFocus` on its first control, and counts how often that field loses the focus.
export default function App() {
  const [first, setFirst] = useState(false);
  const [second, setSecond] = useState(false);
  const [inner, setInner] = useState(false);
  const [focus, setFocus] = useState('nothing');
  const [blur, setBlur] = useState(0);
  const [plain, setPlain] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [memo, setMemo] = useState(false);
  const [memoBlur, setMemoBlur] = useState(0);
  const watch = (name: string) => ({
    accessibilityLabel: name,
    onFocus: () => setFocus(name),
    onBlur: () => {
      setFocus((now) => (now === name ? 'nothing' : now));
      setBlur((n) => n + 1);
    },
  });
  const button = (name: string, onPress: () => void) => (
    <Pressable className="btn" {...watch(name)} onPress={onPress}>
      <Text>{name}</Text>
    </Pressable>
  );
  const field = (name: string) => (
    <TextInput
      className="field"
      {...watch(name)}
      onChangeText={(text) => {
        if (text.endsWith('z')) setFirst(false);
      }}
    />
  );
  return (
    <View className="page">
      <Text testID="page-state">{`focus ${focus}`}</Text>
      {button('Behind', () => {})}
      {button('Open first', () => {
        setInner(false);
        setFirst(true);
      })}
      {button('Open plain', () => setPlain(true))}
      {button('Open sheet', () => setSheet(true))}
      {button('Open memo', () => {
        setMemoBlur(0);
        setMemo(true);
      })}
      <Modal visible={first} level={1} onRequestClose={() => setFirst(false)}>
        <View className="card">
          <Text testID="first-state">{`focus ${focus}`}</Text>
          {button('Open second', () => {
            setBlur(0);
            setSecond(true);
          })}
          {button('Open inner', () => setInner(true))}
        </View>
        <Overlay visible={inner} level={2}>
          <View className="inner">
            <Text testID="inner-state">{`focus ${focus}`}</Text>
            {field('Inner note')}
          </View>
        </Overlay>
      </Modal>
      <Modal visible={second} level={3} onRequestClose={() => setSecond(false)}>
        <View className="card">
          <Text testID="second-state">{`first ${first ? 'open' : 'closed'} focus ${focus} blur ${blur}`}</Text>
          {field('Second note')}
          {button('Close second', () => setSecond(false))}
        </View>
      </Modal>
      <Modal visible={plain} level={1} onRequestClose={() => setPlain(false)}>
        <View className="card">
          <Text testID="plain-state">{`focus ${focus}`}</Text>
          {field('Plain note')}
          {button('Close plain', () => setPlain(false))}
        </View>
      </Modal>
      <BottomSheet isPresented={sheet} onIsPresentedChange={setSheet} accessibilityLabel="Sheet">
        <KeyboardAvoidingView>
          <Text testID="sheet-state">{`focus ${focus}`}</Text>
          {field('Sheet note')}
          {button('Close sheet', () => setSheet(false))}
        </KeyboardAvoidingView>
      </BottomSheet>
      <Modal visible={memo} level={1} onRequestClose={() => setMemo(false)}>
        <View className="card">
          <Text testID="memo-state">{`focus ${focus} blur ${memoBlur}`}</Text>
          <TextInput
            className="field"
            autoFocus
            {...watch('Memo')}
            onBlur={() => {
              setFocus('nothing');
              setMemoBlur((n) => n + 1);
            }}
          />
          {button('Close memo', () => setMemo(false))}
        </View>
      </Modal>
    </View>
  );
}
