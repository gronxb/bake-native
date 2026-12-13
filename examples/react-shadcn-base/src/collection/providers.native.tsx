import type { ReactNode } from 'react';
import { DirectionProvider } from '../components/ui/direction';
import { Toaster } from '../controls/messages';
export function Providers({ children }: { children: ReactNode }) {
  return (
    <DirectionProvider direction="ltr">
      <Toaster>{children}</Toaster>
    </DirectionProvider>
  );
}
