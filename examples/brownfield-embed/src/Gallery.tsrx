import { Platform } from '@bake-native/core';
import { popScreen, pushScreen, startPostponedEnterTransition } from '@bake-native/screens';
import { useEffect, useRef, useState } from 'octane';
import { NativeModuleRegistry, Image, Pressable, Text, View } from '@bake-native/octane';
import coast from './gallery-photos/coast.jpg';
import forest from './gallery-photos/forest.jpg';
import lighthouse from './gallery-photos/lighthouse.jpg';
import tangerines from './gallery-photos/tangerines.jpg';
import mountains from './gallery-photos/mountains.jpg';
import harbor from './gallery-photos/harbor.jpg';
import daisies from './gallery-photos/daisies.jpg';
import snow from './gallery-photos/snow.jpg';
import waves from './gallery-photos/waves.jpg';

const PHOTOS = [
  { id: 'photo-coast', title: 'Blue Coast', source: coast, caption: 'Clear water below the cliffs on a bright morning.' },
  { id: 'photo-forest', title: 'Pine Road', source: forest, caption: 'A quiet stretch of road through the pines.' },
  { id: 'photo-lighthouse', title: 'The Lighthouse', source: lighthouse, caption: 'An orange lighthouse perched above the rocks.' },
  { id: 'photo-tangerines', title: 'Tangerines', source: tangerines, caption: 'Tangerines on a blue plate in the afternoon sun.' },
  { id: 'photo-mountains', title: 'Across the Water', source: mountains, caption: 'Blue ridges fading into the distance across the water.' },
  { id: 'photo-harbor', title: 'Harbor', source: harbor, caption: 'Fishing boats moored side by side at the harbor.' },
  { id: 'photo-daisies', title: 'Coastal Daisies', source: daisies, caption: 'White daisies growing close to the shore.' },
  { id: 'photo-snow', title: 'First Snow', source: snow, caption: 'Snow along the ridge just before nightfall.' },
  { id: 'photo-waves', title: 'Breaking Waves', source: waves, caption: 'Sea foam rolling in across the beach.' },
];

function PhotoTile({ item, openPhoto }) @{
  const start = useRef(null);
  // A swipe can be followed by a click on Android.
  const ignoreClickUntil = useRef(0);
  <Pressable class="gallery-tile" accessibilityLabel={item.title}
    onPress={() => {
      if (Date.now() >= ignoreClickUntil.current) openPhoto(item);
    }}
    onPointerDown={(event) => {
      ignoreClickUntil.current = 0;
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
    }}
    onPointerUp={(event) => {
      const point = start.current;
      if (!point || point.pointer !== event.pointerId) return;
      start.current = null;
      const dx = point.x - event.clientX;
      const dy = Math.abs(point.y - event.clientY);
      if (Math.max(Math.abs(dx), dy) > 48) ignoreClickUntil.current = Date.now() + 500;
      if (dx > 48 && dx > dy) openPhoto(item);
    }}
    onPointerCancel={() => { start.current = null; }}>
    <Image class="gallery-thumbnail" nativeID={item.id} source={item.source} alt="" />
  </Pressable>
}

export function Gallery() @{
  const [screen, setScreen] = useState({ route: '', photoId: null });
  useEffect(() => {
    const galleryScreen = NativeModuleRegistry.get('GalleryScreen');
    if (galleryScreen) setScreen({ route: galleryScreen.route, photoId: galleryScreen.photoId });
  }, []);
  const openPhoto = (item) => pushScreen('photo', {
    template: 'zoom',
    context: { sourceId: item.id, destinationId: 'expanded-photo', postpone: true },
    params: { photoId: item.id },
  });
  const photo = PHOTOS.find((item) => item.id === screen.photoId);

  @if (screen.route === 'gallery') {
    <View accessibilityRole="main" class="gallery">
      <View accessibilityRole="banner" class="gallery-heading">
        <View>
          @if (Platform.OS !== 'ios') {
            <Text accessibilityRole="heading" class="heading">Library</Text>
          }
          <Text class="photo-count">{PHOTOS.length + ' Photos'}</Text>
        </View>
        @if (Platform.OS !== 'ios') {
          <Pressable class="gallery-button" onPress={() => popScreen()}>Close</Pressable>
        }
      </View>
      <View class="gallery-grid">
        @for (const item of PHOTOS; key item.id) {
          <PhotoTile item={item} openPhoto={openPhoto} />
        }
      </View>
    </View>
  } @else if (photo && screen.route === 'photo') {
    <View accessibilityRole="main" class="gallery-detail">
      <Image class="gallery-full-photo" nativeID="expanded-photo" source={photo.source} alt={photo.title}
           onLoad={() => startPostponedEnterTransition()} onError={() => startPostponedEnterTransition()} />
      <View class="gallery-overlay">
        <Text accessibilityRole="heading" class="heading">{photo.title}</Text>
        <View class="gallery-actions">
          <Pressable class="gallery-button" onPress={() => pushScreen('photo-info', { params: { photoId: photo.id } })}>Photo info</Pressable>
          <Pressable class="gallery-button" onPress={() => popScreen()}>Back to library</Pressable>
        </View>
      </View>
    </View>
  } @else if (photo) {
    <View accessibilityRole="main" class="gallery-info">
      <Text accessibilityRole="heading" class="heading">Photo information</Text>
      <Text class="gallery-info-title">{photo.title}</Text>
      <Text class="gallery-caption">{photo.caption}</Text>
      <Pressable class="gallery-button" onPress={() => popScreen()}>Back to photo</Pressable>
    </View>
  }
}
