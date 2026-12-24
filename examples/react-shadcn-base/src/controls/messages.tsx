import { Pressable, ScrollView, Text, View, type ScrollViewHandle } from '@bake-native/react';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { panel, type Part } from './parts';

export const Avatar = panel('flex flex-row size-9 items-center justify-center overflow-hidden rounded-full');
export const AvatarFallback = panel('flex flex-row size-full items-center justify-center rounded-full');
export const CodeBlock = panel('rounded-xl border p-3'),
  CodeBlockContent = panel('font-mono text-sm');
const Scroll = createContext<{ viewport: ScrollViewHandle | null } | null>(null);
export function MessageScrollerProvider({ children }: Part) {
  const state = useRef<{ viewport: ScrollViewHandle | null }>({ viewport: null });
  return <Scroll.Provider value={state.current}>{children}</Scroll.Provider>;
}
export const MessageScroller = panel('flex min-h-0 flex-col');
export function MessageScrollerViewport({ children }: Part) {
  const state = useContext(Scroll)!;
  return (
    <ScrollView
      ref={(node) => {
        state.viewport = node;
      }}
      className="h-full overflow-y-auto"
    >
      {children}
    </ScrollView>
  );
}
export const MessageScrollerContent = panel('flex flex-col gap-3');
export function MessageScrollerItem({ children }: Part) {
  const state = useContext(Scroll)!;
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const el = state.viewport;
      el?.scrollToEnd({ animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [state]);
  return <View>{children}</View>;
}

type Notice = { title: string; description?: string; type?: string };
/** The web toast (Base UI) closes after the same time. */
const TOAST_MS = 5000;
const listeners = new Set<(notice: Notice) => void>();
export const toast = {
  add(notice: Notice) {
    for (const listener of listeners) listener({ ...notice });
  },
};
export function Toaster({ children }: Part) {
  const [notice, show] = useState<Notice>();
  useEffect(() => {
    listeners.add(show);
    return () => {
      listeners.delete(show);
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => show(undefined), TOAST_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <>
      {children}
      {notice && (
        <View role="status" className="fixed inset-x-4 bottom-4 z-50 rounded-xl bg-primary p-4 text-white shadow-lg">
          <Text className="font-semibold" style={{ fontSize: 14 }}>
            {notice.title}
          </Text>
          <Text style={{ fontSize: 14 }}>{notice.description}</Text>
          <Pressable
            className="absolute right-3 top-3 items-center justify-center bg-transparent p-2"
            onPress={() => show(undefined)}
          >
            Dismiss
          </Pressable>
        </View>
      )}
    </>
  );
}
const Hint = createContext<{ visible: boolean; toggle: () => void } | null>(null);
export function Tooltip({ children }: Part) {
  const [visible, show] = useState(false);
  useEffect(() => {
    if (visible) {
      const timer = setTimeout(() => show(false), 2200);
      return () => clearTimeout(timer);
    }
  }, [visible]);
  return (
    <Hint.Provider value={{ visible, toggle: () => show(true) }}>
      <View className="relative">{children}</View>
    </Hint.Provider>
  );
}
export function Toggle({
  'aria-label': label,
  children,
  onPressedChange,
}: {
  'aria-label': string;
  onPressedChange?: (value: boolean) => void;
  children?: ReactNode;
}) {
  const [pressed, set] = useState(false);
  const hint = useContext(Hint);
  return (
    <Pressable
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        'flex flex-row size-9 items-center justify-center rounded-lg',
        pressed ? 'bg-primary text-white' : 'bg-transparent',
      )}
      onPress={() => {
        set(!pressed);
        onPressedChange?.(!pressed);
        hint?.toggle();
      }}
    >
      {children}
    </Pressable>
  );
}
export function TooltipContent({ children }: Part) {
  return useContext(Hint)?.visible ? (
    <View role="tooltip" className="absolute right-0 top-10 z-10 w-32 rounded-lg bg-primary p-2 text-sm text-white">
      {children}
    </View>
  ) : null;
}
