import { useRef, useState } from 'octane';
import {
  KeyboardAwareScrollView,
  KeyboardController,
  KeyboardToolbar,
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
  { id: 'name', label: 'Name', type: 'text' },
  { id: 'email', label: 'Email', type: 'email', inputMode: 'email' },
  { id: 'phone', label: 'Phone', type: 'tel', inputMode: 'tel' },
  { id: 'company', label: 'Company', type: 'text' },
  { id: 'street', label: 'Street', type: 'text' },
  { id: 'city', label: 'City', type: 'text' },
  { id: 'zip', label: 'Postal code', type: 'text', inputMode: 'numeric' },
];

/** px kept between the focused field and the keyboard: the toolbar (44) and a margin. */
const BOTTOM_OFFSET = 64;

/** One labelled field; its element goes to `register` so the App can tell which one has focus. */
function Field(props) @{
  const f = props.f;
  <label class="field">
    <span class="label">{f.label}</span>
    <input
      class="input"
      ref={(el) => props.register(f.id, el)}
      data-testid={'field-' + f.id}
      aria-label={f.label}
      type={f.type}
      inputmode={f.inputMode}
      enterkeyhint="next"
      placeholder={f.label}
    />
  </label>
}

export function App() @{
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
  const elements = useRef(new Map());
  const register = (id, el) => {
    if (el) elements.current.set(id, el);
    else elements.current.delete(id);
  };
  const match = target ? [...elements.current].find(([, el]) => el === target) : null;
  const focused = !target ? 'none' : match ? match[0] : 'other';
  const status = kb.visible ? 'Keyboard: shown ' + Math.round(kb.height) + ' · hides ' + phases.hides : 'Keyboard: hidden';
  const phaseText =
    'Phases: ' + phases.starts + ' start, ' + phases.ends + ' end, ' + (phases.animated ? 'animated' : 'no frames');

  <div class="screen">
    <div class="top">
      <h1 class="title">{'Keyboard'}</h1>
      <span class="readout" data-testid="kb-status">{status}</span>
      <span class="readout" data-testid="kb-phases">{phaseText}</span>
      <span class="readout" data-testid="kb-focused">{'Focused: ' + focused}</span>
      <span class="readout" data-testid="kb-typed">{'Typed: ' + typed}</span>
      <div class="controls">
        <button class="control" data-testid="focus-prev" onPointerDown={(e) => e.preventDefault()} onClick={() => KeyboardController.setFocusTo('prev')}>{'Prev'}</button>
        <button class="control" data-testid="focus-next" onPointerDown={(e) => e.preventDefault()} onClick={() => KeyboardController.setFocusTo('next')}>{'Next'}</button>
        <button class="control" data-testid="dismiss" onClick={() => KeyboardController.dismiss()}>{'Dismiss'}</button>
      </div>
      {/* The renderer TextInput: its send key runs onSubmitEditing and ends editing (blur). */}
      <TextInput
        class="input"
        accessibilityLabel="Message"
        placeholder="Message"
        returnKeyType="send"
        value={message}
        onChangeText={setMessage}
        onSubmitEditing={() => setSent(message)}
      />
      <span class="readout" data-testid="kb-sent">{'Sent: ' + sent}</span>
    </div>
    <KeyboardAwareScrollView bottomOffset={BOTTOM_OFFSET} testID="form-scroll" contentContainerClass="form">
      @for (const f of FIELDS; key f.id) {
        <Field f={f} register={register} />
      }
      <label class="field">
        <span class="label">{'Notes'}</span>
        <textarea class="input notes" ref={(el) => register('notes', el)} data-testid="field-notes" aria-label="Notes" placeholder="Notes" />
      </label>
      <span class="hint">{'The focused field stays above the keyboard and its toolbar.'}</span>
    </KeyboardAwareScrollView>
    <KeyboardToolbar content={<span class="toolbar-label" data-testid="toolbar-label">{focused}</span>} />
  </div>
}
