import { List, type ListHandle, type ListScrollEvent } from '@bake-native/react';
import { type ReactNode, type RefObject, memo, useEffect, useState } from 'react';
import type { ThreadView } from '../connection/thread-view.ts';
import type { Step, StepKind, StepState, TimelineRow } from '../state/timeline.ts';
import { useStore } from '../state/use-store.ts';
import { CodeText, Markdown } from './markdown.tsx';
import { Button, CopyButton, Message } from './ui.tsx';

/** Older messages are asked for this far before the top, so that a normal scroll does not wait. */
const LOAD_AHEAD = 1500;
const LONG_OUTPUT = 4000;

const KIND: Record<StepKind, string> = {
  command: 'Ran',
  edit: '',
  search: '',
  web: '',
  thought: 'Thought',
  question: '',
  tool: 'Used',
  agent: 'Agent',
  message: 'Said',
};
const STATE: Record<StepState, readonly [string, string]> = {
  running: ['Running', 'text-accent'],
  done: ['', ''],
  failed: ['Failed', 'text-bad'],
  stopped: ['Stopped', 'text-soft'],
};

function StepDetail({ view, step }: { view: ThreadView; step: Step }) {
  const [read, setRead] = useState<{ step: Step | null } | { problem: string } | null>(null);
  const missing = step.detailOnServer;
  useEffect(() => {
    if (!missing) return;
    let shown = true;
    view.readStep(step.id).then(
      (full) => shown && setRead({ step: full }),
      (error: unknown) => shown && setRead({ problem: error instanceof Error ? error.message : String(error) }),
    );
    return () => void (shown = false);
  }, [view, step.id, missing]);
  if (missing && read === null) return <spinner accessibilityLabel="Loading" />;
  if (read && 'problem' in read) return <text className="text-sm text-bad">{read.problem}</text>;
  const detail = (read?.step ?? step).detail;
  if (!detail) return <text className="text-sm text-soft">No output</text>;
  if (detail.as === 'markdown') return <Markdown blocks={view.blocks(detail.text)} />;
  const cut = detail.text.length > LONG_OUTPUT;
  return (
    <view className="rounded-lg bg-side p-3">
      <CodeText
        code={cut ? `${detail.text.slice(0, LONG_OUTPUT)}\n…` : detail.text}
        language={detail.as === 'diff' ? 'diff' : ''}
      />
      {cut ? <CopyButton label="Copy the whole output" text={detail.text} /> : null}
    </view>
  );
}

const StepRow = memo(function StepRow({ view, step }: { view: ThreadView; step: Step }) {
  const [open, setOpen] = useState(false);
  const [stateText, stateColour] = STATE[step.state];
  const canOpen = step.detail !== undefined || step.detailOnServer;
  return (
    <view className="gap-1">
      <pressable
        accessibilityRole="button"
        aria-expanded={open}
        disabled={!canOpen}
        onPress={() => setOpen(!open)}
        className="min-h-9 flex-row items-center gap-2 rounded-md active:bg-raised"
      >
        {KIND[step.kind] ? <text className="shrink-0 text-sm text-soft">{KIND[step.kind]}</text> : null}
        <text
          numberOfLines={1}
          className={`min-w-0 shrink text-sm text-ink ${step.kind === 'command' ? 'font-mono' : ''}`}
        >
          {step.label}
        </text>
        {step.added ? <text className="shrink-0 text-sm text-good">{`+${step.added}`}</text> : null}
        {step.removed ? <text className="shrink-0 text-sm text-bad">{`−${step.removed}`}</text> : null}
        {stateText ? <text className={`shrink-0 text-sm ${stateColour}`}>{stateText}</text> : null}
      </pressable>
      {open ? <StepDetail view={view} step={step} /> : null}
    </view>
  );
});

function Work({ view, row }: { view: ThreadView; row: Extract<TimelineRow, { kind: 'work' }> }) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const kept = row.deferred.length > 0;
  useEffect(() => {
    if (!open || !kept) return;
    setProblem(null);
    view.loadWork(row.deferred).catch((error: unknown) => setProblem(String(error)));
  }, [open, kept]);
  const failed = row.steps.filter((step) => step.state === 'failed').length;
  return (
    <view>
      <pressable
        accessibilityRole="button"
        aria-expanded={open}
        onPress={() => setOpen(!open)}
        className="min-h-11 flex-row items-center gap-2 border-0 border-b border-solid border-line active:opacity-70"
      >
        <text className="text-sm text-soft">{row.label}</text>
        {failed > 0 ? <text className="text-sm text-bad">{`${failed} failed`}</text> : null}
        <text className="text-sm text-accent">{open ? 'Hide' : 'Show'}</text>
      </pressable>
      {open ? (
        <view className="gap-1 pt-2">
          {row.steps.map((step) => (
            <StepRow key={step.id} view={view} step={step} />
          ))}
          {problem ? (
            <text className="text-sm text-bad">{problem}</text>
          ) : kept ? (
            <spinner accessibilityLabel="Loading the steps" />
          ) : null}
        </view>
      ) : null}
    </view>
  );
}

function Working({ sinceMs }: { sinceMs: number }) {
  const [now, setNow] = useState(sinceMs);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sinceMs]);
  const seconds = Math.max(0, Math.floor((now - sinceMs) / 1000));
  return (
    <view className="flex-row items-center gap-2">
      <spinner size="small" accessibilityLabel="Working" />
      <text className="text-sm text-soft">
        {`Working for ${seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`}`}
      </text>
    </view>
  );
}

const Row = memo(function Row({ view, row }: { view: ThreadView; row: TimelineRow }): ReactNode {
  switch (row.kind) {
    case 'user':
      return (
        <view className="items-end pt-4">
          <view className="max-w-[85%] rounded-2xl bg-raised px-4 py-2.5">
            <text className="text-base leading-6 text-ink">{row.text}</text>
          </view>
        </view>
      );
    case 'work':
      return <Work view={view} row={row} />;
    case 'step':
      return <StepRow view={view} step={row.step} />;
    case 'working':
      return <Working sinceMs={row.sinceMs} />;
    case 'answer':
      return (
        <view className="gap-1">
          <Markdown blocks={view.blocks(row.text)} />
          {row.live ? null : (
            <view className="-ml-2 flex-row">
              <CopyButton label="Copy the answer" text={row.text} />
            </view>
          )}
        </view>
      );
    case 'todo':
      return (
        <view accessibilityRole="list" className="gap-1 rounded-lg border border-solid border-line p-3">
          {row.steps.map((step) => (
            <text
              key={step.id}
              accessibilityRole="listitem"
              className={`text-sm leading-5 ${step.status === 'completed' ? 'text-soft' : step.status === 'running' ? 'text-accent' : 'text-ink'}`}
            >
              {`${step.status === 'completed' ? '✓' : step.status === 'running' ? '▸' : '○'} ${step.text}`}
            </text>
          ))}
        </view>
      );
    case 'notice':
      return <text className={`text-sm ${row.problem ? 'text-bad' : 'text-soft'}`}>{row.text}</text>;
  }
});

/** What stands over the list: loading older messages, a problem, the way back to the end. */
function Notices({ view }: { view: ThreadView }) {
  const status = useStore(view.status);
  const text =
    status.earlier === 'loading'
      ? 'Loading earlier messages'
      : status.phase === 'syncing'
        ? 'Updating'
        : status.phase === 'failed' || status.earlier === 'failed'
          ? (status.problem ?? 'Something went wrong')
          : null;
  if (!text) return null;
  return (
    <view className="absolute top-2 right-0 left-0 items-center">
      <view accessibilityRole="status" className="flex-row items-center gap-2 rounded-full bg-raised px-3 py-1.5">
        <text className="text-xs text-soft">{text}</text>
        {status.earlier === 'failed' ? (
          <pressable accessibilityRole="button" onPress={() => void view.loadEarlier()}>
            <text className="text-xs text-accent">Try again</text>
          </pressable>
        ) : null}
      </view>
    </view>
  );
}

export function Timeline({ view, list }: { view: ThreadView; list: RefObject<ListHandle | null> }) {
  const rows = useStore(view.rows);
  const status = useStore(view.status);
  const [atEnd, setAtEnd] = useState(true);
  const onScroll = (event: ListScrollEvent) => {
    setAtEnd(event.isAtEnd);
    if (event.scrollOffset < LOAD_AHEAD && view.status.get().earlier === 'more') void view.loadEarlier();
  };
  if (rows.length === 0) {
    if (status.phase === 'deleted') return <Message title="This thread is no longer on the server" />;
    if (status.phase === 'failed') return <Message title="The messages did not load" detail={status.problem ?? ''} />;
    return status.phase === 'live' ? (
      <Message title="No messages yet" />
    ) : (
      <Message busy title="Loading the messages" />
    );
  }
  // On the web the list loses its end when the message field below it grows (#1170).
  return (
    <view className="relative min-h-0 flex-1">
      <List
        ref={list}
        data={rows}
        estimatedItemHeight={120}
        stickyToBottom
        keyExtractor={(row) => row.key}
        onScroll={onScroll}
        style={{ flex: 1 }}
        renderItem={({ item }) => (
          <view className="w-full max-w-3xl self-center px-4 py-2">
            <Row view={view} row={item} />
          </view>
        )}
      />
      <Notices view={view} />
      {atEnd ? null : (
        <view className="absolute right-0 bottom-3 left-0 items-center">
          <Button quiet label="Scroll to end" onPress={() => list.current?.scrollToEnd({ animated: true })} />
        </view>
      )}
    </view>
  );
}
