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
      <div className="flex flex-col gap-1">{children}</div>
    </Picker.Provider>
  );
}
export function SelectTrigger({ id, children, className }: { id: string; children: ReactNode; className: string }) {
  const { open, toggle } = usePicker();
  return (
    <button
      id={id}
      aria-expanded={open}
      className={cn('h-9 rounded-lg border px-3 text-left', className)}
      onClick={() => toggle(!open)}
    >
      {children}
    </button>
  );
}
export function SelectValue() {
  return <span>{usePicker().selected}</span>;
}
export function SelectContent({ children }: { children: ReactNode }) {
  return usePicker().open ? <div className="flex flex-col rounded-lg border bg-popover p-1">{children}</div> : null;
}
export function SelectItem({ children, value }: { children: ReactNode; value: string }) {
  const { selected, choose } = usePicker();
  return (
    <button
      role="option"
      aria-selected={selected === value}
      className={cn('h-9 rounded-md px-2 text-left', selected === value && 'bg-secondary')}
      onClick={() => choose(value)}
    >
      {children}
    </button>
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
    <div className="flex items-center gap-2">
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
      <button className="h-9 rounded-lg bg-secondary px-3" onClick={() => toggle(!open)}>
        {open ? 'Close' : 'Choose'}
      </button>
    </div>
  );
}
export function ComboboxList({ children }: { children: (item: string) => ReactNode }) {
  return <div>{usePicker().results.map(children)}</div>;
}
export function ComboboxEmpty({ children }: { children: ReactNode }) {
  return usePicker().results.length ? null : <p>{children}</p>;
}
