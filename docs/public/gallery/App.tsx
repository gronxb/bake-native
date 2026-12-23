import { useRef } from 'react';
import { Header } from '@bake-native/react/ui';
import { createRouter, route, RouterProvider, useRouter, type RouteProps } from '@bake-native/react-router';
import { photos } from './photos';

function Library() {
  const router = useRouter<typeof appRouter>();
  const start = useRef({ x: 0, y: 0, pointer: -1 });
  const ignoreClickUntil = useRef(0);

  function open(id: string) {
    router.push('/photo/$id', {
      params: { id },
      transition: {
        template: 'zoom',
        context: { sourceId: id, destinationId: 'expanded-photo' },
      },
    });
  }

  return (
    <main>
      <Header title="Library" transparent titleColor="#ffffff" tintColor="#ffffff" />
      <div className="library">
        {photos.map(photo => (
          <button key={photo.id} aria-label={photo.id}
            onClick={() => {
              if (Date.now() >= ignoreClickUntil.current) open(photo.id);
            }}
            onPointerDown={e => {
              ignoreClickUntil.current = 0;
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = { x: e.clientX, y: e.clientY, pointer: e.pointerId };
            }}
            onPointerUp={e => {
              const p = start.current;
              if (p.pointer !== e.pointerId) return;
              p.pointer = -1;
              const dx = p.x - e.clientX;
              const dy = Math.abs(e.clientY - p.y);
              if (Math.max(Math.abs(dx), dy) > 48) ignoreClickUntil.current = Date.now() + 500;
              if (dx > 48 && dx > dy) open(photo.id);
            }}
            onPointerCancel={() => { start.current.pointer = -1; }}>
            <img id={photo.id} src={photo.src} alt="" />
          </button>
        ))}
      </div>
    </main>
  );
}

function Photo({ route }: RouteProps<'/photo/$id'>) {
  const photo = photos.find(item => item.id === route.params.id) ?? photos[0];
  return (
    <main>
      <Header title={photo.id} />
      <img className="full-photo" id="expanded-photo" src={photo.src} alt={photo.id} />
    </main>
  );
}

const appRouter = createRouter([
  route('/', { component: Library }),
  route('/photo/$id', { component: Photo, defaultParams: { id: 'coast' } }),
]);

export default function App() {
  return <RouterProvider router={appRouter} />;
}
