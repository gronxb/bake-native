import { Image, Pressable, Text, View } from '@bake-native/react';
import { createContext, useContext, useState } from 'react';
import { createRouter, route, RouterProvider, useRouter, type RouteProps } from '@bake-native/react-router';
import { startPostponedEnterTransition } from '@bake-native/screens';
import Beside from './Beside';
import coast from './coast.jpg';
import Notes from './Notes';
import RoutedNote from './RoutedNote';

const Favorites = createContext({ count: 0, add: () => {}, openNotes: () => {}, openBeside: () => {} });

const appRouter = createRouter([
  route('/', { component: Library }),
  route('/photo/$id', { component: Photo, defaultParams: { id: 'coast' } }),
  route('/note', { component: RoutedNote }),
]);

function Library() {
  const router = useRouter<typeof appRouter>();
  const [visits, setVisits] = useState(0);
  const { count, openNotes, openBeside } = useContext(Favorites);
  function open() {
    setVisits((n) => n + 1);
    router.push('/photo/$id', {
      params: { id: 'coast' },
      transition: {
        template: 'zoom',
        context: { sourceId: 'coast', destinationId: 'full', postpone: true },
      },
    });
  }
  return (
    <View accessibilityRole="main" className="page">
      <Text accessibilityRole="heading" className="heading">
        Photo library
      </Text>
      <Text className="small">{'Opened ' + visits + ' times'}</Text>
      <Text className="small">{'Favorites ' + count}</Text>
      <Pressable className="action" onPress={open}>
        <Image nativeID="coast" className="thumbnail" source={coast} alt="" />
        <Text className="small">Open coast</Text>
      </Pressable>
      <Pressable className="action" onPress={openNotes}>
        Notes
      </Pressable>
      <Pressable className="action" onPress={() => router.push('/note')}>
        Note in the router
      </Pressable>
      <Pressable className="action" onPress={openBeside}>
        Stack beside a bar
      </Pressable>
    </View>
  );
}

function Photo({ route }: RouteProps<'/photo/$id'>) {
  const router = useRouter<typeof appRouter>();
  const { add } = useContext(Favorites);
  const [copies, setCopies] = useState(0);
  function openAgain() {
    setCopies((n) => n + 1);
    router.push('/photo/$id', { params: route.params });
  }
  return (
    <View accessibilityRole="main" className="page">
      <Image
        nativeID="full"
        className="photo"
        source={coast}
        alt="Blue water"
        onLoad={startPostponedEnterTransition}
        onError={startPostponedEnterTransition}
      />
      <Text accessibilityRole="heading" className="heading">
        {'Photo ' + route.params.id}
      </Text>
      <Pressable className="action" onPress={openAgain}>
        {'Open again (' + copies + ')'}
      </Pressable>
      <Pressable
        className="action"
        onPress={() => {
          add();
          router.back();
        }}
      >
        Save and go back
      </Pressable>
    </View>
  );
}

export default function App() {
  const [count, setCount] = useState(0);
  const [notes, setNotes] = useState(false);
  const [beside, setBeside] = useState(false);
  if (notes) return <Notes onBack={() => setNotes(false)} />;
  if (beside) return <Beside onBack={() => setBeside(false)} />;
  const favorites = {
    count,
    add: () => setCount((n) => n + 1),
    openNotes: () => setNotes(true),
    openBeside: () => setBeside(true),
  };
  return (
    <Favorites.Provider value={favorites}>
      <RouterProvider router={appRouter} />
    </Favorites.Provider>
  );
}
