import { createContext, useContext, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from 'cn';
import { panel, type Part } from './parts';

const Selection = createContext<{ value: string; choose: (v: string) => void } | null>(null);
function useSelection() {
  const selection = useContext(Selection);
  if (!selection) throw new Error('A selection control needs its group');
  return selection;
}
function Group({ defaultValue, children, className, role }: Part & { defaultValue: string }) {
  const [value, choose] = useState(defaultValue);
  return (
    <Selection.Provider value={{ value, choose }}>
      <div role={role} className={cn('flex gap-3', className)}>
        {children}
      </div>
    </Selection.Provider>
  );
}
export function Tabs({
  value,
  onValueChange,
  children,
  className,
}: {
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Selection.Provider value={{ value, choose: onValueChange }}>
      <div className={cn('flex flex-col', className)}>{children}</div>
    </Selection.Provider>
  );
}
export function TabsList({ className, children }: Part) {
  return (
    <div role="tablist" className={cn('flex gap-1 rounded-xl p-1', className)}>
      {children}
    </div>
  );
}
type Option = { value: string; children?: ReactNode };
export function TabsTrigger({ children, value }: Option) {
  const group = useSelection();
  const selected = value === group.value;
  return (
    <button
      role="tab"
      aria-selected={selected}
      className={cn(
        'h-9 min-w-0 flex-1 rounded-lg text-sm font-medium',
        selected ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground',
      )}
      onClick={() => group.choose(value)}
    >
      {children}
    </button>
  );
}
export function TabsContent({ children, value }: Option) {
  return useSelection().value === value ? (
    <div role="tabpanel" aria-label={value}>
      {children}
    </div>
  ) : null;
}
export function ToggleGroup({
  value,
  onValueChange,
  children,
}: {
  value: string[];
  onValueChange: (v: string[]) => void;
  children: ReactNode;
  variant?: string;
}) {
  return (
    <Selection.Provider value={{ value: value[0], choose: (v) => onValueChange([v]) }}>
      <div className="flex gap-2">{children}</div>
    </Selection.Provider>
  );
}
export function ToggleGroupItem({ children, value }: Option) {
  const group = useSelection();
  return (
    <button
      aria-pressed={value === group.value}
      className={cn('h-9 rounded-lg border px-3', value === group.value ? 'bg-secondary' : 'bg-card')}
      onClick={() => group.choose(value)}
    >
      {children}
    </button>
  );
}
export function RadioGroup(props: Part & { defaultValue: string }) {
  return <Group {...props} role="radiogroup" />;
}
export function RadioGroupItem({ value, 'aria-label': label }: Option & { 'aria-label': string }) {
  const group = useSelection();
  const checked = group.value === value;
  return (
    <button
      role="radio"
      aria-label={label}
      aria-checked={checked}
      onClick={() => group.choose(value)}
      className={cn('size-4 rounded-full border', checked ? 'border-4 border-primary' : 'border-input')}
    />
  );
}
type Checkable = { 'aria-label': string; defaultChecked?: boolean; onCheckedChange?: (checked: boolean) => void };
export function Checkbox({ defaultChecked, onCheckedChange, 'aria-label': label }: Checkable) {
  const [checked, check] = useState(!!defaultChecked);
  return (
    <button
      role="checkbox"
      aria-label={label}
      aria-checked={checked}
      onClick={() => {
        check(!checked);
        onCheckedChange?.(!checked);
      }}
      className={cn(
        'flex size-5 items-center justify-center rounded border',
        checked ? 'border-primary bg-primary text-white' : 'border-input',
      )}
    >
      {checked && <Check size={15} />}
    </button>
  );
}
export function Switch({
  checked,
  onCheckedChange: check,
  'aria-label': label,
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  'aria-label': string;
}) {
  return (
    <button
      aria-label={label}
      role="switch"
      aria-checked={checked}
      onClick={() => check(!checked)}
      className={cn(
        'flex h-5 w-9 items-center rounded-full p-0.5',
        checked ? 'justify-end bg-primary' : 'justify-start bg-input',
      )}
    >
      <span className="size-4 rounded-full bg-white" />
    </button>
  );
}
export const ProgressLabel = panel('text-sm font-medium');
export function Progress({ value, max, children }: { value: number; max: number; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      {children}
      <div className="h-1.5 rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: (100 * value) / max + '%' }} />
      </div>
    </div>
  );
}
