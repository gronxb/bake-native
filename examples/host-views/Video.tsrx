export function Video(props) @{
  <bake-view-video
    ref={props.player}
    class="player"
    style={{ objectFit: props.fit }}
    src={props.src}
    poster="../video/src/poster.png"
    muted={props.muted}
    playsInline
    preload="auto"
    aria-label="Sample video"
    data-testid="video"
    onLoadedMetadata={props.onLoadedMetadata}
    onPlay={props.onPlay}
    onPause={props.onPause}
    onTimeUpdate={props.onTimeUpdate}
    onEnded={props.onEnded}
    onError={props.onError}
  />
}
