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
  { id: 'name', label: 'Name', type: 'text', hint: 'next' },
  { id: 'email', label: 'Email', type: 'email', inputMode: 'email', hint: 'next' },
  { id: 'phone', label: 'Phone', type: 'tel', inputMode: 'tel', hint: 'next' },
  { id: 'company', label: 'Company', type: 'text', hint: 'next' },
  { id: 'street', label: 'Street', type: 'text', hint: 'next' },
  { id: 'city', label: 'City', type: 'text', hint: 'next' },
  { id: 'zip', label: 'Postal code', type: 'text', inputMode: 'numeric', hint: 'next' },
] as const;

/** px kept between the focused field and the keyboard: the toolbar (44) and a margin. */
const BOTTOM_OFFSET = 64;

export default function App() {
  const kb = useKeyboardState();
  const { target } = useFocusedInput();
  const [phases, setPhases] = useState({ starts: 0, animated: false, ends: 0, hides: 0 });
  const [typed, setTyped] = useState('');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState('');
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
  // Each field's element: the focused one is found by identity (a DOM node, or a native handle).
  const refs = useRef(new Map<string, unknown>());
  const bind = (id: string) => (el: unknown) => {
    if (el) refs.current.set(id, el);
    else refs.current.delete(id);
  };
  const focused = target ? ([...refs.current].find(([, el]) => el === target)?.[0] ?? 'other') : 'none';

  return (
    <div className="screen">
      <div className="top">
        <h1 className="title">Keyboard</h1>
        <span className="readout" data-testid="kb-status">
          {kb.visible ? `Keyboard: shown ${Math.round(kb.height)} · hides ${phases.hides}` : 'Keyboard: hidden'}
        </span>
        <span className="readout" data-testid="kb-phases">
          {`Phases: ${phases.starts} start, ${phases.ends} end, ${phases.animated ? 'animated' : 'no frames'}`}
        </span>
        <span className="readout" data-testid="kb-focused">{`Focused: ${focused}`}</span>
        <span className="readout" data-testid="kb-typed">{`Typed: ${typed}`}</span>
        <div className="controls">
          <button
            className="control"
            data-testid="focus-prev"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => KeyboardController.setFocusTo('prev')}
          >
            Prev
          </button>
          <button
            className="control"
            data-testid="focus-next"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => KeyboardController.setFocusTo('next')}
          >
            Next
          </button>
          <button className="control" data-testid="dismiss" onClick={() => KeyboardController.dismiss()}>
            Dismiss
          </button>
        </div>
        {/* The renderer TextInput: its send key runs onSubmitEditing and ends editing (blur). */}
        <TextInput
          className="input"
          accessibilityLabel="Message"
          placeholder="Message"
          returnKeyType="send"
          value={message}
          onChangeText={setMessage}
          onSubmitEditing={() => setSent(message)}
        />
        <span className="readout" data-testid="kb-sent">{`Sent: ${sent}`}</span>
      </div>
      <KeyboardAwareScrollView bottomOffset={BOTTOM_OFFSET} testID="form-scroll" contentContainerClassName="form">
        {FIELDS.map((f) => (
          <label className="field" key={f.id}>
            <span className="label">{f.label}</span>
            <input
              className="input"
              ref={bind(f.id)}
              data-testid={`field-${f.id}`}
              aria-label={f.label}
              type={f.type}
              inputMode={'inputMode' in f ? f.inputMode : undefined}
              enterKeyHint={f.hint}
              placeholder={f.label}
            />
          </label>
        ))}
        <label className="field">
          <span className="label">Notes</span>
          <textarea
            className="input notes"
            ref={bind('notes')}
            data-testid="field-notes"
            aria-label="Notes"
            placeholder="Notes"
          />
        </label>
        <span className="hint">The focused field stays above the keyboard and its toolbar.</span>
      </KeyboardAwareScrollView>
      <KeyboardToolbar
        content={
          <span className="toolbar-label" data-testid="toolbar-label">
            {focused}
          </span>
        }
      />
    </div>
  );
}
