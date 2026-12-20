import type { ComponentProps } from 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'bake-view-video': IntrinsicElements['video'];
    }
  }
}

export function Video(props: ComponentProps<'video'>) {
  return (
    <bake-view-video
      ref={props.ref}
      className={props.className}
      style={{ objectFit: props.style?.objectFit }}
      src={props.src}
      poster={props.poster}
      muted={props.muted}
      playsInline={props.playsInline}
      preload={props.preload}
      aria-label={props['aria-label']}
      data-testid="video"
      onLoadedMetadata={props.onLoadedMetadata}
      onPlay={props.onPlay}
      onPause={props.onPause}
      onTimeUpdate={props.onTimeUpdate}
      onEnded={props.onEnded}
      onError={props.onError}
    />
  );
}
