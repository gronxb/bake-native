import { Aperture, Citrus, Flower2, Waves } from 'lucide-react';
import type { Project } from './projects';

const colors = {
  flower: 'bg-[#ffdbcb] text-[#a83621]',
  orbit: 'bg-[#e2d7ff] text-[#5937ab]',
  waves: 'bg-[#bfe9f2] text-[#14548c]',
  fruit: 'bg-[#ffeca4] text-[#8c4b08]',
};

export function Cover({ art, compact = false }: Pick<Project, 'art'> & { compact?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={`flex ${compact ? 'size-8' : 'size-11'} shrink-0 items-center justify-center rounded-lg ${colors[art]}`}
    >
      {art === 'flower' && <Flower2 size={compact ? 20 : 26} />}
      {art === 'orbit' && <Aperture size={compact ? 20 : 26} />}
      {art === 'waves' && <Waves size={compact ? 20 : 26} />}
      {art === 'fruit' && <Citrus size={compact ? 20 : 26} />}
    </div>
  );
}

export function Mark({ small, wide }: { small?: boolean; wide?: boolean }) {
  const size = small ? 'size-3' : wide ? 'size-14' : 'size-9';
  return (
    <div aria-hidden="true" className="flex shrink-0 flex-col">
      <div className="flex">
        <div className={size + ' rounded-tl-full rounded-br-full bg-[#b3efb5]'} />
        <div className={size + ' rounded-t-full bg-[#ff8966]'} />
      </div>
      <div className="flex">
        <div className={size + ' rounded-full bg-[#ffdb70]'} />
        <div className={size + ' rounded-tr-full rounded-bl-full bg-[#bdacff]'} />
      </div>
    </div>
  );
}
