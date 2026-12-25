import { KeyboardAwareScrollView } from '@bake-native/react';
import { useRouter } from '@bake-native/react-router';
import { Header } from '@bake-native/react/ui';
import { useState } from 'react';
import { useClient } from '../state/client-context.tsx';
import { buildPairingLink, parsePairingLink } from '../state/pairing-link.ts';
import { Button, Field } from './ui.tsx';

export function AddServerForm({ onAdded }: { onAdded: () => void }) {
  const { client } = useClient();
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const ready = client !== null && !busy && address.trim() !== '' && code.trim() !== '';

  const changeAddress = (text: string) => {
    setFailure(null);
    const link = parsePairingLink(text);
    if (link.code === '') return setAddress(text);
    setAddress(link.address);
    setCode(link.code);
  };
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setFailure(null);
    try {
      await client.pair(buildPairingLink(address, code));
      setAddress('');
      setCode('');
      onAdded();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <view className="w-full max-w-[440px] gap-4 self-center p-6">
      <text accessibilityRole="heading" aria-level={1} className="text-2xl font-bold text-ink">
        Add a server
      </text>
      <text className="text-base text-soft">
        Paste the pairing link that the server shows, or type its address and code.
      </text>
      <Field
        label="Address or pairing link"
        placeholder="192.168.0.10:3773"
        keyboardType="url"
        returnKeyType="next"
        value={address}
        onChangeText={changeAddress}
        editable={!busy}
      />
      <Field
        label="Pairing code"
        returnKeyType="go"
        value={code}
        onChangeText={(text) => {
          setFailure(null);
          setCode(text);
        }}
        onSubmitEditing={() => void submit()}
        editable={!busy}
      />
      {failure ? (
        <text accessibilityRole="alert" className="text-sm text-bad">
          {failure}
        </text>
      ) : null}
      <Button label={busy ? 'Connecting' : 'Connect'} disabled={!ready} onPress={() => void submit()} />
    </view>
  );
}

export function AddServerScreen() {
  const router = useRouter();
  return (
    <view accessibilityRole="main" className="h-full bg-page">
      <Header title="Add a server" leftItems={[{ id: 'back', title: 'Cancel' }]} onItemPress={() => router.back()} />
      <KeyboardAwareScrollView className="flex-1">
        <AddServerForm onAdded={() => router.back()} />
      </KeyboardAwareScrollView>
    </view>
  );
}
