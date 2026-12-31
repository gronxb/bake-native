'use client';

import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Popover, PopoverContent, PopoverTrigger } from 'fumadocs-ui/components/ui/popover';
import { FrameworkLogo } from './framework-logo';
import { useFramework, type Framework } from './framework-context';

const FRAMEWORK_OPTIONS: { id: Framework; title: string; description: string }[] = [
  { id: 'react', title: 'React', description: 'React 19 (.tsx)' },
  { id: 'octane', title: 'Octane', description: 'Strong Mode (.tsrx)' },
];

export function FrameworkPicker() {
  const [open, setOpen] = useState(false);
  const { framework, setFramework } = useFramework();
  const selected = FRAMEWORK_OPTIONS.find((opt) => opt.id === framework) ?? {
    id: 'react' as Framework,
    title: 'React',
    description: 'React 19 (.tsx)',
  };

  const handleSelect = (next: Framework) => {
    setFramework(next);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Select framework"
        className="flex w-full items-center gap-2 rounded-lg border bg-fd-secondary/50 p-2 text-start text-fd-secondary-foreground transition-colors hover:bg-fd-accent data-[popup-open]:bg-fd-accent data-[popup-open]:text-fd-accent-foreground"
      >
        <div className="size-5 shrink-0 empty:hidden">
          <FrameworkLogo framework={selected.id} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-tight">{selected.title}</p>
        </div>
        <ChevronsUpDown className="ms-auto size-4 shrink-0 text-fd-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent className="fd-scroll-container flex w-(--anchor-width) flex-col gap-1 p-1">
        {FRAMEWORK_OPTIONS.map((item) => {
          const isActive = item.id === selected.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg p-1.5 text-start transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground',
                isActive && 'bg-fd-accent/60',
              )}
            >
              <div className="size-5 shrink-0">
                <FrameworkLogo framework={item.id} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium leading-none">{item.title}</p>
                <p className="mt-1 text-xs text-fd-muted-foreground">{item.description}</p>
              </div>
              <Check className={cn('ms-auto size-3.5 shrink-0 text-fd-primary', !isActive && 'invisible')} />
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
