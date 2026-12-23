import { Pressable, ScrollView, Text, View, type ScrollViewHandle } from '@bake-native/react';
import { useRef, useState } from 'react';
import {
  KeyboardAwareScrollView,
  KeyboardController,
  KeyboardToolbar,
  useFocusedInput,
  useFocusedInputHandler,
  useKeyboardHandler,
  TextInput,
  useKeyboardState,
} from '@bake-native/react';
import '../../src/styles.css';

// The React version of examples/keyboard (src/App.tsrx), on the same stylesheet: a profile form in
// a KeyboardAwareScrollView that keeps the focused field above the keyboard, a KeyboardToolbar
// with previous / next / Done on top of the keyboard, and readouts of the keyboard's phases, the
// focused field and what is typed in it (tests/e2e/keyboard drives it on each host).
const FIELDS = [
  { id: 'name', label: 'Name', hint: 'next' },
  { id: 'email', label: 'Email', keyboardType: 'email-address', hint: 'next' },
  { id: 'phone', label: 'Phone', keyboardType: 'phone-pad', hint: 'next' },
  { id: 'company', label: 'Company', hint: 'next' },
  { id: 'street', label: 'Street', hint: 'next' },
  { id: 'city', label: 'City', hint: 'next' },
  { id: 'zip', label: 'Postal code', keyboardType: 'numeric', hint: 'next' },
] as const;

/** px kept between the focused field and the keyboard: the toolbar (44) and a margin. */
const BOTTOM_OFFSET = 64;

/** What the page is told, for tools/android-ime-probe/host-dialog.sh. */
function log(event: string) {
  const { state, height, visible } = KeyboardController.state();
  console.log(`KB ${event} ${state} height=${Math.round(height)} visible=${visible}`);
}

/** `plain` is for tools/android-ime-probe/typing.sh: a ScrollView that does not follow the keyboard, and a button that scrolls it to its end. */
export default function App({ plain = false }: { plain?: boolean }) {
  const form = useRef<ScrollViewHandle>(null);
  const kb = useKeyboardState();
  const { target } = useFocusedInput();
  const [phases, setPhases] = useState({ starts: 0, animated: false, ends: 0, hides: 0 });
  const [typed, setTyped] = useState('');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState('');
  useKeyboardHandler({
    onStart: () => {
      log('start');
      const hiding = KeyboardController.state().state === 'willHide';
      setPhases((p) => ({ ...p, starts: p.starts + 1, hides: p.hides + (hiding ? 1 : 0) }));
    },
    onMove: () => {
      log('move');
      if (!phases.animated) setPhases((p) => ({ ...p, animated: true }));
    },
    onEnd: () => {
      log('end');
      setPhases((p) => ({ ...p, ends: p.ends + 1 }));
    },
  });
  useFocusedInputHandler({ onChangeText: ({ text }) => setTyped(text) });
  // Each field's element: the focused one is found by identity (a DOM node, or a native handle).
  const refs = useRef(new Map<string, unknown>());
  const bind = (id: string) => (el: unknown) => {
    if (el) refs.current.set(id, el);
    else refs.current.delete(id);
  };
  const focused = target ? ([...refs.current].find(([, el]) => el === target)?.[0] ?? 'other') : 'none';

  const fields = (
    <>
      {FIELDS.map((f) => (
        <View className="field" key={f.id}>
          <Text className="label">{f.label}</Text>
          <TextInput
            className="input"
            ref={bind(f.id)}
            testID={`field-${f.id}`}
            accessibilityLabel={f.label}
            keyboardType={'keyboardType' in f ? f.keyboardType : undefined}
            returnKeyType={f.hint}
            placeholder={f.label}
          />
        </View>
      ))}
      <View className="field">
        <Text className="label">Notes</Text>
        <TextInput
          multiline={true}
          className="input notes"
          ref={bind('notes')}
          testID="field-notes"
          accessibilityLabel="Notes"
          placeholder="Notes"
        />
      </View>
      <Text className="hint">The focused field stays above the keyboard and its toolbar.</Text>
    </>
  );
  return (
    <View className="screen">
      <View className="top" testID="keyboard-header">
        <Text accessibilityRole="heading" aria-level={1} className="title">
          Keyboard
        </Text>
        <Text className="readout" testID="kb-status">
          {kb.visible ? `Keyboard: shown ${Math.round(kb.height)} · hides ${phases.hides}` : 'Keyboard: hidden'}
        </Text>
        <Text className="readout" testID="kb-phases">
          {`Phases: ${phases.starts} start, ${phases.ends} end, ${phases.animated ? 'animated' : 'no frames'}`}
        </Text>
        <Text className="readout" testID="kb-focused">{`Focused: ${focused}`}</Text>
        <Text className="readout" testID="kb-typed">{`Typed: ${typed}`}</Text>
        <View className="controls">
          <Pressable
            className="control"
            testID="focus-prev"
            onPressIn={(e) => (e as Event).preventDefault()}
            onPress={() => KeyboardController.setFocusTo('prev')}
            accessibilityLabel="Prev"
          >
            <Text>Prev</Text>
          </Pressable>
          <Pressable
            className="control"
            testID="focus-next"
            onPressIn={(e) => (e as Event).preventDefault()}
            onPress={() => KeyboardController.setFocusTo('next')}
            accessibilityLabel="Next"
          >
            <Text>Next</Text>
          </Pressable>
          <Pressable
            className="control"
            testID="dismiss"
            onPress={() => KeyboardController.dismiss()}
            accessibilityLabel="Dismiss"
          >
            <Text>Dismiss</Text>
          </Pressable>
          {plain && (
            <Pressable
              className="control"
              testID="scroll-end"
              onPressIn={(e) => (e as Event).preventDefault()}
              onPress={() => form.current?.scrollToEnd({ animated: false })}
              accessibilityLabel="End"
            >
              <Text>End</Text>
            </Pressable>
          )}
        </View>
        {/* The renderer TextInput: its send key runs onSubmitEditing and ends editing (blur). */}
        <TextInput
          className="input"
          testID="field-message"
          accessibilityLabel="Message"
          placeholder="Message"
          returnKeyType="send"
          value={message}
          onChangeText={setMessage}
          onSubmitEditing={() => setSent(message)}
        />
        <Text className="readout" testID="kb-sent">{`Sent: ${sent}`}</Text>
      </View>
      {plain ? (
        <ScrollView ref={form} testID="form-scroll">
          <View className="form">{fields}</View>
        </ScrollView>
      ) : (
        <KeyboardAwareScrollView bottomOffset={BOTTOM_OFFSET} testID="form-scroll" contentContainerClassName="form">
          {fields}
        </KeyboardAwareScrollView>
      )}
      <KeyboardToolbar
        content={
          <Text className="toolbar-label" testID="toolbar-label">
            {focused}
          </Text>
        }
      />
    </View>
  );
}
