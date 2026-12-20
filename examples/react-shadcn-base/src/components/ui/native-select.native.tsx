import { Children, type ReactElement } from 'react';
import { cn } from 'cn';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../controls/picker';

type Option = { children: string };
type Props = {
  children: ReactElement<Option>[];
  id?: string;
  className?: string;
  'aria-label'?: string;
};
export function NativeSelect({ children, className, id = '', 'aria-label': label }: Props) {
  const [first] = Children.toArray(children) as ReactElement<Option>[];
  return (
    <Select defaultValue={first?.props.children ?? ''}>
      <SelectTrigger role="combobox" id={id} aria-label={label} className={cn('w-full', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>{children}</SelectContent>
    </Select>
  );
}
export function NativeSelectOption({ children }: Option) {
  return <SelectItem value={children}>{children}</SelectItem>;
}
