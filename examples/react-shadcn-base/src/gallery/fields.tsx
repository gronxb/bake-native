import { useState } from 'react';
import { Button } from '../components/ui/button';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxList,
  ComboboxItem,
} from '../collection/kit';
import { Input } from '../components/ui/input';
import { Field, FieldLabel, FieldDescription } from '../components/ui/field';
import { InputGroup, InputGroupAddon, InputGroupInput } from '../components/ui/input-group';
import { NativeSelect, NativeSelectOption } from '../components/ui/native-select';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '../components/ui/input-otp';
import { Textarea } from '../components/ui/textarea';
import { Label } from '../components/ui/label';
const colors = ['Coral', 'Mint', 'Lilac'];
function Draft({ kind }: { kind: 'input' | 'textarea' | 'group' | 'field' | 'label' }) {
  const [value, set] = useState('');
  const attrs = {
    id: 'draft',
    'aria-label': 'Draft',
    value,
    placeholder: 'Studio name',
    onChange: (e: { target: { value: string } }) => set(e.target.value),
  };
  const input = <Input {...attrs} />;
  return (
    <>
      {kind === 'input' ? (
        input
      ) : kind === 'textarea' ? (
        <Textarea {...attrs} />
      ) : kind === 'field' ? (
        <Field>
          <FieldLabel htmlFor="draft">Workspace</FieldLabel>
          {input}
          <FieldDescription>Shown on your public profile.</FieldDescription>
        </Field>
      ) : kind === 'label' ? (
        <>
          <Label htmlFor="draft">Display name</Label>
          {input}
        </>
      ) : (
        <InputGroup>
          <InputGroupAddon>@</InputGroupAddon>
          <InputGroupInput {...attrs} />
        </InputGroup>
      )}
      <p>{value ? 'Preview: ' + value : 'No draft yet'}</p>
      <Button variant="outline" disabled={!value} onClick={() => set('')}>
        Clear draft
      </Button>
    </>
  );
}
function Passcode() {
  const [value, set] = useState('');
  return (
    <>
      <InputOTP aria-label="Passcode" value={value} onChange={set} maxLength={4}>
        <InputOTPGroup>
          {[0, 1, 2, 3].map((i) => (
            <InputOTPSlot key={i} index={i} />
          ))}
        </InputOTPGroup>
      </InputOTP>
      <p>{value.length === 4 ? 'Code complete' : 'Enter four digits'}</p>
    </>
  );
}
export const fields = {
  input: <Draft kind="input" />,
  'input-group': <Draft kind="group" />,
  field: <Draft kind="field" />,
  label: <Draft kind="label" />,
  textarea: <Draft kind="textarea" />,
  'input-otp': <Passcode />,
  'native-select': (
    <NativeSelect aria-label="Color">
      {colors.map((v) => (
        <NativeSelectOption key={v}>{v}</NativeSelectOption>
      ))}
    </NativeSelect>
  ),
  select: (
    <Select defaultValue="Coral">
      <SelectTrigger id="color" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {colors.map((v) => (
          <SelectItem value={v} key={v}>
            {v}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  ),
  combobox: (
    <Combobox items={colors} defaultValue="Coral">
      <ComboboxInput aria-label="Palette" id="palette" placeholder="Choose color" />
      <ComboboxContent>
        <ComboboxEmpty>No matches</ComboboxEmpty>
        <ComboboxList>
          {(v: string) => (
            <ComboboxItem value={v} key={v}>
              {v}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  ),
};
