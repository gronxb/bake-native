import { Dimensions } from '@bake-native/react';
import { useEffect, useState } from 'react';

// The baked first screen cannot know the device's window (first-screen-read): it renders the
// mobile layout, and the width is read after the first commit.
export function useIsMobile(breakpoint = 768) {
  const [mobile, setMobile] = useState(true);
  useEffect(() => {
    const update = (width: number) => setMobile(width < breakpoint);
    update(Dimensions.get('window').width);
    const sub = Dimensions.addEventListener('change', ({ window }) => update(window.width));
    return () => sub.remove();
  }, [breakpoint]);
  return mobile;
}
