import { KeyboardAvoidingView, type ListHandle } from '@bake-native/react';
import { type RouteProps, useRouter } from '@bake-native/react-router';
import { Header } from '@bake-native/react/ui';
import { useEffect, useRef } from 'react';
import type { Client } from '../connection/client.ts';
import { useClient } from '../state/client-context.tsx';
import { selection } from '../state/view-state.ts';
import { useStore } from '../state/use-store.ts';
import { Composer } from './composer.tsx';
import { Requests } from './requests.tsx';
import { Timeline } from './timeline.tsx';
import { Message, useIsWide } from './ui.tsx';

const useThread = (client: Client, key: string) =>
  useStore(client.threads)
    .flatMap((section) => section.threads)
    .find((thread) => thread.key === key);

export function ThreadPane({ client, threadKey }: { client: Client; threadKey: string }) {
  const thread = useThread(client, threadKey);
  const list = useRef<ListHandle>(null);
  if (!thread) return <Message title="This thread is no longer on the server" />;
  return (
    <KeyboardAvoidingView className="min-h-0 flex-1">
      <view className="gap-0.5 border-0 border-b border-solid border-line px-4 py-3">
        <text accessibilityRole="heading" aria-level={1} numberOfLines={1} className="text-base font-semibold text-ink">
          {thread.title}
        </text>
        <text numberOfLines={1} className="text-sm text-soft">
          {[thread.project, thread.status].filter(Boolean).join(' · ')}
        </text>
      </view>
      <Timeline key={threadKey} view={client.thread(thread.serverId, thread.threadId)} list={list} />
      <Requests requests={client.requests(thread.serverId, thread.threadId)} />
      <Composer
        composer={client.composer(thread.serverId, thread.threadId)}
        onSend={() => list.current?.scrollToEnd({ animated: false })}
      />
    </KeyboardAvoidingView>
  );
}

export function ThreadScreen({ route }: RouteProps<'/thread/$server/$thread'>) {
  const { client } = useClient();
  const router = useRouter();
  const back = () => (router.canGoBack() ? router.back() : router.reset('/'));
  const key = `${route.params.server}:${route.params.thread}`;
  return (
    <view accessibilityRole="main" className="h-full bg-page">
      <Header title="Thread" leftItems={[{ id: 'back', title: 'Threads' }]} onItemPress={back} />
      {client ? (
        <>
          <MoveBesideList threadKey={key} leave={back} />
          <ThreadPane client={client} threadKey={key} />
        </>
      ) : (
        <Message busy title="Starting" />
      )}
    </view>
  );
}

/** A window that grows shows the list and this thread side by side, which is the home screen. */
function MoveBesideList({ threadKey, leave }: { threadKey: string; leave: () => void }) {
  const wide = useIsWide();
  useEffect(() => {
    if (!wide) return;
    selection.set(threadKey);
    leave();
  }, [wide]);
  return null;
}
