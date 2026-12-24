import { View } from '@bake-native/react';
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxList,
  ComboboxItem,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  RadioGroup,
  RadioGroupItem,
  Switch,
  Checkbox,
  Slider,
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
  toast,
} from './kit';
import { Card, CardTitle } from '../components/ui/card';
import { Field, FieldLabel } from '../components/ui/field';
import { Input } from '../components/ui/input';
import { NativeSelect, NativeSelectOption } from '../components/ui/native-select';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { Button } from '../components/ui/button';
import { Alert, AlertTitle, AlertDescription } from '../components/ui/alert';
import { useState } from 'react';

const people = ['Mira', 'Theo', 'Lena', 'Jae'];
export function Preferences() {
  const [name, setName] = useState('Bloom identity');
  function save() {
    if (!name.trim()) return;
    setSaved(name.trim());
    toast.add({ title: 'Brief saved', description: name.trim(), type: 'success' });
  }
  const [notify, setNotify] = useState(true);
  const [quality, setQuality] = useState(80);
  const [saved, setSaved] = useState('');
  return (
    <Card className="gap-3 p-4 lg:p-6">
      <CardTitle className="text-xl">Creative brief</CardTitle>
      <View className="flex flex-col gap-2 lg:gap-4">
        <Field>
          <FieldLabel htmlFor="name">Project name</FieldLabel>
          <Input
            id="name"
            aria-label="Project name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              // The Enter that ends a word in an input method (Korean, Japanese) has keyCode 229.
              if (event.key === 'Enter' && !('keyCode' in event && event.keyCode === 229)) save();
            }}
          />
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
        <View className="flex flex-row gap-4">
          <Field className="flex-1">
            <FieldLabel htmlFor="delivery">Delivery</FieldLabel>
            <Select defaultValue="Digital">
              <SelectTrigger aria-label="Delivery" id="delivery" className="w-full">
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
            <NativeSelect aria-label="Scale" id="scale" className="w-full">
              <NativeSelectOption>1x</NativeSelectOption>
              <NativeSelectOption>2x</NativeSelectOption>
            </NativeSelect>
          </Field>
        </View>
        <Field>
          <Label htmlFor="notes">Notes</Label>
          <Textarea aria-label="Notes" id="notes" placeholder="Add a handoff note" />
        </Field>
        <RadioGroup defaultValue="team" className="flex flex-row">
          <Label>
            <RadioGroupItem aria-label="Team" value="team" />
            Team
          </Label>
          <Label>
            <RadioGroupItem aria-label="Public" value="public" />
            Public
          </Label>
        </RadioGroup>
        <Label>
          <Switch aria-label="Notify reviewers" checked={notify} onCheckedChange={setNotify} />
          {notify ? 'Notify reviewers' : 'Reviewers muted'}
        </Label>
        <Label>
          <Checkbox aria-label="Include source files" defaultChecked />
          Include source files
        </Label>
        <Label htmlFor="quality">Quality {quality}%</Label>
        <Slider id="quality" value={quality} onValueChange={(value) => setQuality(Number(value))} />
        <Button className="h-10" onClick={save} disabled={!name.trim()}>
          Save brief
        </Button>
        {saved && (
          <Alert>
            <AlertTitle>Saved {saved}</AlertTitle>
            <AlertDescription>This draft stays open until you leave.</AlertDescription>
          </Alert>
        )}
      </View>
      <Accordion>
        <AccordionItem value="access">
          <AccordionTrigger>Access code</AccordionTrigger>
          <AccordionContent>
            <Input aria-label="Access code" maxLength={4} placeholder="0000" />
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </Card>
  );
}
