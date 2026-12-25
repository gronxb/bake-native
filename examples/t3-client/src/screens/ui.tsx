import { type TextInput, useWindowDimensions } from '@bake-native/react';
import type { ComponentProps, ReactNode } from 'react';

/** Room for the list beside the thread. Not for the first screen, which is drawn before the window is known. */
export const useIsWide = () => useWindowDimensions().width >= 760;

export function Button(props: { label: string; onPress: () => void; disabled?: boolean; quiet?: boolean }) {
  return (
    <pressable
      accessibilityRole="button"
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
