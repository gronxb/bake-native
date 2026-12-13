import { Platform } from '@bake-native/core';
import { popScreen, pushScreen, startPostponedEnterTransition } from '@bake-native/screens';
import { useEffect, useRef, useState } from 'octane';
import { NativeModuleRegistry } from '@bake-native/octane';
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

export function Gallery() @{
  const [screen, setScreen] = useState({ route: '', photoId: null });
  useEffect(() => {
    const galleryScreen = NativeModuleRegistry.get('GalleryScreen');
    if (galleryScreen) setScreen({ route: galleryScreen.route, photoId: galleryScreen.photoId });
  }, []);
  const start = useRef(null);
  // Android can deliver a click after pointerup when a swipe ends inside the tile.
  const ignoreClickUntil = useRef(0);
  const openPhoto = (item) => pushScreen('photo', {
    template: 'zoom',
    context: { sourceId: item.id, destinationId: 'expanded-photo', postpone: true },
    params: { photoId: item.id },
  });
  const photo = PHOTOS.find((item) => item.id === screen.photoId);

  @if (screen.route === 'gallery') {
    <main class="gallery">
      <header class="gallery-heading">
        <div>
          @if (Platform.OS !== 'ios') {
            <h1>Library</h1>
          }
          <p>{PHOTOS.length + ' Photos'}</p>
        </div>
        @if (Platform.OS !== 'ios') {
          <button class="gallery-button" onClick={() => popScreen()}>Close</button>
        }
      </header>
      <div class="gallery-grid">
        @for (const item of PHOTOS; key item.id) {
          <button class="gallery-tile" aria-label={item.title}
                  onClick={() => {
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
            <img class="gallery-thumbnail" id={item.id} src={item.source} alt="" />
          </button>
        }
      </div>
    </main>
  } @else if (photo && screen.route === 'photo') {
    <main class="gallery-detail">
      <img class="gallery-full-photo" id="expanded-photo" src={photo.source} alt={photo.title}
           onLoad={() => startPostponedEnterTransition()} onError={() => startPostponedEnterTransition()} />
      <div class="gallery-overlay">
        <h1>{photo.title}</h1>
        <div class="gallery-actions">
          <button class="gallery-button" onClick={() => pushScreen('photo-info', { params: { photoId: photo.id } })}>Photo info</button>
          <button class="gallery-button" onClick={() => popScreen()}>Back to library</button>
        </div>
      </div>
    </main>
  } @else if (photo) {
    <main class="gallery-info">
      <h1>Photo information</h1>
      <p class="gallery-info-title">{photo.title}</p>
      <p class="gallery-caption">{photo.caption}</p>
      <button class="gallery-button" onClick={() => popScreen()}>Back to photo</button>
    </main>
  }
}
