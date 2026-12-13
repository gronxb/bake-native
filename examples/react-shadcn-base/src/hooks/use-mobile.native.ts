import { useWindowDimensions } from '@bake-native/react';

export function useIsMobile(breakpoint = 768) {
  return useWindowDimensions().width < breakpoint;
}
