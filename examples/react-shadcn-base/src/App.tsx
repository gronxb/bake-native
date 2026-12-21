import { KeyboardAwareScrollView, Text, View } from '@bake-native/react';
import { useState } from 'react';
import { useIsMobile } from './hooks/use-mobile';
import { ChevronRight } from 'lucide-react';
import { Detail } from './board/detail';
import { Overview } from './board/overview';
import { changeStatus, projects, type Filter, type Project } from './board/projects';
import Collection from './collection';
import { KitButton, MobileMenu, Rail, type Page } from './navigation';
import { Gallery } from './gallery';
import { Button } from './components/ui/button';
import './collection/styles';

export default function App() {
  const wide = !useIsMobile(960);
  const [page, setPage] = useState<Page>('Overview');
  const [filter, setFilter] = useState<Filter>('All');
  const [shipped, setShipped] = useState<string[]>(() => projects.filter((p) => p.shipped).map((p) => p.name));
  const [project, setProject] = useState<Project | null>(null);
  function navigate(page: Page) {
    setPage(page);
    setProject(null);
  }
  function open(item: Project) {
    setPage('Overview');
    setProject(item);
  }
  const [gallery, showGallery] = useState(false);
  const nav = { page, project, navigate, open };
  const content = gallery ? (
    <Gallery close={() => showGallery(false)} />
  ) : (
    <View className="relative flex min-h-screen w-full flex-row">
      {wide && <Rail {...nav} />}
      <View className="min-w-0 flex-1">
        <View
          role="banner"
          className={
            wide
              ? 'flex flex-row h-16 items-center justify-between border-b bg-card px-9'
              : 'flex flex-row items-center justify-between border-b bg-card px-4 py-3'
          }
        >
          {wide ? (
            <View className="flex flex-row items-center gap-3 text-sm">
              <Text className="text-muted-foreground">{page === 'Overview' ? 'Workspace' : 'Studio kit'}</Text>
              <ChevronRight size={15} className="text-muted-foreground" />
              <Text className="font-medium">{project?.name ?? page}</Text>
            </View>
          ) : (
            <MobileMenu {...nav} />
          )}
          {page === 'Overview' ? (
            <View className="flex flex-row items-center gap-2">
              <Button variant="outline" className="h-9" onClick={() => showGallery(true)}>
                Components
              </Button>
              <KitButton open={() => navigate('Brief')} />
            </View>
          ) : (
            <View className="rounded-full bg-[#e8dfff] px-3 py-1 text-xs font-semibold text-[#53378a]">Design</View>
          )}
        </View>
        <View
          role="main"
          className={
            wide
              ? 'mx-auto flex max-w-6xl flex-col gap-7 px-9 py-8'
              : 'mx-auto flex max-w-2xl flex-col gap-4 px-4 pb-16 pt-4'
          }
        >
          {page !== 'Overview' ? (
            <Collection page={page} navigate={navigate} wide={wide} />
          ) : project ? (
            <Detail
              project={project}
              done={shipped.includes(project.name)}
              back={() => setProject(null)}
              change={() => {
                setShipped((current) => changeStatus(current, project.name));
                setProject(null);
              }}
            />
          ) : (
            <Overview
              filter={filter}
              selectFilter={setFilter}
              shipped={shipped}
              open={open}
              wide={wide}
              report={() => navigate('Reports')}
            />
          )}
        </View>
      </View>
    </View>
  );
  // Leave space for the status line below Reply and the actions below form fields.
  return (
    <KeyboardAwareScrollView style={{ height: '100dvh' }} bottomOffset={80}>
      {content}
    </KeyboardAwareScrollView>
  );
}
