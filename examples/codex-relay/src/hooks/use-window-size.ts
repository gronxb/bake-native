import { Dimensions } from '@bake-native/react';
import { useEffect, useState } from 'react';

// The baked first screen is drawn before the app knows the device's window, and a first render
// that reads it fails the build (first-screen-read). So the first screen uses a phone-sized
// window, and the real size replaces it right after the first commit.
const FIRST_SCREEN_SIZE = { width: 390, height: 844 };

export function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState(FIRST_SCREEN_SIZE);
  useEffect(() => {
    const update = ({ width, height }: { width: number; height: number }) =>
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    update(Dimensions.get('window'));
    const sub = Dimensions.addEventListener('change', ({ window }) => update(window));
    return () => sub.remove();
  }, []);
  return size;
}
