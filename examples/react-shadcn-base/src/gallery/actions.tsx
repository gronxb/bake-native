import { Text } from '@bake-native/react';
import { useState } from 'react';
import { Button } from '../components/ui/button';
import {
  Checkbox,
  Switch,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  RadioGroup,
  RadioGroupItem,
  Slider,
  Progress,
  ProgressLabel,
} from '../collection/kit';
import { ButtonGroup } from '../components/ui/button-group';
import { Label } from '../components/ui/label';
import { Star } from 'lucide-react';
function Counter() {
  const [n, set] = useState(0);
  return (
    <>
      <ButtonGroup>
        <Button variant="outline" disabled={!n} onClick={() => set(n - 1)}>
          Remove
        </Button>
        <Button onClick={() => set(n + 1)}>Add seat</Button>
      </ButtonGroup>
      <Text className="text-base">Seats: {n}</Text>
    </>
  );
}
function Favorite() {
  const [saved, save] = useState(false);
  return (
    <>
      <Toggle aria-label="Favorite" onPressedChange={save}>
        <Star size={18} />
      </Toggle>
      <Text className="text-base">{saved ? 'In favorites' : 'Not saved'}</Text>
    </>
  );
}
function Alignment() {
  const [value, set] = useState(['Left']);
  return (
    <>
      <ToggleGroup
        value={value}
        variant="outline"
        onValueChange={(v) => {
          if (v.length) set(v);
        }}
      >
        {['Left', 'Center', 'Right'].map((v) => (
          <ToggleGroupItem key={v} value={v}>
            {v}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Text className="text-base">Aligned {value[0].toLowerCase()}</Text>
    </>
  );
}
function Setting({ notifications = false }: { notifications?: boolean }) {
  const [value, set] = useState(false);
  return (
    <Label>
      {notifications ? (
        <Switch aria-label="Notifications" checked={value} onCheckedChange={set} />
      ) : (
        <Checkbox aria-label="Include source" onCheckedChange={set} />
      )}
      {notifications ? (value ? 'Notifications on' : 'Notifications off') : value ? 'Source included' : 'Preview only'}
    </Label>
  );
}
function Quality() {
  const [value, set] = useState(60);
  return (
    <>
      <Label htmlFor="quality">Quality {value}%</Label>
      <Slider id="quality" value={value} onValueChange={(v) => set(Number(v))} />
      <Button variant="outline" onClick={() => set(100)}>
        Maximum
      </Button>
    </>
  );
}
function Upload() {
  const [value, set] = useState(0);
  return (
    <>
      <Progress value={value} max={4}>
        <ProgressLabel>{value} of 4 files</ProgressLabel>
      </Progress>
      <Button onClick={() => set((value + 1) % 5)}>{value === 4 ? 'Reset' : 'Upload next'}</Button>
    </>
  );
}
function Action() {
  const [done, set] = useState(false);
  return (
    <>
      <Button onClick={() => set(!done)}>{done ? 'Undo approval' : 'Approve design'}</Button>
      <Button disabled variant="outline">
        Locked
      </Button>
      <Text className="text-base">{done ? 'Design approved' : 'Awaiting review'}</Text>
    </>
  );
}
export const actions = {
  button: <Action />,
  'button-group': <Counter />,
  toggle: <Favorite />,
  'toggle-group': <Alignment />,
  checkbox: <Setting />,
  switch: <Setting notifications />,
  'radio-group': (
    <RadioGroup defaultValue="Team">
      {['Team', 'Public'].map((v) => (
        <Label key={v}>
          <RadioGroupItem aria-label={v} value={v} />
          {v}
        </Label>
      ))}
    </RadioGroup>
  ),
  slider: <Quality />,
  progress: <Upload />,
};
