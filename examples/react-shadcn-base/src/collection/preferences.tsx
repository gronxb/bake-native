import { Card, CardTitle } from '../components/ui/card';
import { Field, FieldLabel } from '../components/ui/field';
import { Input } from '../components/ui/input';
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxList,
  ComboboxItem,
} from '../components/ui/combobox';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select';
import { NativeSelect, NativeSelectOption } from '../components/ui/native-select';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { RadioGroup, RadioGroupItem } from '../components/ui/radio-group';
import { Switch } from '../components/ui/switch';
import { Checkbox } from '../components/ui/checkbox';
import { Slider } from '../components/ui/slider';
import { Button } from '../components/ui/button';
import { Alert, AlertTitle, AlertDescription } from '../components/ui/alert';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '../components/ui/accordion';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '../components/ui/input-otp';
import { useState } from 'react';
import { toast } from '../components/ui/toast';

const people = ['Mira', 'Theo', 'Lena', 'Jae'];
export function Preferences() {
  const [quality, setQuality] = useState(80);
  const [saved, setSaved] = useState('');
  return (
    <Card className="gap-4 p-5">
      <CardTitle className="text-xl">Creative brief</CardTitle>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const name = String(new FormData(event.currentTarget).get('name'));
          setSaved(name);
          toast.add({ title: 'Brief saved', description: name, type: 'success' });
        }}
      >
        <Field>
          <FieldLabel htmlFor="name">Project name</FieldLabel>
          <Input id="name" name="name" required defaultValue="Bloom identity" />
        </Field>
        <Field>
          <FieldLabel htmlFor="owner">Reviewer</FieldLabel>
          <Combobox items={people} defaultValue="Mira">
            <ComboboxInput id="owner" placeholder="Choose a reviewer" />
            <ComboboxContent>
              <ComboboxEmpty>No matches</ComboboxEmpty>
              <ComboboxList>
                {(person: string) => (
                  <ComboboxItem key={person} value={person}>
                    {person}
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        </Field>
        <div className="flex gap-4">
          <Field className="flex-1">
            <FieldLabel htmlFor="delivery">Delivery</FieldLabel>
            <Select defaultValue="Digital">
              <SelectTrigger id="delivery" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['Digital', 'Print'].map((v) => (
                  <SelectItem key={v} value={v}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="flex-1">
            <FieldLabel htmlFor="scale">Scale</FieldLabel>
            <NativeSelect id="scale" className="w-full">
              <NativeSelectOption>1x</NativeSelectOption>
              <NativeSelectOption>2x</NativeSelectOption>
            </NativeSelect>
          </Field>
        </div>
        <Field>
          <Label htmlFor="notes">Notes</Label>
          <Textarea id="notes" placeholder="Add a handoff note" />
        </Field>
        <RadioGroup defaultValue="team" className="flex">
          <Label>
            <RadioGroupItem value="team" />
            Team
          </Label>
          <Label>
            <RadioGroupItem value="public" />
            Public
          </Label>
        </RadioGroup>
        <Label>
          <Switch defaultChecked />
          Notify reviewers
        </Label>
        <Label>
          <Checkbox defaultChecked />
          Include source files
        </Label>
        <Label htmlFor="quality">Quality {quality}%</Label>
        <Slider id="quality" value={quality} onValueChange={(value) => setQuality(Number(value))} />
        <Button type="submit">Save brief</Button>
        {saved && (
          <Alert>
            <AlertTitle>Saved {saved}</AlertTitle>
            <AlertDescription>This draft stays open until you leave.</AlertDescription>
          </Alert>
        )}
      </form>
      <Accordion>
        <AccordionItem value="access">
          <AccordionTrigger>Access code</AccordionTrigger>
          <AccordionContent>
            <InputOTP aria-label="Access code" maxLength={4}>
              <InputOTPGroup>
                {[0, 1, 2, 3].map((i) => (
                  <InputOTPSlot key={i} index={i} />
                ))}
              </InputOTPGroup>
            </InputOTP>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </Card>
  );
}
