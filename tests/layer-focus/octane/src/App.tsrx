import { KeyboardAvoidingView, Modal, Overlay, Pressable, Text, TextInput, View } from '@bake-native/octane';
import { BottomSheet } from '@bake-native/octane/ui';
import { useState } from 'octane';

// The Octane version of ../react: layers above each other, and who has the focus when one of them
// closes (#726). A word that ends in "z" closes the first modal, so it closes while the user types in
// a field above it. The page is not in the accessibility tree while a modal is open, so each layer
// shows the state that a test reads. The plain modal and the sheet open with a field as their first
// control, without `autoFocus`. The memo opens with `autoFocus` on its first control, and counts how
// often that field loses the focus.
function Button({ name, onFocus, onBlur, onPress }) @{
  <Pressable class="btn" accessibilityLabel={name} onFocus={() => onFocus(name)} onBlur={() => onBlur(name)} onPress={onPress}><Text>{name}</Text></Pressable>
}

function Field({ name, onFocus, onBlur, onClose }) @{
  <TextInput class="field" accessibilityLabel={name} onFocus={() => onFocus(name)} onBlur={() => onBlur(name)}
    onChangeText={(text) => { if (text.endsWith('z')) onClose(); }} />
}

export function App() @{
  const [first, setFirst] = useState(false);
  const [second, setSecond] = useState(false);
  const [inner, setInner] = useState(false);
  const [focus, setFocus] = useState('nothing');
  const [blur, setBlur] = useState(0);
  const [plain, setPlain] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [memo, setMemo] = useState(false);
  const [memoBlur, setMemoBlur] = useState(0);
  const blurred = (name) => {
    setFocus((now) => (now === name ? 'nothing' : now));
    setBlur((n) => n + 1);
  };
  const close = () => setFirst(false);

  <View class="page">
    <Text testID="page-state">{'focus ' + focus}</Text>
    <Button name="Behind" onFocus={setFocus} onBlur={blurred} onPress={() => {}} />
    <Button name="Open first" onFocus={setFocus} onBlur={blurred} onPress={() => { setInner(false); setFirst(true); }} />
    <Button name="Open plain" onFocus={setFocus} onBlur={blurred} onPress={() => setPlain(true)} />
    <Button name="Open sheet" onFocus={setFocus} onBlur={blurred} onPress={() => setSheet(true)} />
    <Button name="Open memo" onFocus={setFocus} onBlur={blurred} onPress={() => { setMemoBlur(0); setMemo(true); }} />
    <Modal visible={first} level={1} onRequestClose={close}>
      <View class="card">
        <Text testID="first-state">{'focus ' + focus}</Text>
        <Button name="Open second" onFocus={setFocus} onBlur={blurred} onPress={() => { setBlur(0); setSecond(true); }} />
        <Button name="Open inner" onFocus={setFocus} onBlur={blurred} onPress={() => setInner(true)} />
      </View>
      <Overlay visible={inner} level={2}>
        <View class="inner">
          <Text testID="inner-state">{'focus ' + focus}</Text>
          <Field name="Inner note" onFocus={setFocus} onBlur={blurred} onClose={close} />
        </View>
      </Overlay>
    </Modal>
    <Modal visible={second} level={3} onRequestClose={() => setSecond(false)}>
      <View class="card">
        <Text testID="second-state">{'first ' + (first ? 'open' : 'closed') + ' focus ' + focus + ' blur ' + blur}</Text>
        <Field name="Second note" onFocus={setFocus} onBlur={blurred} onClose={close} />
        <Button name="Close second" onFocus={setFocus} onBlur={blurred} onPress={() => setSecond(false)} />
      </View>
    </Modal>
    <Modal visible={plain} level={1} onRequestClose={() => setPlain(false)}>
      <View class="card">
        <Text testID="plain-state">{'focus ' + focus}</Text>
        <Field name="Plain note" onFocus={setFocus} onBlur={blurred} onClose={close} />
        <Button name="Close plain" onFocus={setFocus} onBlur={blurred} onPress={() => setPlain(false)} />
      </View>
    </Modal>
    <BottomSheet isPresented={sheet} onIsPresentedChange={setSheet} accessibilityLabel="Sheet">
      <KeyboardAvoidingView>
        <Text testID="sheet-state">{'focus ' + focus}</Text>
        <Field name="Sheet note" onFocus={setFocus} onBlur={blurred} onClose={close} />
        <Button name="Close sheet" onFocus={setFocus} onBlur={blurred} onPress={() => setSheet(false)} />
      </KeyboardAvoidingView>
    </BottomSheet>
    <Modal visible={memo} level={1} onRequestClose={() => setMemo(false)}>
      <View class="card">
        <Text testID="memo-state">{'focus ' + focus + ' blur ' + memoBlur}</Text>
        <TextInput class="field" accessibilityLabel="Memo" autoFocus={true} onFocus={() => setFocus('Memo')}
          onBlur={() => { setFocus('nothing'); setMemoBlur((n) => n + 1); }} />
        <Button name="Close memo" onFocus={setFocus} onBlur={blurred} onPress={() => setMemo(false)} />
      </View>
    </Modal>
  </View>
}
