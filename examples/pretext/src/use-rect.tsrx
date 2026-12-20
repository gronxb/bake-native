import { useRef } from 'octane';

// Keep one layout listener per row even when the virtual list rebinds it.
export function useRect(onRect) {
  const latest = useRef(onRect);
  latest.current = onRect;
  const handler = useRef((e) => latest.current(e.nativeEvent.layout));
  return { onLayout: handler.current };
}
