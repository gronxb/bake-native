import { Pressable, Text, View } from '@bake-native/react';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Input } from '../components/ui/input';
import { cn } from 'cn';

type PickerState = {
  selected: string;
  open: boolean;
  toggle: (open: boolean) => void;
  choose: (value: string) => void;
  query: string;
  search: (query: string) => void;
  results: string[];
};
const Picker = createContext<PickerState | null>(null);
function usePicker() {
  const picker = useContext(Picker);
  if (!picker) throw new Error('Expected a picker');
  return picker;
}
type Props = { defaultValue: string; items?: string[]; children: ReactNode };
export function Select({ children, defaultValue, items = [] }: Props) {
  const [selected, setSelected] = useState(defaultValue);
  const [open, toggle] = useState(false);
  const [query, search] = useState('');
  const results = items.filter((item) => item.toLowerCase().includes(query.toLowerCase()));
  function choose(item: string) {
    setSelected(item);
    search('');
    toggle(false);
  }
  return (
    <Picker.Provider value={{ selected, open, toggle, choose, query, search, results }}>
      <View className="flex flex-col gap-1">{children}</View>
    </Picker.Provider>
  );
}
export function SelectTrigger({
  id,
  children,
  className,
  'aria-label': label,
  role,
}: {
  role?: 'combobox';
  'aria-label'?: string;
  id: string;
  children: ReactNode;
  className: string;
}) {
  const { open, toggle } = usePicker();
  return (
    <Pressable
      nativeID={id}
      aria-label={label}
      role={role}
      aria-expanded={open}
      className={cn('h-9 justify-center rounded-lg border px-3 text-left', className)}
      onPress={() => toggle(!open)}
    >
      {children}
    </Pressable>
  );
}
export function SelectValue() {
  return <Text>{usePicker().selected}</Text>;
}
export function SelectContent({ children }: { children: ReactNode }) {
  return usePicker().open ? <View className="flex flex-col rounded-lg border bg-popover p-1">{children}</View> : null;
}
export function SelectItem({ children, value }: { children: ReactNode; value: string }) {
  const { selected, choose } = usePicker();
  return (
    <Pressable
      role="option"
      aria-selected={selected === value}
      className={cn('h-9 justify-center rounded-md px-2 text-left', selected === value && 'bg-secondary')}
      onPress={() => choose(value)}
    >
      {children}
    </Pressable>
  );
}
export const Combobox = Select,
  ComboboxContent = SelectContent,
  ComboboxItem = SelectItem;
export function ComboboxInput({
  id,
  placeholder,
  'aria-label': label = 'Reviewer',
}: {
  id: string;
  placeholder: string;
  'aria-label'?: string;
}) {
  const { open, toggle, query, search, selected } = usePicker();
  return (
    <View className="flex flex-row items-center gap-2">
      <Input
        className="flex-1"
        id={id}
        aria-label={label}
        placeholder={open ? selected : placeholder}
        onFocus={() => toggle(true)}
        value={open ? query : selected}
        onChange={(e) => {
          search(e.target.value);
          toggle(true);
        }}
      />
      <Pressable className="h-9 items-center justify-center rounded-lg bg-secondary px-3" onPress={() => toggle(!open)}>
        {open ? 'Close' : 'Choose'}
      </Pressable>
    </View>
  );
}
export function ComboboxList({ children }: { children: (item: string) => ReactNode }) {
  return <View>{usePicker().results.map(children)}</View>;
}
export function ComboboxEmpty({ children }: { children: ReactNode }) {
  return usePicker().results.length ? null : <Text>{children}</Text>;
}
