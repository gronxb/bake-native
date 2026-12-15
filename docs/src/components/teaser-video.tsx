// Keep the demos muted and looping. Gesture recordings have controls for replay.

import { demoClips } from './demo-clips';

const videos = {
  ...demoClips,
  gallery: {
    src: '/videos/gallery-zoom-ios.mp4',
    poster: '/images/gallery-zoom-ios.jpg',
    label: 'Opening photos from a three-by-three grid and returning with the iOS zoom transition',
    portrait: true,
  },
  galleryAndroid: {
    src: '/videos/gallery-zoom-android.mp4',
    poster: '/images/gallery-zoom-android.jpg',
    label: 'Opening photos from a three-by-three grid and returning with the Android shared-element zoom transition',
    portrait: true,
  },
  transitionDefaultIos: {
    src: '/videos/transitions/default-ios.mp4',
    poster: '/images/transitions/default-ios.jpg',
    label: 'default native stack transition playing on iOS',
    portrait: true,
  },
  transitionDefaultAndroid: {
    src: '/videos/transitions/default-android.mp4',
    poster: '/images/transitions/default-android.jpg',
    label: 'default native stack transition playing on Android',
    portrait: true,
  },
  transitionNoneIos: {
    src: '/videos/transitions/none-ios.mp4',
    poster: '/images/transitions/none-ios.jpg',
    label: 'none instant stack transition playing on iOS',
    portrait: true,
  },
  transitionNoneAndroid: {
    src: '/videos/transitions/none-android.mp4',
    poster: '/images/transitions/none-android.jpg',
    label: 'none instant stack transition playing on Android',
    portrait: true,
  },
  transitionFadeIos: {
    src: '/videos/transitions/fade-ios.mp4',
    poster: '/images/transitions/fade-ios.jpg',
    label: 'fade cross-fade stack transition playing on iOS',
    portrait: true,
  },
  transitionFadeAndroid: {
    src: '/videos/transitions/fade-android.mp4',
    poster: '/images/transitions/fade-android.jpg',
    label: 'fade cross-fade stack transition playing on Android',
    portrait: true,
  },
  transitionFadeFromBottomIos: {
    src: '/videos/transitions/fade-from-bottom-ios.mp4',
    poster: '/images/transitions/fade-from-bottom-ios.jpg',
    label: 'fadeFromBottom stack transition playing on iOS',
    portrait: true,
  },
  transitionFadeFromBottomAndroid: {
    src: '/videos/transitions/fade-from-bottom-android.mp4',
    poster: '/images/transitions/fade-from-bottom-android.jpg',
    label: 'fadeFromBottom stack transition playing on Android',
    portrait: true,
  },
  transitionFadeFromTopIos: {
    src: '/videos/transitions/fade-from-top-ios.mp4',
    poster: '/images/transitions/fade-from-top-ios.jpg',
    label: 'fadeFromTop stack transition playing on iOS',
    portrait: true,
  },
  transitionFadeFromTopAndroid: {
    src: '/videos/transitions/fade-from-top-android.mp4',
    poster: '/images/transitions/fade-from-top-android.jpg',
    label: 'fadeFromTop stack transition playing on Android',
    portrait: true,
  },
  transitionSlideFromRightIos: {
    src: '/videos/transitions/slide-from-right-ios.mp4',
    poster: '/images/transitions/slide-from-right-ios.jpg',
    label: 'slideFromRight conveyor slide transition playing on iOS',
    portrait: true,
  },
  transitionSlideFromRightAndroid: {
    src: '/videos/transitions/slide-from-right-android.mp4',
    poster: '/images/transitions/slide-from-right-android.jpg',
    label: 'slideFromRight conveyor slide transition playing on Android',
    portrait: true,
  },
  transitionSlideFromLeftIos: {
    src: '/videos/transitions/slide-from-left-ios.mp4',
    poster: '/images/transitions/slide-from-left-ios.jpg',
    label: 'slideFromLeft conveyor slide transition playing on iOS',
    portrait: true,
  },
  transitionSlideFromLeftAndroid: {
    src: '/videos/transitions/slide-from-left-android.mp4',
    poster: '/images/transitions/slide-from-left-android.jpg',
    label: 'slideFromLeft conveyor slide transition playing on Android',
    portrait: true,
  },
  transitionSlideFromBottomIos: {
    src: '/videos/transitions/slide-from-bottom-ios.mp4',
    poster: '/images/transitions/slide-from-bottom-ios.jpg',
    label: 'slideFromBottom vertical slide transition playing on iOS',
    portrait: true,
  },
  transitionSlideFromBottomAndroid: {
    src: '/videos/transitions/slide-from-bottom-android.mp4',
    poster: '/images/transitions/slide-from-bottom-android.jpg',
    label: 'slideFromBottom vertical slide transition playing on Android',
    portrait: true,
  },
  transitionSlideFromTopIos: {
    src: '/videos/transitions/slide-from-top-ios.mp4',
    poster: '/images/transitions/slide-from-top-ios.jpg',
    label: 'slideFromTop vertical slide transition playing on iOS',
    portrait: true,
  },
  transitionSlideFromTopAndroid: {
    src: '/videos/transitions/slide-from-top-android.mp4',
    poster: '/images/transitions/slide-from-top-android.jpg',
    label: 'slideFromTop vertical slide transition playing on Android',
    portrait: true,
  },
  transitionIosFromRightIos: {
    src: '/videos/transitions/ios-from-right-ios.mp4',
    poster: '/images/transitions/ios-from-right-ios.jpg',
    label: 'iosFromRight parallax slide transition playing on iOS',
    portrait: true,
  },
  transitionIosFromRightAndroid: {
    src: '/videos/transitions/ios-from-right-android.mp4',
    poster: '/images/transitions/ios-from-right-android.jpg',
    label: 'iosFromRight parallax slide transition playing on Android',
    portrait: true,
  },
  transitionIosFromLeftIos: {
    src: '/videos/transitions/ios-from-left-ios.mp4',
    poster: '/images/transitions/ios-from-left-ios.jpg',
    label: 'iosFromLeft parallax slide transition playing on iOS',
    portrait: true,
  },
  transitionIosFromLeftAndroid: {
    src: '/videos/transitions/ios-from-left-android.mp4',
    poster: '/images/transitions/ios-from-left-android.jpg',
    label: 'iosFromLeft parallax slide transition playing on Android',
    portrait: true,
  },
  transitionsPresetsIos: {
    src: '/videos/transitions-presets-ios.mp4',
    poster: '/images/transitions-ios-presets.jpg',
    label: 'Built-in native stack transition presets playing on iOS',
    portrait: true,
  },
  transitionsPresetsAndroid: {
    src: '/videos/transitions-presets-android.mp4',
    poster: '/images/transitions-android-presets.jpg',
    label: 'Built-in native stack transition presets playing on Android',
    portrait: true,
  },
  transitionsReplaceIos: {
    src: '/videos/transitions-replace-ios.mp4',
    poster: '/images/transitions-replace-ios.jpg',
    label: 'Single-transition router.replace with push and pop animations on iOS',
    portrait: true,
  },
  transitionsReplaceAndroid: {
    src: '/videos/transitions-replace-android.mp4',
    poster: '/images/transitions-replace-android.jpg',
    label: 'Single-transition router.replace with push and pop animations on Android',
    portrait: true,
  },
  indexed: {
    src: '/videos/norrow-iphone12-indexed-bakenative-expo.mp4',
    poster: '/videos/norrow-iphone12-indexed-bakenative-expo-poster.jpg',
    label:
      'BakeNative and Expo cold-starting Norrow from the iPhone Home Screen with heavy startup JavaScript: a 10 MiB catalog and a search index',
    portrait: false,
  },
  brownfield: {
    src: '/videos/norrow-iphone12-brownfield-indexed-bakenative-expo.mp4',
    poster: '/videos/norrow-iphone12-brownfield-indexed-bakenative-expo-poster.jpg',
    label:
      'BakeNative and Expo opening Norrow from the same row in an existing app with heavy startup JavaScript: a 10 MiB catalog and a search index',
    portrait: false,
  },
  platforms: {
    src: '/videos/bakenative-every-platform.mp4',
    poster: '/videos/bakenative-every-platform-poster.jpg',
    label: 'The same BakeNative app on macOS, Windows, the web, iOS and Android',
    portrait: false,
  },
  swiftUiContextMenuIos: {
    src: '/videos/swift-ui-context-menu-ios.mp4',
    poster: '/images/swift-ui-context-menu-ios.jpg',
    label:
      'Long-pressing an HTML BakeView card on iOS to lift a custom ContextMenu.Preview and run top-level and submenu actions',
    portrait: true,
  },
} as const;

export function TeaserVideo({ video, caption }: { video: keyof typeof videos; caption?: string }) {
  const { src, poster, label, portrait } = videos[video];
  return (
    <figure className="not-prose my-6">
      <video
        src={src}
        poster={poster}
        width={portrait ? undefined : 1920}
        height={portrait ? undefined : 1080}
        controls={portrait}
        autoPlay
        muted
        loop
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        preload="auto"
        aria-label={label}
        className={`block w-full h-auto rounded-xl border bg-black select-none ${portrait ? 'mx-auto max-w-xs' : 'pointer-events-none'}`}
        style={portrait ? undefined : { aspectRatio: '16 / 9' }}
      />
      {caption ? (
        <figcaption className="mt-2 text-center text-sm text-fd-muted-foreground">{caption}</figcaption>
      ) : null}
    </figure>
  );
}
