import type { ReactNode } from 'react';
import { DirectionProvider } from '../components/ui/direction';
import { TooltipProvider } from '../components/ui/tooltip';
import { Toaster } from '../components/ui/toast';
export function Providers({ children }: { children: ReactNode }) {
  return (
    <DirectionProvider direction="ltr">
      <TooltipProvider>
        <Toaster>{children}</Toaster>
      </TooltipProvider>
    </DirectionProvider>
  );
}
