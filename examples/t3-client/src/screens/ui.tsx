import { type TextInput, useWindowDimensions } from '@bake-native/react';
import { type ComponentProps, type ReactNode, useEffect, useState } from 'react';
import { Clipboard } from '../../native/clipboard/Clipboard.native';

/** Room for the list beside the thread. Not for the first screen, which is drawn before the window is known. */
export const useIsWide = () => useWindowDimensions().width >= 760;

export function Button(props: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  quiet?: boolean;
  /** What a screen reader says, when the label alone does not say what the button is about. */
  accessibilityLabel?: string;
}) {
  return (
    <pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      disabled={props.disabled ?? false}
      onPress={props.onPress}
      className={`min-h-11 items-center justify-center rounded-lg px-4 active:opacity-70 ${props.quiet ? 'bg-raised' : 'bg-accent'} ${props.disabled ? 'opacity-50' : ''}`}
    >
      <text className={`text-base font-semibold ${props.quiet ? 'text-ink' : 'text-on-accent'}`}>{props.label}</text>
    </pressable>
  );
}

export function Field({ label, ...input }: { label: string } & ComponentProps<typeof TextInput>) {
  return (
    <view className="gap-1.5">
      <text className="text-sm font-medium text-soft">{label}</text>
      <input
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        className="min-h-11 rounded-lg border border-solid border-line bg-page px-3 py-2.5 text-base text-ink"
        {...input}
      />
    </view>
  );
}

export function Message({
  title,
  detail,
  busy,
  children,
}: {
  title: string;
  detail?: string;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <view className="flex-1 items-center justify-center gap-3 p-8">
      {busy ? <spinner accessibilityLabel={title} /> : null}
      <text className="text-center text-base font-medium text-ink">{title}</text>
      {detail ? <text className="text-center text-sm text-soft">{detail}</text> : null}
      {children}
    </view>
  );
}

/** Copies a text and says so for a moment. Text on the screen cannot be selected yet, see #1159. */
export function CopyButton({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<'ready' | 'copied' | 'failed'>('ready');
  useEffect(() => {
    if (state === 'ready') return;
    const timer = setTimeout(() => setState('ready'), 1500);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = () =>
    Clipboard.writeText(text).then(
      () => setState('copied'),
      () => setState('failed'),
    );
  return (
    <pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => void copy()}
      className="min-h-9 justify-center rounded-md px-2 active:bg-raised"
    >
      <text className={`text-xs ${state === 'failed' ? 'text-bad' : 'text-soft'}`}>
        {state === 'ready' ? 'Copy' : state === 'copied' ? 'Copied' : 'Not copied'}
      </text>
    </pressable>
  );
}
