import { List } from '@bake-native/react';
import { memo, useMemo } from 'react';
import { openShelves } from '../state/view-state.ts';
import type { ThreadRow, ThreadSection, ThreadTone } from '../state/thread-list.ts';
import { useStore } from '../state/use-store.ts';

type Entry =
  | { readonly key: string; readonly section: ThreadSection; readonly open: boolean }
  | { readonly key: string; readonly thread: ThreadRow };

const TONE: Record<ThreadTone, string> = {
  quiet: 'text-soft',
  busy: 'text-accent',
  attention: 'text-warn',
  done: 'text-accent',
  problem: 'text-bad',
};
const folds = (section: ThreadSection) => section.id === 'settled' || section.id === 'snoozed';

const Row = memo(function Row(props: { thread: ThreadRow; selected: boolean; onOpen: (thread: ThreadRow) => void }) {
  const { thread } = props;
  return (
    <pressable
      accessibilityRole="button"
      accessibilityLabel={[thread.title, thread.project, thread.status, thread.time].filter(Boolean).join(', ')}
      aria-current={props.selected ? 'true' : undefined}
      onPress={() => props.onOpen(thread)}
      className={`mx-2 gap-0.5 rounded-lg px-3 py-2.5 active:bg-raised ${props.selected ? 'bg-raised' : ''}`}
    >
      <view className="flex-row items-center gap-2">
        <text numberOfLines={1} className="flex-1 text-base text-ink">
          {thread.title}
        </text>
        <text className="shrink-0 text-xs text-soft">{thread.time}</text>
      </view>
      <view className="flex-row items-center gap-2">
        <text numberOfLines={1} className="shrink text-sm text-soft">
          {thread.project}
        </text>
        {thread.status ? (
          <text className={`shrink-0 text-sm font-medium ${TONE[thread.tone]}`}>{thread.status}</text>
        ) : null}
      </view>
    </pressable>
  );
});

function SectionTitle({ section, open, onToggle }: { section: ThreadSection; open: boolean; onToggle: () => void }) {
  if (!folds(section))
    return (
      <text accessibilityRole="heading" aria-level={2} className="px-5 pt-4 pb-1 text-sm font-semibold text-soft">
        {section.title}
      </text>
    );
  return (
    <pressable
      accessibilityRole="button"
      aria-expanded={open}
      onPress={onToggle}
      className="mx-2 min-h-11 flex-row items-center gap-2 rounded-lg px-3 active:bg-raised"
    >
      <text className="text-sm font-semibold text-soft">{`${section.title} (${section.threads.length})`}</text>
      <text className="text-sm text-accent">{open ? 'Hide' : 'Show'}</text>
    </pressable>
  );
}

export function ThreadList(props: {
  sections: readonly ThreadSection[];
  selected: string | null;
  onOpen: (thread: ThreadRow) => void;
}) {
  const opened = useStore(openShelves);
  const entries = useMemo(
    () =>
      props.sections.flatMap((section): Entry[] => {
        const open = !folds(section) || opened.has(section.id);
        const title: Entry = { key: section.id, section, open };
        return open ? [title, ...section.threads.map((thread) => ({ key: thread.key, thread }))] : [title];
      }),
    [props.sections, opened],
  );
  const toggle = (id: string) => {
    const next = new Set(opened);
    if (!next.delete(id)) next.add(id);
    openShelves.set(next);
  };
  return (
    <List
      data={entries}
      estimatedItemHeight={64}
      keyExtractor={(entry) => entry.key}
      style={{ flex: 1 }}
      renderItem={({ item }) =>
        'thread' in item ? (
          <Row thread={item.thread} selected={item.key === props.selected} onOpen={props.onOpen} />
        ) : (
          <SectionTitle section={item.section} open={item.open} onToggle={() => toggle(item.section.id)} />
        )
      }
    />
  );
}
