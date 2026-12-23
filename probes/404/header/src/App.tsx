import { Text, View } from '@bake-native/react';
import { host } from '@bake-native/core';
import { createRouter, route, RouterProvider, useRouter } from '@bake-native/react-router';
import { Header } from '@bake-native/react/ui';
import { useEffect } from 'react';
import './styles.css';

const appRouter = createRouter([route('/', { component: Home }), route('/detail', { component: Detail })]);

function Page({ title, id }: { title: string; id: string }) {
  return (
    <>
      <Header title={title} backgroundColor="#0f766e" titleColor="#ffffff" tintColor="#ffffff" />
      <View style={{ height: '100vh', justifyContent: 'space-between', backgroundColor: '#bfdbfe' }}>
        <View nativeID={id} style={{ height: 32, justifyContent: 'center', backgroundColor: '#fde68a' }}>
          <Text>{title + ': first line'}</Text>
        </View>
        <View nativeID={id + '-last'} style={{ height: 32, justifyContent: 'center', backgroundColor: '#fca5a5' }}>
          <Text>{title + ': last line'}</Text>
        </View>
      </View>
    </>
  );
}

function Home() {
  const router = useRouter<typeof appRouter>();
  useEffect(() => host.on('push404', () => router.push('/detail')), [router]);
  return <Page title="Home" id="home-line" />;
}

function Detail() {
  return <Page title="Detail" id="detail-line" />;
}

export default function App() {
  return <RouterProvider router={appRouter} />;
}
