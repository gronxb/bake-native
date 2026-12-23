import { Image, Pressable, Text, View } from '@bake-native/react';
import { createContext, useContext, useState } from 'react';
import { createRouter, route, RouterProvider, useRouter, type RouteProps } from '@bake-native/react-router';
import { startPostponedEnterTransition } from '@bake-native/screens';
import coast from './coast.jpg';

const Favorites = createContext({ count: 0, add: () => {} });

const appRouter = createRouter([
  route('/', { component: Library }),
  route('/photo/$id', { component: Photo, defaultParams: { id: 'coast' } }),
]);

function Library() {
  const router = useRouter<typeof appRouter>();
  const [visits, setVisits] = useState(0);
  const { count } = useContext(Favorites);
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
  // Test only (#782): the page that replaces this one has another name and another color.
  const second = route.params.id === 'second';
  function replace(replaceAnimation: 'pop' | 'push') {
    router.replace('/photo/$id', {
      params: { id: second ? 'coast' : 'second' },
      transition: { template: 'slideFromRight', context: { duration: 1000 }, replaceAnimation },
    });
  }
  return (
    <View accessibilityRole="main" className="page" style={{ backgroundColor: second ? '#ffd9a8' : '#f2f7fc' }}>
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
      <Pressable className="action" onPress={() => replace('pop')}>
        Replace as pop
      </Pressable>
      <Pressable className="action" onPress={() => replace('push')}>
        Replace as push
      </Pressable>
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
  return (
    <Favorites.Provider value={{ count, add: () => setCount((n) => n + 1) }}>
      <RouterProvider router={appRouter} />
    </Favorites.Provider>
  );
}
