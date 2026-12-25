import { KeyboardAwareScrollView } from '@bake-native/react';
import { useIsFocused, useRouter } from '@bake-native/react-router';
import { Header } from '@bake-native/react/ui';
import { useEffect } from 'react';
import type { Client, ServerStatus } from '../connection/client.ts';
import { useClient } from '../state/client-context.tsx';
import { selection } from '../state/view-state.ts';
import type { ThreadRow } from '../state/thread-list.ts';
import { useStore } from '../state/use-store.ts';
import { AddServerForm } from './add-server.tsx';
import { ThreadList } from './thread-list.tsx';
import { ThreadPane } from './thread.tsx';
import { Message, useIsWide } from './ui.tsx';

export function HomeScreen() {
  const { client, failure } = useClient();
  return (
    <view accessibilityRole="main" className="h-full bg-page">
      {client ? (
        <Home client={client} />
      ) : (
        <>
          <Header title="Threads" />
          {failure ? <Message title="The app could not start" detail={failure} /> : <Message busy title="Starting" />}
        </>
      )}
    </view>
  );
}

function Home({ client }: { client: Client }) {
  const router = useRouter();
  const servers = useStore(client.servers);
  if (servers === null)
    return (
      <>
        <Header title="Threads" />
        <Message busy title="Starting" />
      </>
    );
  if (servers.length === 0)
    return (
      <>
        <Header title="Threads" />
        <KeyboardAwareScrollView className="flex-1">
          <AddServerForm onAdded={() => {}} />
        </KeyboardAwareScrollView>
      </>
    );
  return (
    <>
      <Header
        title="Threads"
        rightItems={[{ id: 'add', title: 'Add a server' }]}
        onItemPress={() => router.push('/add-server')}
      />
      <Threads client={client} servers={servers} />
    </>
  );
}

function Threads({ client, servers }: { client: Client; servers: readonly ServerStatus[] }) {
  const router = useRouter();
  const wide = useIsWide();
  const focused = useIsFocused();
  const sections = useStore(client.threads);
  const selected = useStore(selection);
  const openScreen = (key: string) => {
    const [server = '', thread = ''] = key.split(/:(.*)/s);
    router.push('/thread/$server/$thread', { params: { server, thread } });
  };
  // A window that shrinks keeps the open thread in view, over the list.
  useEffect(() => {
    if (wide || !focused || selected === null) return;
    selection.set(null);
    openScreen(selected);
  }, [wide, focused, selected]);
  const open = (thread: ThreadRow) => (wide ? selection.set(thread.key) : openScreen(thread.key));

  const loaded = servers.some((server) => server.hasThreads);
  const list =
    sections.length > 0 ? (
      <ThreadList sections={sections} selected={wide ? selected : null} onOpen={open} />
    ) : loaded ? (
      <Message title="No threads yet" />
    ) : (
      <Message busy={servers.some((server) => server.phase === 'connecting')} title="Waiting for the threads" />
    );
  const side = (
    <>
      <ServerNotices servers={servers} />
      {list}
    </>
  );
  if (!wide) return <view className="min-h-0 flex-1">{side}</view>;
  return (
    <view className="min-h-0 flex-1 flex-row">
      <view className="w-80 border-0 border-r border-solid border-line bg-side">{side}</view>
      <view className="min-w-0 flex-1">
        {selected ? <ThreadPane client={client} threadKey={selected} /> : <Message title="Choose a thread" />}
      </view>
    </view>
  );
}

/** One line for each server that is not connected. */
function ServerNotices({ servers }: { servers: readonly ServerStatus[] }) {
  return servers
    .filter((server) => server.phase !== 'connected')
    .map((server) => (
      <text key={server.id} accessibilityRole="status" className="px-5 py-2 text-sm text-warn">
        {`${server.label}: ${server.text}`}
      </text>
    ));
}
