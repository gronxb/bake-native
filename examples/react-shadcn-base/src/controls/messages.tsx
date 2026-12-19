import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { panel, type Part } from './parts';

export const Avatar = panel('flex size-9 items-center justify-center overflow-hidden rounded-full');
export const AvatarFallback = panel('flex size-full items-center justify-center rounded-full');
export const CodeBlock = panel('rounded-xl border p-3'),
  CodeBlockContent = panel('text-sm');
const Scroll = createContext<{ viewport: HTMLDivElement | null } | null>(null);
export function MessageScrollerProvider({ children }: Part) {
  const state = useRef<{ viewport: HTMLDivElement | null }>({ viewport: null });
  return <Scroll.Provider value={state.current}>{children}</Scroll.Provider>;
}
export const MessageScroller = panel('flex min-h-0 flex-col');
export function MessageScrollerViewport({ children }: Part) {
  const state = useContext(Scroll)!;
  return (
    <div
      ref={(node) => {
        state.viewport = node;
      }}
      className="h-full overflow-y-auto"
    >
      {children}
    </div>
  );
}
export const MessageScrollerContent = panel('flex flex-col gap-3');
export function MessageScrollerItem({ children }: Part) {
  const state = useContext(Scroll)!;
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const el = state.viewport;
      if (el) el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [state]);
  return <div>{children}</div>;
}

type Notice = { title: string; description?: string; type?: string };
const listeners = new Set<(notice: Notice) => void>();
export const toast = {
  add(notice: Notice) {
    for (const listener of listeners) listener(notice);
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
  return (
    <>
      {children}
      {notice && (
        <div role="status" className="absolute inset-x-5 top-5 z-50 rounded-xl bg-primary p-4 text-white shadow-lg">
          <p className="font-semibold">{notice.title}</p>
          <p>{notice.description}</p>
          <button className="absolute right-3 top-3 p-2" onClick={() => show(undefined)}>
            Dismiss
          </button>
        </div>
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
      <div className="relative">{children}</div>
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
    <button
      aria-label={label}
      aria-pressed={pressed}
      className={cn('flex size-9 items-center justify-center rounded-lg', pressed && 'bg-primary text-white')}
      onClick={() => {
        set(!pressed);
        onPressedChange?.(!pressed);
        hint?.toggle();
      }}
    >
      {children}
    </button>
  );
}
export function TooltipContent({ children }: Part) {
  return useContext(Hint)?.visible ? (
    <div role="tooltip" className="absolute right-0 top-10 z-10 w-32 rounded-lg bg-primary p-2 text-sm text-white">
      {children}
    </div>
  ) : null;
}
