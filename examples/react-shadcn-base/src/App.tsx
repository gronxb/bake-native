import { lazy, Suspense, useState } from 'react';
import { Layers } from 'lucide-react';
import { Detail } from './board/detail';
import { Overview } from './board/overview';
import { changeStatus, projects, type Filter, type Project } from './board/projects';
import './index.css';

// Extra templates exercise the entire registry, including DOM-only portals, charts and scrolling.
const Collection = import.meta.env.BAKE_TARGET === 'web' ? lazy(() => import('./collection')) : undefined;

export default function App() {
  const [kit, showKit] = useState(false);
  const [filter, setFilter] = useState<Filter>('All');
  const [shipped, setShipped] = useState<string[]>(() => projects.filter((p) => p.shipped).map((p) => p.name));
  const [project, open] = useState<Project | null>(null);

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-5 px-5 py-7">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Layers className="text-primary" size={24} />
          Mosaic Studio
        </div>
        {Collection && !kit ? (
          <button
            type="button"
            className="rounded-full bg-[#e2d7ff] px-3 py-2 text-sm font-semibold text-[#53378a]"
            onClick={() => showKit(true)}
          >
            Studio kit
          </button>
        ) : (
          <span className="rounded-full bg-[#e2d7ff] px-3 py-1 text-xs font-semibold text-[#53378a]">Design</span>
        )}
      </header>
      {Collection && kit ? (
        <Suspense fallback={<p>Loading studio kit...</p>}>
          <Collection close={() => showKit(false)} />
        </Suspense>
      ) : project ? (
        <Detail
          project={project}
          done={shipped.includes(project.name)}
          back={() => open(null)}
          change={() => {
            setShipped((current) => changeStatus(current, project.name));
            open(null);
          }}
        />
      ) : (
        <Overview filter={filter} selectFilter={setFilter} shipped={shipped} open={open} />
      )}
    </main>
  );
}
