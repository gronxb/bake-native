import type { ComponentProps } from 'react';

export function Video(props: ComponentProps<'video'>) {
  if (typeof HTMLVideoElement === 'undefined') return null;
  return <video {...props} />;
}
