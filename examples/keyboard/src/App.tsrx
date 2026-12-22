import { Pressable, Text, View } from '@bake-native/octane';
import { useRef, useState } from 'octane';
import {
  ScrollView,
  KeyboardController,
  useFocusedInput,
  useFocusedInputHandler,
  useKeyboardHandler,
  TextInput,
  useKeyboardState,
} from '@bake-native/octane';

// A profile form in a KeyboardAwareScrollView that keeps the focused field above the keyboard, a
// KeyboardToolbar with previous / next / Done on top of the keyboard, and readouts of the
// keyboard's phases, the focused field and what is typed in it. react/ is the React version, on
// the same stylesheet; tests/e2e/keyboard drives both on each host.
const FIELDS = [
  { id: 'name', label: 'Name' },
  { id: 'email', label: 'Email', keyboardType: 'email-address' },
  { id: 'phone', label: 'Phone', keyboardType: 'phone-pad' },
  { id: 'company', label: 'Company' },
  { id: 'street', label: 'Street' },
  { id: 'city', label: 'City' },
  { id: 'zip', label: 'Postal code', keyboardType: 'numeric' },
];

/** One labelled field; its focused id goes to `register` so the App can tell which one has focus. */
function Field(props) @{
  const f = props.f;
  <View class="field">
    <Text class="label">{f.label}</Text>
    <TextInput
      class="input"
      onFocus={() => props.register(f.id)}
      testID={'field-' + f.id}
      accessibilityLabel={f.label}
      keyboardType={f.keyboardType}
      returnKeyType="next"
      placeholder={f.label}
    />
  </View>
}

export function App() @{
  const kb = useKeyboardState();
  const { target } = useFocusedInput();
  const [phases, setPhases] = useState({ starts: 0, animated: false, ends: 0, hides: 0 });
  const [typed, setTyped] = useState('');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState('');
  const end = useRef(null);
  useKeyboardHandler({
    onStart: () => {
      const hiding = KeyboardController.state().state === 'willHide';
      setPhases((p) => ({ ...p, starts: p.starts + 1, hides: p.hides + (hiding ? 1 : 0) }));
    },
    onMove: () => {
      if (!phases.animated) setPhases((p) => ({ ...p, animated: true }));
    },
    onEnd: () => setPhases((p) => ({ ...p, ends: p.ends + 1 })),
  });
  useFocusedInputHandler({ onChangeText: ({ text }) => setTyped(text) });
  const [fieldId, register] = useState('other');
  const focused = target ? fieldId : 'none';
  const status = kb.visible ? 'Keyboard: shown ' + Math.round(kb.height) + ' · hides ' + phases.hides : 'Keyboard: hidden';
  const phaseText =
    'Phases: ' + phases.starts + ' start, ' + phases.ends + ' end, ' + (phases.animated ? 'animated' : 'no frames');

  <View class="screen">
    <View class="top" testID="keyboard-header">
      <Text accessibilityRole="heading" class="title">{'Keyboard'}</Text>
      <Text class="readout" testID="kb-status">{status}</Text>
      <Text class="readout" testID="kb-phases">{phaseText}</Text>
      <Text class="readout" testID="kb-focused">{'Focused: ' + focused}</Text>
      <Text class="readout" testID="kb-typed">{'Typed: ' + typed}</Text>
      <View class="controls">
        <Pressable class="control" testID="focus-prev" onPressIn={(e) => (e as Event).preventDefault()} onPress={() => KeyboardController.setFocusTo('prev')}><Text>{'Prev'}</Text></Pressable>
        <Pressable class="control" testID="focus-next" onPressIn={(e) => (e as Event).preventDefault()} onPress={() => KeyboardController.setFocusTo('next')}><Text>{'Next'}</Text></Pressable>
        <Pressable class="control" testID="dismiss" onPress={() => KeyboardController.dismiss()}><Text>{'Dismiss'}</Text></Pressable>
        {/* Test branch only, for tools/android-ime-probe/typing.sh: a drag closes the keyboard, a scroll from code does not. */}
        <Pressable class="control" testID="scroll-end" onPressIn={(e) => (e as Event).preventDefault()} onPress={() => end.current?.scrollIntoView({ block: 'end' })}><Text>{'End'}</Text></Pressable>
      </View>
      {/* The renderer TextInput: its send key runs onSubmitEditing and ends editing (blur). */}
      <TextInput
        class="input"
        testID="field-message" accessibilityLabel="Message"
        placeholder="Message"
        returnKeyType="send"
        value={message} onFocus={() => register('other')}
        onChangeText={setMessage}
        onSubmitEditing={() => setSent(message)}
      />
      <Text class="readout" testID="kb-sent">{'Sent: ' + sent}</Text>
    </View>
    <ScrollView testID="form-scroll" contentContainerClass="form">
      @for (const f of FIELDS; key f.id) {
        <Field f={f} register={register} />
      }
      <View class="field">
        <Text class="label">{'Notes'}</Text>
        <TextInput multiline={true} class="input notes" onFocus={() => register('notes')} testID="field-notes" accessibilityLabel="Notes" placeholder="Notes" />
      </View>
      <View ref={end}><Text class="hint">{'The focused field stays above the keyboard and its toolbar.'}</Text></View>
    </ScrollView>
  </View>
}
