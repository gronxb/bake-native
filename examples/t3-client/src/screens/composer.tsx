import { Modal, SafeAreaView, ScrollView, type TextInputProps, useKeyboardState } from '@bake-native/react';
import { useEffect, useState } from 'react';
import type { Composer as ThreadComposer } from '../connection/composer.ts';
import type { ModelChoice } from '../state/models.ts';
import { useStore } from '../state/use-store.ts';
import { Button } from './ui.tsx';

/** With a real keyboard Return sends and Shift+Return makes a new line. A phone has a Send button beside it. */
const RETURN_SENDS = import.meta.env.BAKE_TARGET !== 'ios' && import.meta.env.BAKE_TARGET !== 'android';

export function Composer({ composer, onSend }: { composer: ThreadComposer; onSend: () => void }) {
  const state = useStore(composer.state);
  const keyboard = useKeyboardState();
  const [choosing, setChoosing] = useState(false);
  const ready = state.text.trim() !== '' && state.sending === null;
  const send = () => {
    if (!ready) return;
    void composer.send();
    onSend();
  };
  const onKeyDown: TextInputProps['onKeyDown'] = (event) => {
    // The Return that finishes a Korean, Japanese or Chinese word belongs to the word.
    if (!RETURN_SENDS || event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault?.();
    send();
  };
  return (
    <SafeAreaView edges={keyboard.visible ? [] : ['bottom']} className="border-0 border-t border-solid border-line">
      <view className="w-full max-w-3xl gap-2 self-center px-4 py-3">
        {state.problem ? (
          <text accessibilityRole="alert" className="text-sm text-bad">
            {state.problem}
          </text>
        ) : null}
        {state.sending ? <SlowSend text={state.sending} /> : null}
        <input
          multiline
          accessibilityLabel="Message"
          placeholder={
            state.declines
              ? 'Decline, and say what to do instead'
              : state.running
                ? 'Add to the running work'
                : 'Write a message'
          }
          autoCapitalize="sentences"
          value={state.text}
          onChangeText={composer.write}
          onKeyDown={onKeyDown}
          className="field-sizing-content max-h-40 resize-none font-sans min-h-11 w-full rounded-lg border border-solid border-line bg-page px-3 py-2.5 text-base leading-6 text-ink"
        />
        <view className="flex-row items-center gap-2">
          <view className="min-w-0 flex-1 flex-row">
            {state.model ? (
              <pressable
                accessibilityRole="button"
                accessibilityLabel={`Model: ${state.model.name}`}
                onPress={() => setChoosing(true)}
                className="min-h-11 min-w-0 justify-center rounded-lg px-2 active:bg-raised"
              >
                <text numberOfLines={1} className="text-sm text-soft">
                  {state.model.name}
                </text>
              </pressable>
            ) : null}
          </view>
          {state.running ? (
            <Button
              quiet
              label={state.stopping ? 'Stopping' : 'Stop'}
              disabled={state.stopping}
              onPress={() => void composer.stop()}
            />
          ) : null}
          <Button label={state.sending ? 'Sending' : 'Send'} disabled={!ready} onPress={send} />
        </view>
      </view>
      <Modal visible={choosing} transparent onRequestClose={() => setChoosing(false)}>
        {choosing ? (
          <ModelChooser
            composer={composer}
            selected={state.model?.key ?? null}
            choose={(key) => {
              setChoosing(false);
              if (key !== null) void composer.chooseModel(key);
            }}
          />
        ) : null}
      </Modal>
    </SafeAreaView>
  );
}

/** The message on its way. Most arrive at once, and a line that only flashes would move the page. */
function SlowSend({ text }: { text: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 1000);
    return () => clearTimeout(timer);
  }, []);
  return slow ? (
    <text accessibilityRole="status" numberOfLines={1} className="text-sm text-soft">
      {`Sending: ${text}`}
    </text>
  ) : null;
}

function ModelChooser(props: {
  composer: ThreadComposer;
  selected: string | null;
  choose: (key: string | null) => void;
}) {
  const models = useStore(props.composer.models);
  const providers = [...new Set(models.map((model) => model.provider))];
  return (
    <view className="h-full items-center justify-center bg-black/40 p-6">
      <view
        role="dialog"
        accessibilityLabel="Choose a model"
        className="max-h-full w-full max-w-[400px] rounded-xl bg-page p-3"
      >
        <text accessibilityRole="heading" aria-level={2} className="px-3 py-2 text-lg font-semibold text-ink">
          Choose a model
        </text>
        <ScrollView className="shrink">
          {models.length === 0 ? (
            <text className="px-3 py-2 text-sm text-soft">The server offers no model.</text>
          ) : null}
          {providers.map((provider) => (
            <view key={provider} role="radiogroup" accessibilityLabel={provider} className="pb-2">
              <text className="px-3 pt-2 pb-1 text-sm font-semibold text-soft">{provider}</text>
              {models
                .filter((model) => model.provider === provider)
                .map((model) => (
                  <ModelRow
                    key={model.key}
                    model={model}
                    selected={model.key === props.selected}
                    onPress={() => props.choose(model.key)}
                  />
                ))}
            </view>
          ))}
        </ScrollView>
        <Button quiet label="Cancel" onPress={() => props.choose(null)} />
      </view>
    </view>
  );
}

function ModelRow({ model, selected, onPress }: { model: ModelChoice; selected: boolean; onPress: () => void }) {
  return (
    <pressable
      accessibilityRole="radio"
      aria-checked={selected}
      onPress={onPress}
      className="min-h-11 flex-row items-center gap-2 rounded-lg px-3 active:bg-raised"
    >
      <text className="flex-1 text-base text-ink">{model.name}</text>
      {selected ? <text className="text-base text-accent">✓</text> : null}
    </pressable>
  );
}
