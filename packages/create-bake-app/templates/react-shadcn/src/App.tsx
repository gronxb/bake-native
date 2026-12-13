import { useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { Button } from './components/ui/button';
import { Brand, Navigation } from './dashboard/navigation';
import { Activity } from './dashboard/activity';
import { ProjectList } from './dashboard/project-list';
import { dashboard, projects, toggle, type Filter } from './dashboard/projects';

export default function App() {
  const [dark, setDark] = useState(false);
  const [filter, select] = useState<Filter>('All');
  const [shipped, setShipped] = useState([projects[1].name, projects[2].name]);
  const { visible, hours } = dashboard(shipped, filter);
  const navigation = <Navigation filter={filter} select={select} />;
  return (
    <div
      className={
        dark
          ? 'dark flex min-h-screen bg-background text-foreground'
          : 'flex min-h-screen bg-background text-foreground'
      }
    >
      <aside className="hidden w-60 flex-col gap-10 border-r bg-card px-5 py-8 lg:flex">
        <Brand />
        {navigation}
      </aside>
      <main className="mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col gap-5 px-4 pb-16 pt-5 lg:gap-7 lg:px-10 lg:pt-10">
        <header className="flex items-center justify-between gap-3">
          <div className="min-w-0 lg:hidden">
            <Brand />
          </div>
          <h1 className="hidden text-3xl font-semibold tracking-tight lg:block">Project overview</h1>
          <Button variant="outline" onClick={() => setDark(!dark)}>
            {dark ? <Sun size={16} /> : <Moon size={16} />}
            {dark ? 'Light' : 'Dark'}
          </Button>
        </header>
        <div className="flex flex-col gap-4 lg:hidden">
          <h1 className="text-2xl font-semibold tracking-tight">Project overview</h1>
          {navigation}
        </div>
        <Activity hours={hours} total={projects.length} shipped={shipped.length} />
        <ProjectList
          visible={visible}
          shipped={shipped}
          change={(name) => setShipped((current) => toggle(current, name))}
          reset={() => select('All')}
        />
      </main>
    </div>
  );
}
