import { ScrollView, useAlert } from '@bake-native/react';
import { useRouter } from '@bake-native/react-router';
import { Header } from '@bake-native/react/ui';
import { useState } from 'react';
import type { Client, ServerStatus } from '../connection/client.ts';
import { useClient } from '../state/client-context.tsx';
import { useStore } from '../state/use-store.ts';
import { Button, Message } from './ui.tsx';

export function ServersScreen() {
  const { client } = useClient();
  const router = useRouter();
  const back = () => (router.canGoBack() ? router.back() : router.reset('/'));
  return (
    <view accessibilityRole="main" className="h-full bg-page">
      <Header title="Servers" leftItems={[{ id: 'back', title: 'Threads' }]} onItemPress={back} />
      {client ? (
        <Servers client={client} onAdd={() => router.push('/add-server')} />
      ) : (
        <Message busy title="Starting" />
      )}
    </view>
  );
}

function Servers({ client, onAdd }: { client: Client; onAdd: () => void }) {
  const servers = useStore(client.servers) ?? [];
  return (
    <ScrollView className="flex-1">
      <view className="w-full max-w-[560px] gap-4 self-center p-6">
        {servers.length === 0 ? <text className="text-base text-soft">No server is saved.</text> : null}
        {servers.map((server) => (
          <Server key={server.id} server={server} remove={() => client.removeServer(server.id)} />
        ))}
        <Button label="Add a server" onPress={onAdd} />
      </view>
    </ScrollView>
  );
}

function Server({ server, remove }: { server: ServerStatus; remove: () => Promise<void> }) {
  const alerts = useAlert();
  const [state, setState] = useState<'saved' | 'removing' | 'failed'>('saved');
  const removeNow = () => {
    setState('removing');
    remove().catch(() => setState('failed'));
  };
  const ask = () =>
    alerts.alert(`Remove ${server.label}?`, 'This device forgets the server. The threads stay on the server.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: removeNow },
    ]);
  return (
    <view className="gap-2 rounded-lg border border-solid border-line p-4">
      <view className="flex-row items-center gap-3">
        <view className="min-w-0 flex-1 gap-0.5">
          <text numberOfLines={1} className="text-base font-medium text-ink">
            {server.label}
          </text>
          <text className={`text-sm ${server.phase === 'connected' ? 'text-soft' : 'text-warn'}`}>{server.text}</text>
        </view>
        <Button
          quiet
          label={state === 'removing' ? 'Removing' : 'Remove'}
          accessibilityLabel={`Remove ${server.label}`}
          disabled={state === 'removing'}
          onPress={ask}
        />
      </view>
      {state === 'failed' ? (
        <text accessibilityRole="alert" className="text-sm text-bad">
          The server could not be removed. Try again.
        </text>
      ) : null}
    </view>
  );
}
